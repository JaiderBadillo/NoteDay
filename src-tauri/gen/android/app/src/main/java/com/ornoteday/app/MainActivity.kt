package com.ornoteday.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.NotificationManagerCompat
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
    webView.addJavascriptInterface(AgendaBridge(), "AndroidAgenda")
    webView.addJavascriptInterface(MoneyBridge(), "AndroidMoney")
    webView.addJavascriptInterface(BackBridge(), "AndroidBack")
  }

  override fun onResume() {
    super.onResume()
    // The app now shows what they announced.
    NotificationManagerCompat.from(this).cancelAll()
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

  /** src/back.ts: nothing else to close. Android before 12 would destroy the page instead of hiding it. */
  private inner class BackBridge {
    @JavascriptInterface
    fun leave() = runOnUiThread { moveTaskToBack(true) }
  }

  /** src/native.ts */
  private inner class AgendaBridge {
    @JavascriptInterface
    fun save(snapshot: String, handled: String) = Agenda.save(applicationContext, snapshot, handled)

    @JavascriptInterface
    fun ticks() = Agenda.ticks(applicationContext)

    @JavascriptInterface
    fun allowed() = NotificationManagerCompat.from(applicationContext).areNotificationsEnabled()

    @JavascriptInterface
    fun allow() = runOnUiThread { askForNotices() }
  }

  /** src/native.ts */
  private inner class MoneyBridge {
    @JavascriptInterface
    fun save(snapshot: String, handled: String) = Money.save(applicationContext, snapshot, handled)

    @JavascriptInterface
    fun queue(user: String) = Money.queue(applicationContext, user)
  }

  /** Android stops asking after two refusals; from then on only its settings can turn notices on. */
  private fun askForNotices() {
    val prefs = getPreferences(Context.MODE_PRIVATE)
    if (Build.VERSION.SDK_INT >= 33) {
      val permission = Manifest.permission.POST_NOTIFICATIONS
      if (!prefs.getBoolean("asked", false) || shouldShowRequestPermissionRationale(permission)) {
        prefs.edit().putBoolean("asked", true).apply()
        return requestPermissions(arrayOf(permission), 1)
      }
    }
    startActivity(
      if (Build.VERSION.SDK_INT >= 26) Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
      else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
    )
  }
}
