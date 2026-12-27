package app.amusnaw.coach

import android.os.Bundle
import android.system.Os
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    val sfPath = "${applicationInfo.nativeLibraryDir}/libstockfish.so"
    Os.setenv("AMUSNAW_STOCKFISH_PATH", sfPath, true)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(AppUpdaterBridge(this, webView), "AmusnawUpdater")
  }
}
