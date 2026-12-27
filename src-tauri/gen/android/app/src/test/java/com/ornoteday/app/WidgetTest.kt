package com.ornoteday.app

import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetTest {
  private fun task(title: String, on: String? = null) = Item(title, null, title, "", -1, on != null, on)
  private fun routine(day: String) = Item("r", day, "Rutina", "", -1, false, null)
  private fun see(days: Map<String, List<Item>>, span: Span, today: String) =
    Days.groups(days, span, today).map { g -> (listOf(g.name) + g.items.map { it.title }).joinToString(": ") }

  /** The same cases as in tests/agenda.test.ts. */
  @Test fun groupsTodayTheWeekAndTheMonth() {
    val days = mapOf(
      "2026-12-20" to listOf(task("vieja")), "2026-12-21" to listOf(task("vieja hecha hoy", "2026-12-30")),
      "2026-12-30" to listOf(task("hoy hecha", "2026-12-30"), routine("2026-12-30")), "2026-12-31" to listOf(task("jueves"), routine("2026-12-31")),
      "2027-01-02" to listOf(routine("2027-01-02")), "2027-01-03" to listOf(task("domingo"), routine("2027-01-03")), "2027-01-04" to listOf(task("lunes")),
    )
    val late = "Atrasadas: vieja: vieja hecha hoy"
    assertEquals(listOf(late, "Hoy: hoy hecha: Rutina"), see(days, Span.HOY, "2026-12-30"))
    assertEquals(listOf(late, "Hoy: hoy hecha", "Mañana: jueves", "Domingo 3 de enero de 2027: domingo"), see(days, Span.SEMANA, "2026-12-30"))
    assertEquals(listOf(late, "Hoy: hoy hecha", "Mañana: jueves"), see(days, Span.MES, "2026-12-30"))
    assertEquals("20 dic", Days.groups(days, Span.HOY, "2026-12-30")[0].items[0].time)
    assertEquals(listOf("Atrasadas: vieja", "Hoy: jueves: Rutina"), see(days, Span.HOY, "2026-12-31"))
    assertEquals(listOf("Atrasadas: vieja: jueves", "Domingo 3: domingo", "Lunes 4: lunes"), see(days, Span.MES, "2027-01-01"))
    assertEquals(listOf("Atrasadas: vieja: jueves: domingo: lunes"), see(days, Span.SEMANA, "2027-01-05"))
  }

  @Test fun daysCrossMonthsAndLeapYears() {
    assertEquals(listOf("2028-02-29", "2027-03-01", "2027-01-01"), listOf(Days.add("2028-02-28", 1), Days.add("2027-02-28", 1), Days.add("2026-12-31", 1)))
  }

  @Test fun money() {
    assertEquals(listOf("$0", "$999", "$1.000", "$12.345.678"), listOf(0L, 999, 1000, 12345678).map(Pesos::text))
    assertEquals(listOf(null, null, 12000L, 123456789012L), listOf("", "0", "$12.000", "1234567890123").map(Pesos::read))
    assertEquals("Te quedan $20.000 en Comida." to true, Pesos.hint("Comida", 80_000, 100_000, 0))
    assertEquals("Después de este gasto te quedan $50.000 en Comida." to false, Pesos.hint("Comida", 20_000, 100_000, 30_000))
    assertEquals("Con este gasto te pasas por $5.000 del límite de Comida." to true, Pesos.hint("Comida", 80_000, 100_000, 25_000))
    assertEquals("Ya pasaste el límite de Comida por $1." to true, Pesos.hint("Comida", 100_001, 100_000, 0))
  }
}
