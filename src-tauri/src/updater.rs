use serde::{Deserialize, Serialize};

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const REPO_SLUG: &str = "99S7CK1GC/amusnaw";
pub const ALLOWED_DOWNLOAD_PREFIX: &str =
    "https://github.com/99S7CK1GC/amusnaw/releases/download/";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub sha256_url: Option<String>,
    pub release_url: String,
    pub notes: String,
    pub install_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInstallResult {
    pub status: String,
    pub message: String,
    pub saved_path: Option<String>,
}

/// Parses `v1.2.3` or `1.2.3-rc1` into `(major, minor, patch)`.
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(c), Some(n)) => n > c,
        _ => false,
    }
}

/// Extracts the expected lowercase SHA-256 hex digest for `asset_name` from `SHA256SUMS.txt`.
pub fn parse_sha256_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    for line in sums_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut iter = trimmed.split_whitespace();
        let hash = iter.next()?;
        let name = iter.next()?.trim_start_matches('*');
        if name == asset_name && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

#[cfg(target_os = "android")]
pub fn check_for_update() -> Result<UpdateCheckResult, String> {
    Err("On Android, updates use the native in-app updater bridge.".to_string())
}

#[cfg(target_os = "android")]
pub fn download_and_install<F>(
    _asset_url: &str,
    _asset_name: &str,
    _sha256_url: Option<&str>,
    _on_progress: F,
) -> Result<UpdateInstallResult, String>
where
    F: Fn(UpdateProgressEvent),
{
    Err("On Android, updates use the native in-app updater bridge.".to_string())
}

#[cfg(target_os = "android")]
pub fn restart_app(_app: &tauri::AppHandle) -> Result<(), String> {
    Err("Restart is only needed on desktop AppImage updates.".to_string())
}

#[cfg(not(target_os = "android"))]
mod desktop {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::fs::{self, File};
    use std::io::{Read, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::time::Duration;

    fn agent() -> ureq::Agent {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(60))
            .user_agent("Amusnaw-Updater")
            .build()
    }

    fn current_appimage_path() -> Option<PathBuf> {
        let raw = std::env::var_os("APPIMAGE")?;
        let p = PathBuf::from(raw);
        if p.exists() {
            Some(p)
        } else {
            None
        }
    }

    pub fn install_kind() -> &'static str {
        if current_appimage_path().is_some() {
            "appimage"
        } else {
            "deb"
        }
    }

    pub fn check_for_update() -> Result<UpdateCheckResult, String> {
        let url = format!("https://api.github.com/repos/{REPO_SLUG}/releases/latest");
        let resp = agent()
            .get(&url)
            .set("Accept", "application/vnd.github+json")
            .call()
            .map_err(|e| format!("Could not check for updates: {e}"))?;

        let json: serde_json::Value = resp
            .into_json()
            .map_err(|e| format!("Invalid update response: {e}"))?;

        let tag = json
            .get("tag_name")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Latest release has no version tag.".to_string())?
            .to_string();

        let release_url = json
            .get("html_url")
            .and_then(|v| v.as_str())
            .unwrap_or("https://github.com/99S7CK1GC/amusnaw/releases")
            .to_string();

        let notes = json
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .lines()
            .take(6)
            .collect::<Vec<_>>()
            .join("\n");

        let kind = install_kind();
        let wanted_suffix = if kind == "appimage" {
            ".AppImage"
        } else {
            ".deb"
        };

        let mut asset_name = None;
        let mut asset_url = None;
        let mut asset_size = None;
        let mut sha256_url = None;

        if let Some(assets) = json.get("assets").and_then(|v| v.as_array()) {
            for a in assets {
                let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let dl = a
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if name == "SHA256SUMS.txt" && !dl.is_empty() {
                    sha256_url = Some(dl.to_string());
                } else if name.ends_with(wanted_suffix) && !dl.is_empty() {
                    asset_name = Some(name.to_string());
                    asset_url = Some(dl.to_string());
                    asset_size = a.get("size").and_then(|v| v.as_u64());
                }
            }
        }

        let has_update = is_newer_version(CURRENT_VERSION, &tag);

        Ok(UpdateCheckResult {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: tag.trim_start_matches('v').to_string(),
            has_update,
            asset_name,
            asset_url,
            asset_size,
            sha256_url,
            release_url,
            notes,
            install_kind: kind.to_string(),
        })
    }

    fn fetch_expected_sha256(
        http: &ureq::Agent,
        sha256_url: &str,
        asset_name: &str,
    ) -> Result<String, String> {
        if !sha256_url.starts_with(ALLOWED_DOWNLOAD_PREFIX) {
            return Err("Checksum URL is not from the official Amusnaw releases.".to_string());
        }
        let resp = http
            .get(sha256_url)
            .call()
            .map_err(|e| format!("Failed downloading checksums: {e}"))?;
        let text = resp
            .into_string()
            .map_err(|e| format!("Failed reading checksums: {e}"))?;
        parse_sha256_for_asset(&text, asset_name)
            .ok_or_else(|| format!("Checksum for {asset_name} was not found in SHA256SUMS.txt."))
    }

    fn stream_download<F>(
        http: &ureq::Agent,
        url: &str,
        dest: &Path,
        on_progress: &F,
    ) -> Result<String, String>
    where
        F: Fn(UpdateProgressEvent),
    {
        if !url.starts_with(ALLOWED_DOWNLOAD_PREFIX) {
            return Err("Download URL is not from the official Amusnaw releases.".to_string());
        }
        let resp = http
            .get(url)
            .call()
            .map_err(|e| format!("Download failed: {e}"))?;

        let total = resp
            .header("Content-Length")
            .and_then(|v| v.parse::<u64>().ok());

        let mut reader = resp.into_reader();
        let mut file = File::create(dest)
            .map_err(|e| format!("Could not create temp file {}: {e}", dest.display()))?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut downloaded: u64 = 0;
        let mut last_pct: Option<u8> = None;

        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Download interrupted: {e}"))?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n])
                .map_err(|e| format!("Failed writing update file: {e}"))?;
            hasher.update(&buf[..n]);
            downloaded += n as u64;

            let pct = total.and_then(|t| {
                if t > 0 {
                    Some(((downloaded.saturating_mul(100)) / t).min(100) as u8)
                } else {
                    None
                }
            });

            if pct != last_pct || total.is_none() {
                last_pct = pct;
                on_progress(UpdateProgressEvent {
                    stage: "downloading".to_string(),
                    downloaded,
                    total,
                    percent: pct,
                    message: match pct {
                        Some(p) => format!("Downloading update… {p}%"),
                        None => format!("Downloading update… {:.1} MB", downloaded as f64 / 1_048_576.0),
                    },
                });
            }
        }
        file.flush()
            .map_err(|e| format!("Failed flushing update file: {e}"))?;

        let digest = hasher.finalize();
        let mut hex = String::with_capacity(64);
        for b in digest {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{b:02x}");
        }
        Ok(hex)
    }

    pub fn download_and_install<F>(
        asset_url: &str,
        asset_name: &str,
        sha256_url: Option<&str>,
        on_progress: F,
    ) -> Result<UpdateInstallResult, String>
    where
        F: Fn(UpdateProgressEvent),
    {
        if asset_name.contains('/') || asset_name.contains('\\') || asset_name.contains("..") {
            return Err("Invalid update file name.".to_string());
        }

        let http = agent();
        let appimage_target = current_appimage_path();

        let tmp_path = if let Some(ref target) = appimage_target {
            let dir = target.parent().unwrap_or_else(|| Path::new("/tmp"));
            dir.join(format!(".{asset_name}.update.tmp"))
        } else {
            dirs::download_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join(format!(".{asset_name}.tmp"))
        };

        let result = (|| {
            on_progress(UpdateProgressEvent {
                stage: "downloading".to_string(),
                downloaded: 0,
                total: None,
                percent: Some(0),
                message: "Connecting to release server…".to_string(),
            });

            let actual_sha = stream_download(&http, asset_url, &tmp_path, &on_progress)?;

            let sums_url = sha256_url
                .filter(|u| !u.trim().is_empty())
                .ok_or_else(|| "Release is missing SHA256SUMS.txt; update aborted for your safety.".to_string())?;
            on_progress(UpdateProgressEvent {
                stage: "verifying".to_string(),
                downloaded: 0,
                total: None,
                percent: Some(100),
                message: "Verifying SHA-256 checksum…".to_string(),
            });
            let expected = fetch_expected_sha256(&http, sums_url, asset_name)?;
            if actual_sha != expected {
                return Err("Checksum mismatch! Update aborted for your safety.".to_string());
            }

            if let Some(target) = appimage_target {
                on_progress(UpdateProgressEvent {
                    stage: "installing".to_string(),
                    downloaded: 0,
                    total: None,
                    percent: Some(100),
                    message: "Replacing AppImage…".to_string(),
                });
                let mut perms = fs::metadata(&tmp_path)
                    .map_err(|e| format!("Stat failed: {e}"))?
                    .permissions();
                perms.set_mode(0o755);
                fs::set_permissions(&tmp_path, perms)
                    .map_err(|e| format!("Failed setting executable bit: {e}"))?;
                fs::rename(&tmp_path, &target)
                    .map_err(|e| format!("Failed replacing AppImage at {}: {e}", target.display()))?;

                return Ok(UpdateInstallResult {
                    status: "ready_restart".to_string(),
                    message: "Update installed. Restart Amusnaw to finish.".to_string(),
                    saved_path: Some(target.to_string_lossy().to_string()),
                });
            }

            // Non-AppImage Linux (.deb package)
            let final_path = dirs::download_dir()
                .unwrap_or_else(std::env::temp_dir)
                .join(asset_name);
            fs::rename(&tmp_path, &final_path)
                .map_err(|e| format!("Failed saving update package: {e}"))?;

            // Attempt native polkit install via pkexec when available (no browser needed)
            if asset_name.ends_with(".deb") {
                on_progress(UpdateProgressEvent {
                    stage: "installing".to_string(),
                    downloaded: 0,
                    total: None,
                    percent: Some(100),
                    message: "Requesting permission to install package…".to_string(),
                });
                let pkexec = Command::new("pkexec")
                    .arg("dpkg")
                    .arg("-i")
                    .arg(&final_path)
                    .status();
                match pkexec {
                    Ok(st) if st.success() => {
                        return Ok(UpdateInstallResult {
                            status: "ready_restart".to_string(),
                            message: "Update installed. Restart Amusnaw to use the new version.".to_string(),
                            saved_path: Some(final_path.to_string_lossy().to_string()),
                        });
                    }
                    _ => {
                        return Ok(UpdateInstallResult {
                            status: "downloaded".to_string(),
                            message: format!(
                                "Update verified & saved to {}. Install it manually with dpkg -i or your software manager.",
                                final_path.display()
                            ),
                            saved_path: Some(final_path.to_string_lossy().to_string()),
                        });
                    }
                }
            }

            Ok(UpdateInstallResult {
                status: "downloaded".to_string(),
                message: format!("Update verified & saved to {}.", final_path.display()),
                saved_path: Some(final_path.to_string_lossy().to_string()),
            })
        })();

        if result.is_err() {
            let _ = fs::remove_file(&tmp_path);
        }
        result
    }

    pub fn restart_app(app: &tauri::AppHandle) -> Result<(), String> {
        let exe = current_appimage_path()
            .or_else(|| std::env::current_exe().ok())
            .ok_or_else(|| "Could not locate Amusnaw executable to restart.".to_string())?;
        Command::new(&exe)
            .spawn()
            .map_err(|e| format!("Failed restarting Amusnaw: {e}"))?;
        app.exit(0);
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
pub use desktop::{check_for_update, download_and_install, restart_app};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_compare_handles_v_prefix_and_prerelease() {
        assert_eq!(parse_semver("v0.1.2"), Some((0, 1, 2)));
        assert_eq!(parse_semver("1.4.0-beta.1"), Some((1, 4, 0)));
        assert!(is_newer_version("0.1.2", "v0.1.3"));
        assert!(is_newer_version("0.1.9", "v0.2.0"));
        assert!(!is_newer_version("0.1.2", "v0.1.2"));
        assert!(!is_newer_version("0.2.0", "v0.1.9"));
    }

    #[test]
    fn sha256sums_parser_matches_exact_filename() {
        let sums = "\
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  Amusnaw-v0.1.3-android-arm64.apk
0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef *Amusnaw-v0.1.3-linux-x86_64.AppImage
";
        assert_eq!(
            parse_sha256_for_asset(sums, "Amusnaw-v0.1.3-android-arm64.apk").as_deref(),
            Some("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        );
        assert_eq!(
            parse_sha256_for_asset(sums, "Amusnaw-v0.1.3-linux-x86_64.AppImage").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert_eq!(parse_sha256_for_asset(sums, "other.apk"), None);
    }
}
