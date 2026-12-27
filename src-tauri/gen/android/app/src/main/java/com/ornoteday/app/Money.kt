package com.ornoteday.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Pure texts and numbers of the quick form, the same as in src/money.ts. */
object Pesos {
  fun text(n: Long) = "${if (n < 0) "-" else ""}$${Math.abs(n).toString().replace(Regex("\\B(?=(\\d{3})+$)"), ".")}"
  /** Up to 12 digits, like the app. */
  fun read(text: String): Long? = text.filter { it in '0'..'9' }.trimStart('0').take(12).toLongOrNull()

  /** `limitHint`: the text, and whether it is a warning. */
  fun hint(name: String, spent: Long, limit: Long, amount: Long): Pair<String, Boolean> {
    val left = limit - spent - amount
    val text = if (amount == 0L) (if (left < 0) "Ya pasaste el límite de $name por ${text(-left)}." else "Te quedan ${text(left)} en $name.")
      else if (left < 0) "Con este gasto te pasas por ${text(-left)} del límite de $name."
      else "Después de este gasto te quedan ${text(left)} en $name."
    return text to ((spent + amount) * 5 >= limit * 4)
  }
}

/**
 * What the quick form needs while the app is closed, and the movements it saved. It never opens the
 * app's database, for the same reason as [Agenda]: the page stores them there when it next runs.
 */
object Money {
  class Option(val id: String, val name: String, val kind: String, val color: Int, val limit: Long?)
  class State(val user: String, val accounts: List<Option>, val last: String, val categories: List<Option>)

  private fun prefs(context: Context) = context.getSharedPreferences("money", Context.MODE_PRIVATE)
  private fun snapshot(context: Context) = prefs(context).getString("snapshot", null)?.takeIf { it != "null" }?.let { JSONObject(it) }
  private fun queued(context: Context) = JSONArray(prefs(context).getString("queue", null) ?: "[]").let { list -> List(list.length()) { list.getJSONObject(it) } }
  private fun today() = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  /** Null if nobody is signed in. */
  @Synchronized
  fun state(context: Context): State? {
    val o = snapshot(context) ?: return null
    fun options(name: String) = o.getJSONArray(name).let { list ->
      List(list.length()) {
        val x = list.getJSONObject(it)
        Option(x.getString("id"), x.getString("name"), x.optString("kind"), x.optInt("color"), if (x.isNull("limit")) null else x.getLong("limit"))
      }
    }
    val user = o.getString("user")
    val last = queued(context).lastOrNull { it.getString("user") == user }?.getString("account_id") ?: o.getString("last")
    return State(user, options("accounts"), last, options("categories"))
  }

  /** Spent this month, with what the page has not stored yet. */
  @Synchronized
  fun spent(context: Context, user: String, category: String): Long {
    val o = snapshot(context) ?: return 0
    val month = today().substring(0, 7)
    val stored = if (o.getString("month") == month) o.getJSONObject("spent").optLong(category) else 0
    return stored + queued(context).filter { it.getString("user") == user && it.optString("category_id") == category && it.getString("day").startsWith(month) }.sumOf { it.getLong("amount") }
  }

  /** False if the phone could not write it. */
  @Synchronized
  fun add(context: Context, user: String, kind: String, amount: Long, account: String, category: String?, detail: String): Boolean {
    val now = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
    val movement = JSONObject().put("id", UUID.randomUUID().toString()).put("user", user).put("created_at", now).put("kind", kind).put("day", today())
      .put("amount", amount).put("account_id", account).put("category_id", category ?: JSONObject.NULL).put("detail", detail)
    return prefs(context).edit().putString("queue", JSONArray(queued(context) + movement).toString()).commit()
  }

  /** The page's new snapshot, and the ids that are already in the database. */
  @Synchronized
  fun save(context: Context, snapshot: String, handled: String) {
    val done = JSONArray(handled).let { list -> List(list.length()) { list.getString(it) } }
    prefs(context).edit().putString("snapshot", snapshot).putString("queue", JSONArray(queued(context).filter { it.getString("id") !in done }).toString()).commit()
  }

  /** Those of another person wait until they sign in again. */
  @Synchronized
  fun queue(context: Context, user: String): String =
    JSONArray(queued(context).filter { it.getString("user") == user }.map { JSONObject(it.toString()).apply { remove("user") } }).toString()

  /** src/links.ts reads this link. */
  fun openApp(context: Context, kind: String): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse("${context.packageName}://dinero/$kind"), context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
}
