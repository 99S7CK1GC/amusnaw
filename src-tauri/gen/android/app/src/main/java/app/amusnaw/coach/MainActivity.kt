package app.amusnaw.coach

import android.graphics.Color
import android.os.Bundle
import android.system.Os
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var rootContent: View? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    val sfPath = "${applicationInfo.nativeLibraryDir}/libstockfish.so"
    Os.setenv("AMUSNAW_STOCKFISH_PATH", sfPath, true)
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)

    val content = findViewById<View>(android.R.id.content)
    rootContent = content
    content.setBackgroundColor(DARK_BAR_BG)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(content)
    applySystemBarAppearance(isDark = true)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.setBackgroundColor(DARK_BAR_BG)
    webView.addJavascriptInterface(AppUpdaterBridge(this, webView), "AmusnawUpdater")
    webView.addJavascriptInterface(SystemUiBridge(), "AmusnawSystemUi")
  }

  private fun applySystemBarAppearance(isDark: Boolean) {
    val bg = if (isDark) DARK_BAR_BG else LIGHT_BAR_BG
    rootContent?.setBackgroundColor(bg)
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = !isDark
    controller.isAppearanceLightNavigationBars = !isDark
  }

  inner class SystemUiBridge {
    @JavascriptInterface
    fun setTheme(mode: String) {
      val isDark = mode != "light"
      runOnUiThread {
        applySystemBarAppearance(isDark)
      }
    }
  }

  companion object {
    private val DARK_BAR_BG = Color.parseColor("#0d141f")
    private val LIGHT_BAR_BG = Color.parseColor("#f8fbff")
  }
}
