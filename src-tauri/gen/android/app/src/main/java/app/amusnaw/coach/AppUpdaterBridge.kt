package app.amusnaw.coach

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Native Android in-app updater bridge for GitHub Releases.
 * Uses Android's built-in HttpURLConnection (system TLS, zero extra deps),
 * verifies SHA-256 against SHA256SUMS.txt, and launches the system APK installer
 * via FileProvider so updates install in place with the persistent release keystore.
 */
class AppUpdaterBridge(
    private val activity: Activity,
    private val webView: WebView,
    private val ownerRepo: String = "99S7CK1GC/amusnaw",
) {
    private val executor = Executors.newSingleThreadExecutor()
    private val allowedDownloadPrefix = "https://github.com/$ownerRepo/releases/download/"

    @Volatile
    private var busy = false

    @Volatile
    private var pendingVerifiedApk: File? = null

    private fun emit(payload: JSONObject) {
        val json = payload.toString()
        webView.post {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('amusnaw:update', { detail: $json }));",
                null,
            )
        }
    }

    private fun openHttpsFollowingRedirects(rawUrl: String, accept: String? = null): HttpURLConnection {
        var current = rawUrl
        var hops = 0
        while (hops < 6) {
            if (!current.startsWith("https://")) {
                throw SecurityException("Refusing non-HTTPS update URL")
            }
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = 10_000
                readTimeout = 60_000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "Amusnaw-Updater-Android")
                if (accept != null) setRequestProperty("Accept", accept)
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("Redirect missing Location header")
                current = loc
                hops += 1
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                throw IllegalStateException("Server returned HTTP $code")
            }
            return conn
        }
        throw IllegalStateException("Too many redirects while contacting release server")
    }

    private fun parseSemver(raw: String): Triple<Long, Long, Long>? {
        val clean = raw.trim().trimStart('v', 'V').substringBefore('-').substringBefore('+')
        val parts = clean.split('.')
        if (parts.size < 2) return null
        val major = parts[0].toLongOrNull() ?: return null
        val minor = parts[1].toLongOrNull() ?: return null
        val patch = parts.getOrNull(2)?.toLongOrNull() ?: 0L
        return Triple(major, minor, patch)
    }

    private fun isNewer(current: String, candidate: String): Boolean {
        val c = parseSemver(current) ?: return false
        val n = parseSemver(candidate) ?: return false
        if (n.first != c.first) return n.first > c.first
        if (n.second != c.second) return n.second > c.second
        return n.third > c.third
    }

    private fun parseSha256ForAsset(text: String, assetName: String): String? {
        for (line in text.lineSequence()) {
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.startsWith('#')) continue
            val parts = trimmed.split(Regex("\\s+"))
            if (parts.size < 2) continue
            val hash = parts[0].lowercase()
            val name = parts[1].trimStart('*')
            if (name == assetName && hash.length == 64 && hash.all { it in '0'..'9' || it in 'a'..'f' }) {
                return hash
            }
        }
        return null
    }

    @JavascriptInterface
    fun getVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun checkForUpdate(currentVersion: String) {
        if (busy) return
        busy = true
        executor.execute {
            try {
                val apiUrl = "https://api.github.com/repos/$ownerRepo/releases/latest"
                val conn = openHttpsFollowingRedirects(apiUrl, "application/vnd.github+json")
                val body = try {
                    conn.inputStream.bufferedReader().use { it.readText() }
                } finally {
                    conn.disconnect()
                }
                val json = JSONObject(body)
                val tag = json.optString("tag_name", "")
                if (tag.isBlank()) throw IllegalStateException("Latest release has no version tag.")
                val releaseUrl = json.optString("html_url", "https://github.com/$ownerRepo/releases")
                val notes = json.optString("body", "").lineSequence().take(6).joinToString("\n")
                val assets = json.optJSONArray("assets")

                var apkName: String? = null
                var apkUrl: String? = null
                var apkSize: Long? = null
                var shaUrl: String? = null

                if (assets != null) {
                    for (i in 0 until assets.length()) {
                        val a = assets.getJSONObject(i)
                        val name = a.optString("name", "")
                        val dl = a.optString("browser_download_url", "")
                        if (name == "SHA256SUMS.txt" && dl.isNotBlank()) {
                            shaUrl = dl
                        } else if (name.endsWith(".apk") && dl.isNotBlank()) {
                            apkName = name
                            apkUrl = dl
                            apkSize = if (a.has("size")) a.optLong("size") else null
                        }
                    }
                }

                val baseVersion = currentVersion.ifBlank { BuildConfig.VERSION_NAME }
                val res = JSONObject().apply {
                    put("type", "check_result")
                    put("current_version", baseVersion)
                    put("latest_version", tag.trimStart('v', 'V'))
                    put("has_update", isNewer(baseVersion, tag))
                    put("asset_name", apkName ?: JSONObject.NULL)
                    put("asset_url", apkUrl ?: JSONObject.NULL)
                    put("asset_size", apkSize ?: JSONObject.NULL)
                    put("sha256_url", shaUrl ?: JSONObject.NULL)
                    put("release_url", releaseUrl)
                    put("notes", notes)
                    put("install_kind", "android-apk")
                }
                emit(res)
            } catch (e: Exception) {
                emit(JSONObject().apply {
                    put("type", "check_error")
                    put("message", e.message ?: "Could not check for updates.")
                })
            } finally {
                busy = false
            }
        }
    }

    @JavascriptInterface
    fun downloadAndInstall(assetUrl: String, assetName: String, sha256Url: String) {
        if (busy) return
        if (assetName.contains('/') || assetName.contains('\\') || assetName.contains("..")) {
            emit(JSONObject().apply {
                put("type", "install_error")
                put("message", "Invalid APK file name.")
            })
            return
        }
        if (!assetUrl.startsWith(allowedDownloadPrefix)) {
            emit(JSONObject().apply {
                put("type", "install_error")
                put("message", "Download URL is not from the official releases.")
            })
            return
        }

        busy = true
        executor.execute {
            val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            val outFile = File(updatesDir, "update.apk")
            try {
                emit(JSONObject().apply {
                    put("type", "progress")
                    put("stage", "downloading")
                    put("downloaded", 0)
                    put("percent", 0)
                    put("message", "Connecting to release server…")
                })

                val conn = openHttpsFollowingRedirects(assetUrl)
                val total = conn.contentLengthLong.takeIf { it > 0L }
                val digest = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L
                var lastPct = -1
                var lastUnknownEmitBytes = 0L

                try {
                    conn.inputStream.use { input ->
                        FileOutputStream(outFile).use { output ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n <= 0) break
                                output.write(buf, 0, n)
                                digest.update(buf, 0, n)
                                downloaded += n
                                val pct = if (total != null && total > 0L) {
                                    ((downloaded * 100L) / total).coerceIn(0L, 100L).toInt()
                                } else {
                                    -1
                                }
                                val shouldEmit = if (total != null) {
                                    pct != lastPct
                                } else {
                                    downloaded - lastUnknownEmitBytes >= 512L * 1024L
                                }
                                if (shouldEmit) {
                                    lastPct = pct
                                    if (total == null) lastUnknownEmitBytes = downloaded
                                    emit(JSONObject().apply {
                                        put("type", "progress")
                                        put("stage", "downloading")
                                        put("downloaded", downloaded)
                                        if (total != null) put("total", total)
                                        if (pct >= 0) put("percent", pct)
                                        put(
                                            "message",
                                            if (pct >= 0) "Downloading update… $pct%"
                                            else "Downloading update… %.1f MB".format(downloaded / 1_048_576.0),
                                        )
                                    })
                                }
                            }
                            output.flush()
                        }
                    }
                } finally {
                    conn.disconnect()
                }

                if (sha256Url.isBlank()) {
                    throw SecurityException("Release is missing SHA256SUMS.txt; update aborted for your safety.")
                }
                if (!sha256Url.startsWith(allowedDownloadPrefix)) {
                    throw SecurityException("Checksum URL is not from the official releases.")
                }
                emit(JSONObject().apply {
                    put("type", "progress")
                    put("stage", "verifying")
                    put("downloaded", downloaded)
                    put("percent", 100)
                    put("message", "Verifying SHA-256 checksum…")
                })
                val sumConn = openHttpsFollowingRedirects(sha256Url)
                val sumText = try {
                    sumConn.inputStream.bufferedReader().use { it.readText() }
                } finally {
                    sumConn.disconnect()
                }
                val expected = parseSha256ForAsset(sumText, assetName)
                    ?: throw IllegalStateException("Checksum for $assetName missing in SHA256SUMS.txt.")
                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (actual != expected) {
                    outFile.delete()
                    throw SecurityException("Checksum mismatch! Update aborted for your safety.")
                }

                pendingVerifiedApk = outFile
                triggerInstallOnMain(outFile)
            } catch (e: Exception) {
                outFile.delete()
                emit(JSONObject().apply {
                    put("type", "install_error")
                    put("message", e.message ?: "Update download failed.")
                })
            } finally {
                busy = false
            }
        }
    }

    @JavascriptInterface
    fun installCachedApk() {
        val apk = pendingVerifiedApk
        if (apk == null || !apk.exists()) {
            emit(JSONObject().apply {
                put("type", "install_error")
                put("message", "No verified update file is ready. Download it again.")
            })
            return
        }
        triggerInstallOnMain(apk)
    }

    private fun triggerInstallOnMain(apkFile: File) {
        activity.runOnUiThread {
            try {
                if (!activity.packageManager.canRequestPackageInstalls()) {
                    val permIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}"),
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(permIntent)
                    emit(JSONObject().apply {
                        put("type", "install_result")
                        put("status", "permission_required")
                        put(
                            "message",
                            "Allow 'Install unknown apps' for Amusnaw, then come back and tap Install Update.",
                        )
                    })
                    return@runOnUiThread
                }

                val uri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    apkFile,
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(installIntent)
                emit(JSONObject().apply {
                    put("type", "install_result")
                    put("status", "installer_opened")
                    put("message", "Confirm the update prompt on your phone to finish installing.")
                })
            } catch (e: Exception) {
                emit(JSONObject().apply {
                    put("type", "install_error")
                    put("message", e.message ?: "Could not open Android installer.")
                })
            }
        }
    }
}
