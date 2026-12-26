package com.noteday.app

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Older WebViews do not tell the page about the system bars or the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      val bars = insets.getInsets(types)
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setDark(true)
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(ThemeBridge(), "AndroidTheme")
  }

  /** The app has its own theme, so the system bars follow it and not the phone's setting. */
  private fun setDark(dark: Boolean) {
    window.decorView.setBackgroundColor(if (dark) Color.BLACK else Color.WHITE)
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }

  private inner class ThemeBridge {
    @JavascriptInterface
    fun setDark(dark: Boolean) = runOnUiThread { this@MainActivity.setDark(dark) }
  }
}
