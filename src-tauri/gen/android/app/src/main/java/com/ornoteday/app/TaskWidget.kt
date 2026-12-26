package com.ornoteday.app

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.CheckBox
import androidx.glance.appwidget.CheckboxDefaults
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val VERSION = longPreferencesKey("version")
private val ID = ActionParameters.Key<String>("id")
private val DAY = ActionParameters.Key<String>("day")
private val DONE = ActionParameters.Key<Boolean>("done")

/** The palette of src/styles.css. */
private class Colors(val back: Color, val raise: Color, val ink: Color, val soft: Color, val categories: List<Color>)
private val NIGHT = Colors(
  Color(0xFF000000), Color(0xFF242424), Color(0xFFF5F5F5), Color(0xFFABABAB),
  listOf(0xFF5A4100, 0xFF22397A, 0xFF12503B, 0xFF66284A, 0xFF48307D, 0xFF693313, 0xFF104F61).map { Color(it) },
)
private val DAYTIME = Colors(
  Color(0xFFFFFFFF), Color(0xFFE4E4E4), Color(0xFF111111), Color(0xFF595959),
  listOf(0xFFFFDC94, 0xFFC3D2FF, 0xFFB9E3D2, 0xFFF8C8DC, 0xFFDCCBFA, 0xFFFFCDB5, 0xFFBFE6F2).map { Color(it) },
)

class TaskWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent {
    // `redraw` changes this, which runs these lines again in a widget that is still active.
    currentState(VERSION)
    Tasks(Agenda.items(context, 0), Agenda.isDark(context))
  }

  @Composable
  private fun Tasks(items: List<Item>, dark: Boolean) {
    val context = LocalContext.current
    val colors = if (dark) NIGHT else DAYTIME
    val ink = ColorProvider(colors.ink)
    val left = items.count { !it.done }
    val status = if (items.isEmpty()) "" else if (left == 0) "Todo listo" else if (left == 1) "Queda 1" else "Quedan $left"
    val tall = LocalSize.current.height >= 200.dp
    Column(GlanceModifier.fillMaxSize().background(colors.back).cornerRadius(26.dp).padding(16.dp)) {
      Row(GlanceModifier.fillMaxWidth().clickable(actionStartActivity(Agenda.openTasks(context))), verticalAlignment = Alignment.CenterVertically) {
        val today = SimpleDateFormat("EEEE d", Locale.forLanguageTag("es")).format(Date())
        Text("Hoy, $today", GlanceModifier.defaultWeight(), TextStyle(ink, 20.sp, FontWeight.Bold), maxLines = 1)
        Text(status, style = TextStyle(ColorProvider(colors.soft), 14.sp))
        // No room for the big button.
        if (!tall) Text("+", GlanceModifier.padding(horizontal = 12.dp).clickable(actionStartActivity(Agenda.openTasks(context, true))), TextStyle(ink, 26.sp, FontWeight.Bold))
      }
      Spacer(GlanceModifier.height(10.dp))
      if (items.isEmpty()) Text("No tienes nada para hoy.", GlanceModifier.defaultWeight(), TextStyle(ColorProvider(colors.soft), 15.sp))
      else LazyColumn(GlanceModifier.defaultWeight().fillMaxWidth()) {
        items(items) { item ->
          // The padding is the gap between rows: a list cannot have one.
          Box(GlanceModifier.fillMaxWidth().padding(bottom = 6.dp)) {
            Row(
              GlanceModifier.fillMaxWidth().background(colors.categories.getOrElse(item.color) { colors.raise }).cornerRadius(10.dp).padding(horizontal = 8.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              CheckBox(
                checked = item.done,
                onCheckedChange = actionRunCallback<ToggleTask>(actionParametersOf(ID to item.id, DAY to (item.day ?: ""), DONE to !item.done)),
                modifier = GlanceModifier.defaultWeight(),
                text = item.title,
                style = TextStyle(ink, 15.sp, FontWeight.Bold, textDecoration = if (item.done) TextDecoration.LineThrough else TextDecoration.None),
                colors = CheckboxDefaults.colors(checkedColor = ink, uncheckedColor = ink),
                maxLines = 2,
              )
              if (item.time.isNotEmpty()) Text(item.time, GlanceModifier.padding(start = 8.dp), TextStyle(ink, 13.sp))
            }
          }
        }
      }
      if (tall) {
        Spacer(GlanceModifier.height(8.dp))
        Text(
          "Crear tarea",
          GlanceModifier.fillMaxWidth().background(colors.ink).cornerRadius(10.dp).padding(vertical = 12.dp).clickable(actionStartActivity(Agenda.openTasks(context, true))),
          TextStyle(ColorProvider(colors.back), 16.sp, FontWeight.Bold, textAlign = TextAlign.Center),
        )
      }
    }
  }

  companion object {
    suspend fun redraw(context: Context) {
      for (id in GlanceAppWidgetManager(context).getGlanceIds(TaskWidget::class.java)) {
        updateAppWidgetState(context, id) { it[VERSION] = System.nanoTime() }
        TaskWidget().update(context, id)
      }
    }
  }
}

class ToggleTask : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    Agenda.tick(context, parameters[ID] ?: return, parameters[DAY]?.ifEmpty { null }, parameters[DONE] ?: return)
    Agenda.refresh(context)
  }
}

class TaskWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = TaskWidget()
}
