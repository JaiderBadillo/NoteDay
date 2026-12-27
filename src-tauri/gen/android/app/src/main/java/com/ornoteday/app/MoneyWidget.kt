package com.ornoteday.app

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider

/** Two buttons and no amounts: anyone can see a home screen. */
class MoneyWidget : GlanceAppWidget() {
  override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent {
    currentState(VERSION)
    val colors = Colors.of(Agenda.isDark(context))
    Row(GlanceModifier.fillMaxSize().background(colors.back).cornerRadius(26.dp).padding(10.dp)) {
      Kind("Gasto", "− ", "gasto", colors)
      Spacer(GlanceModifier.width(8.dp))
      Kind("Ingreso", "+ ", "ingreso", colors)
    }
  }

  @Composable
  private fun androidx.glance.layout.RowScope.Kind(name: String, sign: String, kind: String, colors: Colors) {
    val main = kind == "gasto"
    // The action keeps the two intents apart.
    val open = Intent(LocalContext.current, QuickMoneyActivity::class.java).setAction(kind).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    Box(
      GlanceModifier.defaultWeight().fillMaxHeight().background(if (main) colors.ink else colors.raise).cornerRadius(18.dp).clickable(actionStartActivity(open)),
      contentAlignment = Alignment.Center,
    ) { Text("$sign$name", style = TextStyle(ColorProvider(if (main) colors.back else colors.ink), 17.sp, FontWeight.Bold), maxLines = 1) }
  }
}

class MoneyWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = MoneyWidget()
}
