package com.ornoteday.app

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/**
 * The tasks for the widget and the notices while the app is closed: the last snapshot the page
 * saved, plus the boxes ticked in the widget since. It never opens the app's database, because a
 * second copy of SQLite in the same process can damage it.
 */
object Agenda {
  private const val CHANNEL = "tareas"
  private const val HOUR = 3_600_000L
  /** Name of each notice in the snapshot, and how many days before the tasks are due it comes. */
  private val KINDS = listOf("hoy" to 0, "man" to 1)

  private fun prefs(context: Context) = context.getSharedPreferences("agenda", Context.MODE_PRIVATE)
  private fun json(context: Context, name: String) = JSONObject(prefs(context).getString(name, null) ?: "{}")
  fun dayKey(offset: Int = 0) =
    SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Calendar.getInstance().apply { add(Calendar.DATE, offset) }.time)
  private fun time(snapshot: JSONObject, kind: String) = if (snapshot.isNull(kind)) null else snapshot.getString(kind)

  /** "HH:MM" on that day, in the phone's current time zone. */
  private fun moment(time: String, offset: Int = 0) = Calendar.getInstance().apply {
    add(Calendar.DATE, offset)
    set(Calendar.HOUR_OF_DAY, time.substring(0, 2).toInt())
    set(Calendar.MINUTE, time.substring(3).toInt())
    set(Calendar.SECOND, 0)
    set(Calendar.MILLISECOND, 0)
  }.timeInMillis

  fun isDark(context: Context) = json(context, "snapshot").optBoolean("dark", true)

  @Synchronized
  fun days(context: Context): Map<String, List<Item>> {
    val days = json(context, "snapshot").optJSONObject("days") ?: return emptyMap()
    val ticks = json(context, "ticks")
    fun text(o: JSONObject, name: String) = if (o.isNull(name)) null else o.getString(name)
    return days.keys().asSequence().associateWith { key ->
      val list = days.getJSONArray(key)
      List(list.length()) { i ->
        val o = list.getJSONObject(i)
        val id = o.getString("id")
        val day = text(o, "day")
        val tick = ticks.optJSONObject("$id $day")
        // A version before 0.2 saved neither day.
        Item(id, day, o.getString("title"), o.getString("time"), o.getInt("color"), (tick ?: o).getBoolean("done"), text(tick ?: o, "on"))
      }
    }
  }

  /** The page's new snapshot, and the ticks that it already stored in the database. */
  @Synchronized
  fun save(context: Context, snapshot: String, handled: String) {
    val old = json(context, "snapshot")
    val new = JSONObject(snapshot)
    val ticks = json(context, "ticks")
    val done = JSONArray(handled)
    for (i in 0 until done.length()) {
      val tick = done.getJSONObject(i)
      val key = "${tick.getString("id")} ${if (tick.isNull("day")) null else tick.getString("day")}"
      if (ticks.optJSONObject(key)?.getBoolean("done") == tick.getBoolean("done")) ticks.remove(key)
    }
    val edit = prefs(context).edit().putString("snapshot", snapshot).putString("ticks", ticks.toString())
    // A time that was just set and is already past starts tomorrow.
    for ((kind) in KINDS) {
      val at = time(new, kind) ?: continue
      if (at != time(old, kind) && moment(at) <= System.currentTimeMillis()) edit.putString(kind, "${dayKey()} $at")
    }
    edit.commit()
    schedule(context)
    refresh(context)
  }

  @Synchronized
  fun ticks(context: Context): String {
    val ticks = json(context, "ticks")
    return JSONArray(ticks.keys().asSequence().map { ticks.getJSONObject(it) }.toList()).toString()
  }

  @Synchronized
  fun tick(context: Context, id: String, day: String?, done: Boolean) {
    val tick = JSONObject().put("id", id).put("day", day ?: JSONObject.NULL).put("done", done).put("on", if (done) dayKey() else JSONObject.NULL)
    prefs(context).edit().putString("ticks", json(context, "ticks").put("$id $day", tick).toString()).commit()
  }

  /** One date of a payment: `PaymentDue` in src/agenda.ts. */
  private class Payment(val title: String, val income: Boolean, val link: String)

  private fun payments(context: Context, offset: Int): List<Payment> {
    // A version before 0.5 saved none.
    val list = json(context, "snapshot").optJSONArray("payments") ?: return emptyList()
    return List(list.length()) { list.getJSONObject(it) }.filter { it.getString("day") == dayKey(offset) }
      .map { Payment(it.getString("title"), it.getBoolean("income"), it.getString("link")) }
  }

  /** Redraws the widgets and withdraws notices whose tasks are all done. */
  fun refresh(context: Context, finished: () -> Unit = {}) {
    for ((kind, offset) in KINDS) if (pending(context, offset).isEmpty() && payments(context, offset).isEmpty()) NotificationManagerCompat.from(context).cancel(kind, 0)
    CoroutineScope(Dispatchers.Default).launch {
      try {
        redrawWidgets(context)
      } finally {
        finished()
      }
    }
  }

  // --- Notices ---

  /** Routines are never announced. */
  private fun pending(context: Context, offset: Int) = days(context)[dayKey(offset)].orEmpty().filter { it.day == null && !it.done }

  /** Shows what is due by now and has not been shown. */
  @Synchronized
  private fun announce(context: Context) {
    val snapshot = json(context, "snapshot")
    val now = System.currentTimeMillis()
    val edit = prefs(context).edit()
    val shown = mutableSetOf<Int>()
    for ((kind, offset) in KINDS) {
      val at = time(snapshot, kind) ?: continue
      val mark = "${dayKey()} $at"
      if (moment(at) > now || prefs(context).getString(kind, null) == mark) continue
      edit.putString(kind, mark)
      shown += offset
    }
    val snoozes = json(context, "snoozes")
    for (due in snoozes.keys().asSequence().toList()) {
      if (snoozes.getLong(due) > now) continue
      snoozes.remove(due)
      // By now "tomorrow" may be today, and today may be over.
      for ((_, offset) in KINDS) if (due == dayKey(offset)) shown += offset
    }
    edit.putString("snoozes", snoozes.toString()).commit()
    for (offset in shown) show(context, offset)
  }

  @SuppressLint("MissingPermission") // Checked with areNotificationsEnabled.
  private fun show(context: Context, offset: Int) {
    val tasks = pending(context, offset).map { it.title }
    val manager = NotificationManagerCompat.from(context)
    val payments = payments(context, offset)
    if (tasks.isEmpty() && payments.isEmpty() || !manager.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= 26)
      manager.createNotificationChannel(NotificationChannel(CHANNEL, context.getString(R.string.notices), NotificationManager.IMPORTANCE_DEFAULT))
    val day = if (offset == 0) "hoy" else "mañana"
    // Same words as `noticeFor` in src/agenda.ts, which Windows uses.
    val names = tasks + payments.map { it.title }
    val alone = payments.singleOrNull()?.takeIf { tasks.isEmpty() }
    val incomes = payments.count { it.income }
    val parts = listOf("tarea" to tasks.size, "pago" to payments.size - incomes, "ingreso" to incomes).filter { it.second > 0 }.map { (one, n) -> "$n $one${if (n == 1) "" else "s"}" }
    val title = when {
      alone != null -> "${alone.title} ${if (alone.income) "llega" else "vence"} $day"
      payments.isNotEmpty() -> "${(parts.dropLast(1).joinToString(", ") + " y ").takeIf { parts.size > 1 } ?: ""}${parts.last()} para $day"
      tasks.size == 1 -> "1 tarea vence $day"
      else -> "${tasks.size} tareas vencen $day"
    }
    val body = if (alone != null) "Regístralo en Dinero cuando pase." else names.take(4).joinToString(", ") + if (names.size > 4) " y ${names.size - 4} más" else ""
    // Each link is another PendingIntent, because Android compares the address too.
    fun page(link: String) = PendingIntent.getActivity(context, 0, openLink(context, link), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val later = Intent(context, AgendaReceiver::class.java).setAction(AgendaReceiver.SNOOZE).putExtra("due", dayKey(offset))
    val snooze = PendingIntent.getBroadcast(context, offset, later, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val notice = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_notice)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setContentIntent(page(if (tasks.isEmpty()) "dinero" else "tareas"))
      .setAutoCancel(true)
    if (tasks.isNotEmpty()) notice.addAction(0, context.getString(R.string.see_tasks), page("tareas"))
    val only = payments.singleOrNull()?.takeIf { offset == 0 }
    if (only != null) notice.addAction(0, context.getString(if (only.income) R.string.arrived else R.string.paid), page(only.link))
    else if (payments.isNotEmpty()) notice.addAction(0, context.getString(R.string.see_money), page("dinero"))
    notice.addAction(0, context.getString(R.string.remind_later), snooze)
    manager.notify(KINDS[offset].first, 0, notice.build())
  }

  @Synchronized
  fun snooze(context: Context, due: String) {
    for ((kind, offset) in KINDS) if (due == dayKey(offset)) NotificationManagerCompat.from(context).cancel(kind, 0)
    val snoozes = json(context, "snoozes").put(due, System.currentTimeMillis() + HOUR)
    prefs(context).edit().putString("snoozes", snoozes.toString()).commit()
  }

  /** Sets the next alarm. Inexact on purpose: exact ones need a special permission. */
  @Synchronized
  private fun schedule(context: Context) {
    val snapshot = json(context, "snapshot")
    val now = System.currentTimeMillis()
    val times = KINDS.mapNotNull { (kind) ->
      val at = time(snapshot, kind) ?: return@mapNotNull null
      val shown = prefs(context).getString(kind, null) == "${dayKey()} $at"
      if (shown) moment(at, 1) else maxOf(moment(at), now)
    }.toMutableList()
    val snoozes = json(context, "snoozes")
    for (due in snoozes.keys()) times += snoozes.getLong(due)

    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    fun intent(action: String) =
      PendingIntent.getBroadcast(context, 0, Intent(context, AgendaReceiver::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val next = times.minOrNull()
    if (next == null) alarms.cancel(intent(AgendaReceiver.NOTICE))
    else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, intent(AgendaReceiver.NOTICE))
    // The widget starts a new day; no need to wake the phone for that.
    alarms.set(AlarmManager.RTC, moment("00:00", 1), intent(AgendaReceiver.MIDNIGHT))
  }

  /** Catches up after an alarm, a restart, an update of the app or a change of the clock. */
  fun catchUp(context: Context, finished: () -> Unit) {
    announce(context)
    schedule(context)
    refresh(context, finished)
  }

  /** src/links.ts reads these links. */
  fun openTasks(context: Context, create: Boolean = false) = openLink(context, if (create) "tareas/nueva" else "tareas")
  private fun openLink(context: Context, link: String): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse("${context.packageName}://$link"), context, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}

class AgendaReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == SNOOZE) Agenda.snooze(context, intent.getStringExtra("due") ?: return)
    val pending = goAsync()
    Agenda.catchUp(context.applicationContext) { pending.finish() }
  }

  companion object {
    const val NOTICE = "notice"
    const val MIDNIGHT = "midnight"
    const val SNOOZE = "snooze"
  }
}
