package com.ornoteday.app

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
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
import androidx.glance.semantics.contentDescription
import androidx.glance.semantics.semantics
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

val VERSION = longPreferencesKey("version")
private val SPAN = stringPreferencesKey("span")
private val TO = ActionParameters.Key<String>("to")
private val ID = ActionParameters.Key<String>("id")
private val DAY = ActionParameters.Key<String>("day")
private val DONE = ActionParameters.Key<Boolean>("done")

/** The palette of src/styles.css. */
class Colors(val back: Color, val sheet: Color, val raise: Color, val ink: Color, val soft: Color, val warn: Color, val categories: List<Color>) {
  companion object {
    fun of(dark: Boolean) = if (dark) NIGHT else DAYTIME
  }
}
private val NIGHT = Colors(
  Color(0xFF000000), Color(0xFF121212), Color(0xFF242424), Color(0xFFF5F5F5), Color(0xFFABABAB), Color(0xFFFFC24D),
  listOf(0xFF5A4100, 0xFF22397A, 0xFF12503B, 0xFF66284A, 0xFF48307D, 0xFF693313, 0xFF104F61).map { Color(it) },
)
private val DAYTIME = Colors(
  Color(0xFFFFFFFF), Color(0xFFFFFFFF), Color(0xFFE4E4E4), Color(0xFF111111), Color(0xFF595959), Color(0xFF8A5200),
  listOf(0xFFFFDC94, 0xFFC3D2FF, 0xFFB9E3D2, 0xFFF8C8DC, 0xFFDCCBFA, 0xFFFFCDB5, 0xFFBFE6F2).map { Color(it) },
)

class TaskWidget : GlanceAppWidget() {
  override val sizeMode = SizeMode.Exact

  override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent {
    // `redrawWidgets` changes this, which runs these lines again in a widget that is still active.
    currentState(VERSION)
    val span = Span.entries.find { it.name == currentState(SPAN) } ?: Span.HOY
    Tasks(Days.groups(Agenda.days(context), span, Agenda.dayKey()), span, Agenda.isDark(context))
  }

  @Composable
  private fun Tasks(groups: List<Group>, span: Span, dark: Boolean) {
    val context = LocalContext.current
    val colors = Colors.of(dark)
    val items = groups.flatMap { it.items }
    val ink = ColorProvider(colors.ink)
    val left = items.count { !it.done }
    val status = if (items.isEmpty()) "" else if (left == 0) "Todo listo" else if (left == 1) "Queda 1" else "Quedan $left"
    val tall = LocalSize.current.height >= 260.dp
    // Then there is only room for the choices and the list.
    val short = LocalSize.current.height < 150.dp
    Column(GlanceModifier.fillMaxSize().background(colors.back).cornerRadius(26.dp).padding(if (short) 10.dp else 16.dp)) {
      if (!short) Row(GlanceModifier.fillMaxWidth().clickable(actionStartActivity(Agenda.openTasks(context))), verticalAlignment = Alignment.CenterVertically) {
        val today = SimpleDateFormat("EEEE d", Locale.forLanguageTag("es")).format(Date())
        Text("Hoy, $today", GlanceModifier.defaultWeight(), TextStyle(ink, 20.sp, FontWeight.Bold), maxLines = 1)
        Text(status, style = TextStyle(ColorProvider(colors.soft), 14.sp))
      }
      if (!short) Spacer(GlanceModifier.height(8.dp))
      Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        for (choice in Span.entries) {
          val on = choice == span
          Text(
            choice.label,
            GlanceModifier.defaultWeight().background(if (on) colors.ink else colors.back).cornerRadius(10.dp).padding(vertical = if (short) 7.dp else 10.dp)
              .semantics { contentDescription = if (on) "${choice.label}, elegido" else "Ver ${choice.label}" }
              .clickable(actionRunCallback<ShowSpan>(actionParametersOf(TO to choice.name))),
            TextStyle(ColorProvider(if (on) colors.back else colors.ink), 15.sp, FontWeight.Bold, textAlign = TextAlign.Center),
            maxLines = 1,
          )
        }
        // No room for the big button.
        if (!tall) Text("+", GlanceModifier.padding(horizontal = 14.dp).semantics { contentDescription = "Crear tarea" }.clickable(actionStartActivity(Agenda.openTasks(context, true))), TextStyle(ink, 26.sp, FontWeight.Bold))
      }
      Spacer(GlanceModifier.height(if (short) 6.dp else 8.dp))
      // Another place in the column makes it another list, which starts at the top.
      repeat(span.ordinal) { Spacer(GlanceModifier.height(0.dp)) }
      if (items.isEmpty()) Text(span.empty, GlanceModifier.defaultWeight(), TextStyle(ColorProvider(colors.soft), 15.sp))
      else LazyColumn(GlanceModifier.defaultWeight().fillMaxWidth()) {
        // Today alone needs no heading, unless something overdue comes first.
        val plain = span == Span.HOY && groups.size == 1 && groups[0].name == "Hoy"
        items(groups.flatMap { g -> (if (plain) emptyList() else listOf(g.name)) + g.items }) { item ->
          if (item !is Item) return@items Text(item as String, GlanceModifier.fillMaxWidth().padding(top = 4.dp, bottom = 6.dp), TextStyle(ink, 15.sp, FontWeight.Bold))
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
}

/** Every widget of the app: a new theme also changes the one for money. */
suspend fun redrawWidgets(context: Context) {
  for (widget in listOf(TaskWidget(), MoneyWidget())) for (id in GlanceAppWidgetManager(context).getGlanceIds(widget.javaClass)) {
    updateAppWidgetState(context, id) { it[VERSION] = System.nanoTime() }
    widget.update(context, id)
  }
}

class ShowSpan : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    updateAppWidgetState(context, glanceId) { it[SPAN] = parameters[TO] ?: return@updateAppWidgetState }
    TaskWidget().update(context, glanceId)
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
