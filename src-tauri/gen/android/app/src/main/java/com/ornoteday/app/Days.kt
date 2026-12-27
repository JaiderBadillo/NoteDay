package com.ornoteday.app

import java.util.Calendar
import java.util.TimeZone

/** One line of `Snapshot` in src/agenda.ts. [day] is set for a routine; [on] is the day it was done. */
class Item(val id: String, val day: String?, val title: String, val time: String, val color: Int, val done: Boolean, val on: String?)

class Group(val name: String, val items: List<Item>)

enum class Span(val label: String, val empty: String) {
  HOY("Hoy", "No tienes nada para hoy."),
  SEMANA("Semana", "No queda nada esta semana."),
  MES("Mes", "No queda nada este mes."),
}

/** The rules of `widgetGroups` in src/agenda.ts: change both. Days are "YYYY-MM-DD". */
object Days {
  private val NAMES = listOf("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")
  private val MONTHS = listOf("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre")

  /** In UTC, where every day has 24 hours. */
  private fun calendar(day: String) = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
    clear()
    set(day.substring(0, 4).toInt(), day.substring(5, 7).toInt() - 1, day.substring(8).toInt())
  }
  private fun two(n: Int) = n.toString().padStart(2, '0')
  private fun key(c: Calendar) = "${c.get(Calendar.YEAR)}-${two(c.get(Calendar.MONTH) + 1)}-${two(c.get(Calendar.DATE))}"
  fun add(day: String, n: Int) = key(calendar(day).apply { add(Calendar.DATE, n) })
  /** 0 is Monday. */
  private fun weekday(day: String) = (calendar(day).get(Calendar.DAY_OF_WEEK) + 5) % 7
  private fun monthEnd(day: String) = day.substring(0, 8) + two(calendar(day).getActualMaximum(Calendar.DATE))
  private fun number(day: String) = day.substring(8).toInt()
  private fun month(day: String) = MONTHS[day.substring(5, 7).toInt() - 1]

  fun long(day: String, today: String): String {
    val year = if (day.substring(0, 4) == today.substring(0, 4)) "" else " de ${day.substring(0, 4)}"
    val month = if (day.substring(0, 7) == today.substring(0, 7)) "" else " de ${month(day)}$year"
    return "${NAMES[weekday(day)]} ${number(day)}$month"
  }

  fun groups(days: Map<String, List<Item>>, span: Span, today: String): List<Group> {
    val last = when (span) {
      Span.HOY -> today
      Span.SEMANA -> add(today, 6 - weekday(today))
      Span.MES -> monthEnd(today)
    }
    val dates = days.keys.sorted()
    // The snapshot may be from days ago, so it can hold past routines and tasks finished on another day.
    val late = dates.filter { it < today }.flatMap { d ->
      days.getValue(d).filter { it.day == null && (!it.done || it.on == today) }
        .map { Item(it.id, null, it.title, "${number(d)} ${month(d).take(3)}", it.color, it.done, it.on) }
    }
    val name = { d: String -> if (d == today) "Hoy" else if (d == add(today, 1)) "Mañana" else long(d, today) }
    val rest = dates.filter { it in today..last }.map { d -> Group(name(d), days.getValue(d).filter { span == Span.HOY || it.day == null }) }
    return (listOf(Group("Atrasadas", late)) + rest).filter { it.items.isNotEmpty() }
  }
}
