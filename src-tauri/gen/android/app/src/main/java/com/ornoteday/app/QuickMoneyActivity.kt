package com.ornoteday.app

import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.chip.ChipGroup
import com.google.android.material.dialog.MaterialAlertDialogBuilder

/** The quick form of the money widget, over the home screen. */
class QuickMoneyActivity : AppCompatActivity() {
  private val colors by lazy { Colors.of(Agenda.isDark(this)) }
  private val ink by lazy { colors.ink.toArgb() }
  private lateinit var amount: EditText
  private lateinit var detail: EditText
  private lateinit var hint: TextView
  private lateinit var state: Money.State
  private var account: String? = null
  private var category: Money.Option? = null
  private var saved = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val kind = if (intent.action == "ingreso") "ingreso" else "gasto"
    val now = Money.state(this)
    if (now == null || now.accounts.isEmpty()) {
      // The app asks for the account to sign in with, or for the first one with money.
      startActivity(Money.openApp(this, kind))
      return finish()
    }
    state = now
    account = (state.accounts.find { it.id == state.last } ?: state.accounts[0]).id

    val sheet = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      background = shape(colors.sheet.toArgb(), 26).apply { cornerRadii = FloatArray(8) { if (it < 4) dp(26).toFloat() else 0f } }
      setPadding(dp(20), dp(20), dp(20), dp(20))
      isClickable = true // A tap here must not count as outside.
    }
    sheet.addView(text(if (kind == "gasto") "Nuevo gasto" else "Nuevo ingreso", 22f, bold = true).also { ViewCompat.setAccessibilityHeading(it, true) })
    amount = field("Valor", 26f).apply {
      inputType = InputType.TYPE_CLASS_NUMBER
      hint = "$0"
      typeface = Typeface.DEFAULT_BOLD
      addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit
        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit
        override fun afterTextChanged(s: Editable) {
          val text = Pesos.read(s.toString())?.let(Pesos::text) ?: ""
          if (text != s.toString()) {
            // The dots move the text: leave the cursor before the same digits.
            val after = s.substring(selectionEnd.coerceIn(0, s.length)).count(Char::isDigit)
            setText(text)
            var at = text.length
            var digits = 0
            while (digits < after && at > 1) if (text[--at].isDigit()) digits++
            setSelection(at)
          } else check()
        }
      })
    }
    // Without this the number keyboard does not offer the dots and the sign that the text gets.
    amount.keyListener = android.text.method.DigitsKeyListener.getInstance("0123456789.$")
    amount.setRawInputType(InputType.TYPE_CLASS_NUMBER)
    sheet.addView(amount, spaced(12))
    sheet.addView(text(if (kind == "gasto") "Lo pagaste con" else "Entró a", 15f, bold = true), spaced(16))
    sheet.addView(options(state.accounts, { it.id == account }) { account = it.id }, spaced(8))
    val categories = state.categories.filter { it.kind == kind }
    if (categories.isNotEmpty()) {
      sheet.addView(text("Categoría", 15f, bold = true), spaced(16))
      sheet.addView(options(categories, { it.id == category?.id }) { category = if (category?.id == it.id) null else it }, spaced(8))
    }
    hint = text("", 15f).apply { ViewCompat.setAccessibilityLiveRegion(this, ViewCompat.ACCESSIBILITY_LIVE_REGION_POLITE) }
    sheet.addView(hint, spaced(10))
    detail = field("Detalle (opcional)", 16f).apply {
      hint = "Detalle (opcional)"
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      filters = arrayOf(InputFilter.LengthFilter(300))
      imeOptions = EditorInfo.IME_ACTION_DONE
    }
    sheet.addView(detail, spaced(10))
    val save = text("Guardar", 17f, bold = true).apply {
      gravity = Gravity.CENTER
      minHeight = dp(52)
      setTextColor(colors.back.toArgb())
      background = shape(ink, 12)
      ViewCompat.setAccessibilityDelegate(this, ButtonRole)
      setOnClickListener { save(kind) }
    }
    val scroll = ScrollView(this).apply {
      isFillViewport = false
      addView(sheet)
    }
    // Outside the part that scrolls, so the keyboard never hides it.
    val bottom = FrameLayout(this).apply {
      setBackgroundColor(colors.sheet.toArgb())
      setPadding(dp(20), 0, dp(20), dp(16))
      isClickable = true
      addView(save, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    }
    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.BOTTOM
      addView(scroll, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, 0f).apply { weight = 0f })
      addView(bottom)
    }
    val root = FrameLayout(this).apply {
      addView(column, FrameLayout.LayoutParams(minOf(resources.displayMetrics.widthPixels, dp(520)), MATCH_PARENT, Gravity.CENTER_HORIZONTAL))
      setOnClickListener { leave() }
    }
    column.setOnClickListener { leave() }
    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
      root.setPadding(bars.left, bars.top, bars.right, keyboard.bottom)
      bottom.setPadding(dp(20), 0, dp(20), dp(16) + if (keyboard.bottom > 0) 0 else bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setContentView(root)
    onBackPressedDispatcher.addCallback(this) { leave() }
    check()
    amount.requestFocus() // The manifest opens the keyboard for it.
  }

  private fun check() {
    if (!::hint.isInitialized) return
    val limit = category?.limit
    hint.visibility = if (limit == null) View.GONE else View.VISIBLE
    if (limit == null) return
    val (text, warning) = Pesos.hint(category!!.name, Money.spent(this, state.user, category!!.id), limit, Pesos.read(amount.text.toString()) ?: 0)
    hint.text = if (warning) "⚠ $text" else text
    hint.setTextColor(if (warning) colors.warn.toArgb() else colors.soft.toArgb())
  }

  private fun save(kind: String) {
    if (saved) return
    val value = Pesos.read(amount.text.toString())
    if (value == null) {
      amount.error = "Escribe un valor mayor que cero."
      amount.requestFocus()
      return
    }
    saved = true
    if (!Money.add(this, state.user, kind, value, account!!, category?.id, detail.text.toString().trim())) {
      saved = false
      return Toast.makeText(this, "No se pudo guardar. Revisa el espacio del celular.", Toast.LENGTH_LONG).show()
    }
    Toast.makeText(this, if (kind == "gasto") "Gasto guardado" else "Ingreso guardado", Toast.LENGTH_SHORT).show()
    finish()
  }

  private fun leave() {
    if (amount.text.isEmpty() && detail.text.isEmpty()) return finish()
    MaterialAlertDialogBuilder(this).setTitle("¿Descartar lo que escribiste?")
      .setPositiveButton("Descartar") { _, _ -> finish() }.setNegativeButton("Seguir editando", null).show()
  }

  private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
  private fun shape(color: Int, radius: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(radius).toFloat() }
  private fun spaced(top: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(top) }
  private fun text(value: String, size: Float, bold: Boolean = false) = TextView(this).apply {
    text = value
    textSize = size
    setTextColor(ink)
    if (bold) typeface = Typeface.DEFAULT_BOLD
  }
  private fun field(name: String, size: Float) = EditText(this).apply {
    contentDescription = name
    textSize = size
    isSingleLine = true
    minHeight = dp(52)
    setPadding(dp(14), dp(8), dp(14), dp(8))
    setTextColor(ink)
    setHintTextColor(colors.soft.toArgb())
    backgroundTintList = null
    background = shape(colors.raise.toArgb(), 12)
  }

  /** Choices that wrap onto more lines. */
  private fun options(list: List<Money.Option>, chosen: (Money.Option) -> Boolean, choose: (Money.Option) -> Unit): View {
    val group = ChipGroup(this).apply { chipSpacingHorizontal = dp(8); chipSpacingVertical = dp(8) }
    fun paint() = list.forEachIndexed { i, option ->
      (group.getChildAt(i) as TextView).apply {
        isSelected = chosen(option)
        setTextColor(if (isSelected) colors.back.toArgb() else ink)
        background = shape(if (isSelected) ink else colors.raise.toArgb(), 12)
      }
    }
    for (option in list) group.addView(text(option.name, 16f).apply {
      gravity = Gravity.CENTER
      minHeight = dp(44)
      setPadding(dp(14), 0, dp(14), 0)
      ViewCompat.setAccessibilityDelegate(this, ButtonRole)
      setOnClickListener { choose(option); paint(); check() }
    })
    paint()
    return group
  }
}

private object ButtonRole : androidx.core.view.AccessibilityDelegateCompat() {
  override fun onInitializeAccessibilityNodeInfo(host: View, info: androidx.core.view.accessibility.AccessibilityNodeInfoCompat) {
    super.onInitializeAccessibilityNodeInfo(host, info)
    info.className = android.widget.Button::class.java.name
  }
}
