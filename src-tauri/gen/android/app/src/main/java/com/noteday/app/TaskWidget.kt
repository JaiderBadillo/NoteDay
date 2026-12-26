package com.noteday.app

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.appwidget.CheckBox
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.currentState
import androidx.glance.layout.Column
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle

// Sample tasks for the technical test; the Windows widget has the same ones in src/widget.ts.
private val TASKS = listOf("Revisar mis notas", "Comprar café", "Llamar a mamá")

private val TASK = ActionParameters.Key<String>("task")
private val BACKGROUND = ColorProvider(day = Color.White, night = Color.Black)
private val TEXT = ColorProvider(day = Color(0xFF111111), night = Color(0xFFEEEEEE))

class TaskWidget : GlanceAppWidget() {
  override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent { Tasks() }

  @Composable
  private fun Tasks() {
    Column(GlanceModifier.fillMaxSize().background(BACKGROUND).padding(12.dp)) {
      Text("Tareas de hoy", style = TextStyle(TEXT, 16.sp, FontWeight.Bold))
      TASKS.forEach { task ->
        CheckBox(
          checked = currentState(booleanPreferencesKey(task)) ?: false,
          onCheckedChange = actionRunCallback<ToggleTask>(actionParametersOf(TASK to task)),
          text = task,
          style = TextStyle(TEXT, 14.sp),
          modifier = GlanceModifier.padding(top = 8.dp),
        )
      }
    }
  }
}

class ToggleTask : ActionCallback {
  override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
    val key = booleanPreferencesKey(parameters[TASK] ?: return)
    updateAppWidgetState(context, glanceId) { it[key] = !(it[key] ?: false) }
    TaskWidget().update(context, glanceId)
  }
}

class TaskWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget = TaskWidget()
}
