//! The money workbook. `workbook` in money.ts decides every number; here each one is written as a
//! formula over the Movimientos table, with that number as its result for viewers that do not calculate.

use std::io::{Cursor, Read, Write};

use rust_xlsxwriter::{
    Chart, ChartFont, ChartFormat, ChartLayout, ChartLegendPosition, ChartLine, ChartSolidFill, ChartType, Color, DataValidation, ExcelDateTime, Format, FormatAlign, FormatBorder, Formula,
    Table, TableColumn, TableStyle, Workbook, Worksheet, XlsxError,
};
use serde::Deserialize;
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

#[derive(Deserialize)]
pub struct Row {
    /// "YYYY-MM-DD".
    day: String,
    kind: String,
    detail: String,
    category: String,
    account: String,
    target: String,
    /// Without a sign, except in adjustments.
    amount: i64,
}

#[derive(Deserialize)]
pub struct Category {
    name: String,
    count: u32,
    total: i64,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct Month {
    /// Its first day.
    day: String,
    income: i64,
    spending: i64,
}

#[derive(Deserialize)]
pub struct Account {
    name: String,
    /// What it had without the movements of this file.
    before: i64,
    income: i64,
    spending: i64,
    received: i64,
    sent: i64,
    adjusted: i64,
    balance: i64,
}

#[derive(Deserialize)]
pub struct Book {
    title: String,
    notes: Vec<String>,
    today: String,
    rows: Vec<Row>,
    income: i64,
    spending: i64,
    /// Spending per month, over the months with movements.
    average: i64,
    /// Only a whole month has limits.
    limits: bool,
    spending_by: Vec<Category>,
    income_by: Vec<Category>,
    months: Vec<Month>,
    accounts: Vec<Account>,
}

#[tauri::command(async)]
pub fn money_xlsx(book: Book) -> Result<tauri::ipc::Response, String> {
    file(&book).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// The library leaves the results of formulas out of what each chart remembers, so a preview would draw
/// empty charts. A copy with plain numbers has the same charts complete: they are taken from there.
fn file(book: &Book) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut live = ZipArchive::new(Cursor::new(build(book, true)?))?;
    let mut plain = ZipArchive::new(Cursor::new(build(book, false)?))?;
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..live.len() {
        let name = live.by_index_raw(i)?.name()?.to_string();
        if name.starts_with("xl/charts/chart") {
            let mut xml = Vec::new();
            plain.by_name(&name)?.read_to_end(&mut xml)?;
            out.start_file(name, SimpleFileOptions::default())?;
            out.write_all(&xml)?;
        } else {
            out.raw_copy_file(live.by_index_raw(i)?)?;
        }
    }
    Ok(out.finish()?.into_inner())
}

const MONEY: &str = "[$$-240A]#,##0;[Red]-[$$-240A]#,##0";
const INK: Color = Color::RGB(0x111111);
const SOFT: Color = Color::RGB(0x595959);
const LINE: Color = Color::RGB(0xD9D9D9);
const IN: Color = Color::RGB(0x257DE0);
const OUT: Color = Color::RGB(0xF47230);
/// The chart shows this many categories; all of them are in their sheet.
const TOP: usize = 12;

struct Styles {
    title: Format,
    note: Format,
    head: Format,
    head_right: Format,
    text: Format,
    date: Format,
    month: Format,
    money: Format,
    count: Format,
    percent: Format,
    total_text: Format,
    total_money: Format,
    total_count: Format,
}

impl Styles {
    fn new() -> Self {
        let cell = Format::new().set_align(FormatAlign::Top).set_border_bottom(FormatBorder::Thin).set_border_bottom_color(LINE);
        let head = Format::new().set_bold().set_font_color(Color::White).set_background_color(INK).set_align(FormatAlign::VerticalCenter);
        let total = Format::new().set_bold().set_border_top(FormatBorder::Medium).set_border_top_color(INK);
        Styles {
            title: Format::new().set_bold().set_font_size(20).set_font_color(INK),
            note: Format::new().set_font_color(SOFT).set_text_wrap().set_align(FormatAlign::Top),
            head_right: head.clone().set_align(FormatAlign::Right),
            head,
            // The mark that keeps a text as text even if someone edits a cell that starts with "=".
            text: cell.clone().set_text_wrap().set_quote_prefix(),
            date: cell.clone().set_num_format("dd/mm/yyyy").set_align(FormatAlign::Left),
            month: cell.clone().set_num_format("mmm yyyy").set_align(FormatAlign::Left),
            money: cell.clone().set_num_format(MONEY),
            count: cell.clone().set_num_format("#,##0"),
            percent: cell.set_num_format("0.0%"),
            total_text: total.clone(),
            total_count: total.clone().set_num_format("#,##0"),
            total_money: total.set_num_format(MONEY),
        }
    }
}

type Done = Result<(), XlsxError>;

/// Writes formulas, or only their results.
struct Writer {
    live: bool,
}
impl Writer {
    fn put(&self, sheet: &mut Worksheet, row: u32, col: u16, formula: &str, result: f64, format: &Format) -> Done {
        if self.live {
            sheet.write_formula_with_format(row, col, Formula::new(formula).set_result(result.to_string()), format)?;
        } else {
            sheet.write_number_with_format(row, col, result, format)?;
        }
        Ok(())
    }
}

/// A title, a note under it and the headings, which stay on every printed page. Returns the first row below.
fn heading(sheet: &mut Worksheet, s: &Styles, title: &str, note: &str, heads: &[&str], widths: &[f64]) -> Result<u32, XlsxError> {
    let last = heads.len() as u16 - 1;
    sheet.write_string_with_format(0, 0, title, &s.title)?;
    sheet.set_row_height(0, 30)?;
    sheet.merge_range(1, 0, 1, last, note, &s.note)?;
    // Excel does not fit the height of merged cells by itself.
    let chars: f64 = widths.iter().sum();
    sheet.set_row_height(1, 16.0 * (note.chars().count() as f64 / chars).ceil().max(1.0))?;
    heads_at(sheet, s, 3, heads)?;
    for (col, width) in widths.iter().enumerate() {
        sheet.set_column_width(col as u16, *width)?;
    }
    sheet.set_freeze_panes(4, 0)?;
    sheet.set_repeat_rows(3, 3)?;
    page(sheet, heads.len() > 5);
    Ok(4)
}

fn heads_at(sheet: &mut Worksheet, s: &Styles, row: u32, heads: &[&str]) -> Done {
    for (col, head) in heads.iter().enumerate() {
        sheet.write_string_with_format(row, col as u16, *head, if col == 0 { &s.head } else { &s.head_right })?;
    }
    sheet.set_row_height(row, 22)?;
    Ok(())
}

fn page(sheet: &mut Worksheet, wide: bool) {
    sheet.set_screen_gridlines(false).set_paper_size(9).set_print_fit_to_pages(1, 0).set_margins(0.5, 0.5, 0.6, 0.6, 0.3, 0.3);
    sheet.set_footer("&LOrNoteDay&RPágina &P de &N");
    if wide {
        sheet.set_landscape();
    }
}

fn build(book: &Book, live: bool) -> Result<Vec<u8>, XlsxError> {
    let mut workbook = Workbook::new();
    let s = Styles::new();
    let w = Writer { live };
    summary(workbook.add_worksheet(), book, &s, &w)?;
    movements(workbook.add_worksheet(), book, &s)?;
    categories(workbook.add_worksheet(), book, &s, &w)?;
    months(workbook.add_worksheet(), book, &s, &w)?;
    accounts(workbook.add_worksheet(), book, &s, &w)?;
    workbook.save_to_buffer()
}

fn summary(sheet: &mut Worksheet, book: &Book, s: &Styles, w: &Writer) -> Done {
    sheet.set_name("Resumen")?.set_tab_color(INK);
    page(sheet, false);
    sheet.set_print_fit_to_pages(1, 1);
    for col in 0..8 {
        sheet.set_column_width(col, 14)?;
    }
    sheet.write_string_with_format(0, 0, "OrNoteDay", &Format::new().set_bold().set_font_color(SOFT))?;
    sheet.merge_range(1, 0, 1, 7, &book.title, &s.title.clone().set_font_size(24).set_text_wrap())?;
    sheet.set_row_height(1, if book.title.chars().count() > 45 { 66 } else { 36 })?;
    let mut row = 2;
    for note in &book.notes {
        sheet.merge_range(row, 0, row, 7, note, &s.note)?;
        sheet.set_row_height(row, 16.0 * (note.chars().count() as f64 / 105.0).ceil().max(1.0))?;
        row += 1;
    }
    row += 1;

    let months_end = 4 + book.months.len();
    let average = format!("IFERROR(ROUND(SUM('Por mes'!C5:C{months_end})/SUMPRODUCT(--('Por mes'!B5:B{months_end}+'Por mes'!C5:C{months_end}>0)),0),0)");
    let (income, spending) = (r#"SUMIFS(Movimientos[Valor],Movimientos[Tipo],"Ingreso")"#, r#"SUMIFS(Movimientos[Valor],Movimientos[Tipo],"Gasto")"#);
    let cards: [(&str, String, i64, u32); 4] = [
        ("Ingresos", income.into(), book.income, 0xC3D2FF),
        ("Gastos", spending.into(), book.spending, 0xFFCDB5),
        ("Balance", format!("A{0}-C{0}", row + 2), book.income - book.spending, 0xB9E3D2),
        ("Gasto promedio por mes", average, book.average, 0xFFDC94),
    ];
    for (i, (name, formula, result, color)) in cards.iter().enumerate() {
        let col = i as u16 * 2;
        let card = Format::new().set_background_color(Color::RGB(*color)).set_font_color(INK).set_indent(1).set_border_right(FormatBorder::Thick).set_border_right_color(Color::White);
        sheet.merge_range(row, col, row, col + 1, name, &card.clone().set_align(FormatAlign::Bottom))?;
        let value = card.set_bold().set_font_size(18).set_num_format("[$$-240A]#,##0;-[$$-240A]#,##0").set_align(FormatAlign::Left).set_align(FormatAlign::VerticalCenter);
        sheet.merge_range(row + 1, col, row + 1, col + 1, "", &value)?;
        w.put(sheet, row + 1, col, formula, *result as f64, &value)?;
    }
    sheet.set_row_height(row, 24)?;
    sheet.set_row_height(row + 1, 36)?;
    sheet.merge_range(row + 2, 0, row + 2, 7, "Los traslados entre tus cuentas y los ajustes no cuentan como ingresos ni como gastos.", &s.note)?;
    sheet.set_row_height(row + 2, 18)?;

    let last = 3 + book.months.len() as u32;
    // Columns get too thin to tell apart after a couple of years.
    let mut time = Chart::new(if book.months.len() > 24 { ChartType::Line } else { ChartType::Column });
    for (col, name, color) in [(1, "Ingresos", IN), (2, "Gastos", OUT)] {
        let series = time.add_series().set_name(name).set_categories(("Por mes", 4, 0, last, 0)).set_values(("Por mes", 4, col, last, col));
        if book.months.len() > 24 {
            series.set_format(ChartFormat::new().set_line(ChartLine::new().set_color(color).set_width(2.25)));
        } else {
            series.set_format(ChartFormat::new().set_solid_fill(ChartSolidFill::new().set_color(color))).set_gap(if book.months.len() < 4 { 300 } else { 80 }).set_overlap(0);
        }
    }
    style(&mut time, "Ingresos y gastos por mes");
    time.legend().set_position(ChartLegendPosition::Top);
    time.x_axis().set_num_format("mmm yyyy").set_text_axis(true);
    time.y_axis().set_num_format("[$$-240A]#,##0").set_major_gridlines_line(ChartLine::new().set_color(LINE)).set_min(0);
    time.set_width(820).set_height(320);
    sheet.insert_chart(row + 4, 0, &time)?;

    let shown = book.spending_by.len().clamp(1, TOP) as u32;
    let mut parts = Chart::new(ChartType::Bar);
    parts
        .add_series()
        .set_name("Gastos")
        .set_categories(("Categorías", 4, 0, 3 + shown, 0))
        .set_values(("Categorías", 4, 2, 3 + shown, 2))
        .set_format(ChartFormat::new().set_solid_fill(ChartSolidFill::new().set_color(OUT)))
        .set_gap(60)
        .set_data_label(rust_xlsxwriter::ChartDataLabel::new().show_value().set_num_format("[$$-240A]#,##0"));
    style(&mut parts, if book.spending_by.len() > TOP { "Las 12 categorías en las que más gastaste" } else { "Gastos por categoría" });
    parts.legend().set_hidden();
    // In a chart with horizontal bars the library calls the vertical axis y, with the names.
    parts.y_axis().set_reverse();
    parts.x_axis().set_hidden(true).set_major_gridlines(false).set_min(0);
    // Room for the names at the left and for the amount after the longest bar.
    parts.plot_area().set_layout(&ChartLayout::new().set_offset(0.2, 0.2).set_dimensions(0.64, 0.75));
    parts.set_width(820).set_height(110 + shown * 34);
    // Rows are 20 pixels high.
    sheet.insert_chart(row + 21, 0, &parts)?;
    Ok(())
}

fn style(chart: &mut Chart, title: &str) {
    chart.title().set_name(title).set_font(ChartFont::new().set_size(14).set_bold().set_color(INK)).set_overlay(false);
    chart.chart_area().set_format(ChartFormat::new().set_line(ChartLine::new().set_color(LINE)));
}

fn movements(sheet: &mut Worksheet, book: &Book, s: &Styles) -> Done {
    sheet.set_name("Movimientos")?.set_tab_color(OUT);
    let heads = ["Fecha", "Tipo", "Detalle", "Categoría", "Cuenta", "Cuenta de destino", "Valor"];
    let widths = [13, 12, 42, 22, 22, 22, 17];
    // A table needs one row even if there is nothing to put in it.
    let last = book.rows.len().max(1) as u32;
    let columns: Vec<_> = heads.iter().map(|h| TableColumn::new().set_header(*h).set_header_format(if *h == "Valor" { &s.head_right } else { &s.head })).collect();
    sheet.add_table(0, 0, last, 6, &Table::new().set_name("Movimientos").set_style(TableStyle::None).set_columns(&columns))?;
    for (col, width) in widths.iter().enumerate() {
        sheet.set_column_width(col as u16, *width)?;
    }
    for (i, r) in book.rows.iter().enumerate() {
        let row = i as u32 + 1;
        // Excel has no dates before 1900.
        match ExcelDateTime::parse_from_str(&r.day) {
            Ok(date) => sheet.write_datetime_with_format(row, 0, &date, &s.date)?,
            Err(_) => sheet.write_string_with_format(row, 0, &r.day, &s.text)?,
        };
        for (col, text) in [&r.kind, &r.detail, &r.category, &r.account, &r.target].into_iter().enumerate() {
            sheet.write_string_with_format(row, col as u16 + 1, text, &s.text)?;
        }
        sheet.write_number_with_format(row, 6, r.amount as f64, &s.money)?;
    }
    sheet.add_data_validation(1, 1, last, 1, &DataValidation::new().allow_list_strings(&["Gasto", "Ingreso", "Traslado", "Ajuste"])?)?;
    sheet.set_row_height(0, 22)?;
    sheet.set_freeze_panes(1, 0)?;
    sheet.set_repeat_rows(0, 0)?;
    page(sheet, true);
    Ok(())
}

fn categories(sheet: &mut Worksheet, book: &Book, s: &Styles, w: &Writer) -> Done {
    sheet.set_name("Categorías")?.set_tab_color(Color::RGB(0xFFDC94));
    let mut heads = vec!["Gastos", "Movimientos", "Total", "Parte"];
    let mut widths = vec![34.0, 14.0, 18.0, 10.0];
    if book.limits {
        heads.extend(["Límite del mes", "Te queda"]);
        widths.extend([18.0, 18.0]);
    }
    let note = "Si cambias un movimiento en la hoja Movimientos, estos totales se actualizan. El orden no cambia, y una categoría nueva no aparece aquí.";
    let mut row = heading(sheet, s, "Categorías", note, &heads, &widths)?;
    for (kind, list, total) in [("Gasto", &book.spending_by, book.spending), ("Ingreso", &book.income_by, book.income)] {
        if kind == "Ingreso" {
            row += 2;
            heads_at(sheet, s, row, &["Ingresos", "Movimientos", "Total", "Parte"])?;
            row += 1;
        }
        let first = row + 1;
        if list.is_empty() {
            sheet.write_string_with_format(row, 0, if kind == "Gasto" { "Sin gastos" } else { "Sin ingresos" }, &s.text)?;
            sheet.write_number_with_format(row, 1, 0, &s.count)?;
            sheet.write_number_with_format(row, 2, 0, &s.money)?;
            sheet.write_number_with_format(row, 3, 0, &s.percent)?;
            row += 1;
        }
        let end = row + list.len() as u32;
        for c in list {
            let n = row + 1;
            // Not SUMIFS: it would read a name like "*" or ">5" as a condition. And multiplied, not
            // separated by a comma, which fails when the table has a single row.
            let same = format!(r#"(Movimientos[Tipo]="{kind}")*(Movimientos[Categoría]=A{n})"#);
            sheet.write_string_with_format(row, 0, &c.name, &s.text)?;
            w.put(sheet, row, 1, &format!("SUMPRODUCT({same})"), c.count as f64, &s.count)?;
            w.put(sheet, row, 2, &format!("SUMPRODUCT({same}*Movimientos[Valor])"), c.total as f64, &s.money)?;
            w.put(sheet, row, 3, &format!("IFERROR(C{n}/C{},0)", end + 1), c.total as f64 / total.max(1) as f64, &s.percent)?;
            if book.limits && kind == "Gasto" {
                match c.limit {
                    Some(limit) => {
                        sheet.write_number_with_format(row, 4, limit as f64, &s.money)?;
                        w.put(sheet, row, 5, &format!("E{n}-C{n}"), (limit - c.total) as f64, &s.money)?;
                    }
                    None => {
                        sheet.write_string_with_format(row, 4, "Sin límite", &s.money.clone().set_align(FormatAlign::Right).set_font_color(SOFT))?;
                        sheet.write_blank(row, 5, &s.money)?;
                    }
                }
            }
            row += 1;
        }
        let count: u32 = list.iter().map(|c| c.count).sum();
        sheet.write_string_with_format(row, 0, "Total", &s.total_text)?;
        w.put(sheet, row, 1, &format!("SUM(B{first}:B{row})"), count as f64, &s.total_count)?;
        w.put(sheet, row, 2, &format!("SUM(C{first}:C{row})"), total as f64, &s.total_money)?;
        sheet.write_blank(row, 3, &s.total_text)?;
    }
    Ok(())
}

fn months(sheet: &mut Worksheet, book: &Book, s: &Styles, w: &Writer) -> Done {
    sheet.set_name("Por mes")?.set_tab_color(IN);
    let mut row = heading(sheet, s, "Por mes", "Solo suma los movimientos que están en este archivo.", &["Mes", "Ingresos", "Gastos", "Balance"], &[16.0, 20.0, 20.0, 20.0])?;
    for m in &book.months {
        let n = row + 1;
        match ExcelDateTime::parse_from_str(&m.day) {
            Ok(date) => sheet.write_datetime_with_format(row, 0, &date, &s.month)?,
            Err(_) => sheet.write_string_with_format(row, 0, &m.day, &s.text)?,
        };
        for (col, kind, result) in [(1, "Ingreso", m.income), (2, "Gasto", m.spending)] {
            let formula = format!(r#"SUMIFS(Movimientos[Valor],Movimientos[Tipo],"{kind}",Movimientos[Fecha],">="&A{n},Movimientos[Fecha],"<"&EDATE(A{n},1))"#);
            w.put(sheet, row, col, &formula, result as f64, &s.money)?;
        }
        w.put(sheet, row, 3, &format!("B{n}-C{n}"), (m.income - m.spending) as f64, &s.money)?;
        row += 1;
    }
    sheet.write_string_with_format(row, 0, "Total", &s.total_text)?;
    for (col, letter, result) in [(1, 'B', book.income), (2, 'C', book.spending), (3, 'D', book.income - book.spending)] {
        w.put(sheet, row, col, &format!("SUM({letter}5:{letter}{row})"), result as f64, &s.total_money)?;
    }
    Ok(())
}

fn accounts(sheet: &mut Worksheet, book: &Book, s: &Styles, w: &Writer) -> Done {
    sheet.set_name("Cuentas")?.set_tab_color(Color::RGB(0xB9E3D2));
    let note = "La segunda columna es lo que tenía la cuenta sin contar los movimientos de este archivo: su saldo inicial y lo que dejaron fuera el periodo o los filtros. Es un número fijo. Al sumarle los movimientos de este archivo da el saldo de hoy, el mismo de la app. Lo que tiene fecha futura no cuenta.";
    let heads = ["Cuenta", "Antes de este archivo", "Ingresos", "Gastos", "Traslados que entran", "Traslados que salen", "Ajustes", "Saldo"];
    let mut row = heading(sheet, s, "Cuentas", note, &heads, &[28.0, 22.0, 18.0, 18.0, 21.0, 20.0, 16.0, 20.0])?;
    sheet.write_string_with_format(2, 0, "Saldo hasta el", &s.head.clone().set_background_color(Color::White).set_font_color(INK))?;
    if let Ok(date) = ExcelDateTime::parse_from_str(&book.today) {
        sheet.write_datetime_with_format(2, 1, &date, &s.date.clone().set_bold())?;
    }
    let first = row + 1;
    for a in &book.accounts {
        let n = row + 1;
        sheet.write_string_with_format(row, 0, &a.name, &s.text)?;
        sheet.write_number_with_format(row, 1, a.before as f64, &s.money)?;
        for (col, kind, column, result) in [
            (2, "Ingreso", "Cuenta", a.income),
            (3, "Gasto", "Cuenta", a.spending),
            (4, "Traslado", "Cuenta de destino", a.received),
            (5, "Traslado", "Cuenta", a.sent),
            (6, "Ajuste", "Cuenta", a.adjusted),
        ] {
            let formula = format!(r#"SUMPRODUCT((Movimientos[Tipo]="{kind}")*(Movimientos[{column}]=A{n})*(Movimientos[Fecha]<=$B$3)*Movimientos[Valor])"#);
            w.put(sheet, row, col, &formula, result as f64, &s.money)?;
        }
        w.put(sheet, row, 7, &format!("B{n}+C{n}-D{n}+E{n}-F{n}+G{n}"), a.balance as f64, &s.money)?;
        row += 1;
    }
    if book.accounts.is_empty() {
        sheet.write_string_with_format(row, 0, "Sin cuentas", &s.text)?;
        return Ok(());
    }
    sheet.write_string_with_format(row, 0, "Total", &s.total_text)?;
    let sums: [fn(&Account) -> i64; 7] = [|a| a.before, |a| a.income, |a| a.spending, |a| a.received, |a| a.sent, |a| a.adjusted, |a| a.balance];
    for (i, get) in sums.iter().enumerate() {
        let letter = (b'B' + i as u8) as char;
        w.put(sheet, row, i as u16 + 1, &format!("SUM({letter}{first}:{letter}{row})"), book.accounts.iter().map(get).sum::<i64>() as f64, &s.total_money)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// With TEST_BOOK (a JSON of `workbook`) and TEST_OUT, also writes a file to open in Excel.
    #[test]
    fn writes_a_book_whose_charts_remember_their_values() {
        let empty = r#"{"title":"Dinero","notes":[],"today":"2026-12-26","rows":[],"income":0,"spending":0,"average":0,"limits":false,
            "spending_by":[],"income_by":[],"months":[{"day":"2026-12-01","income":0,"spending":0}],"accounts":[]}"#;
        assert!(!file(&serde_json::from_str(empty).unwrap()).unwrap().is_empty());

        let book = r#"{"title":"Dinero","notes":["=1+1"],"today":"2026-12-26","income":0,"spending":4321,"average":4321,"limits":true,
            "rows":[{"day":"2026-12-01","kind":"Gasto","detail":"=1+1","category":">5","account":"@x","target":"","amount":4321},
                    {"day":"0202-12-01","kind":"Ajuste","detail":"","category":"","account":"@x","target":"","amount":-1}],
            "spending_by":[{"name":">5","count":1,"total":4321,"limit":4000}],"income_by":[],"months":[{"day":"2026-12-01","income":0,"spending":4321}],
            "accounts":[{"name":"@x","before":0,"income":0,"spending":4321,"received":0,"sent":0,"adjusted":-1,"balance":-4322}]}"#;
        let mut zip = ZipArchive::new(Cursor::new(file(&serde_json::from_str(book).unwrap()).unwrap())).unwrap();
        let mut read = |name: &str| {
            let mut text = String::new();
            zip.by_name(name).unwrap().read_to_string(&mut text).unwrap();
            text
        };
        assert!(read("xl/charts/chart1.xml").contains("<c:v>4321</c:v>"));
        assert!(read("xl/charts/chart2.xml").contains("<c:v>4321</c:v>"));
        assert!(!read("xl/worksheets/sheet2.xml").contains("<f>"), "what someone typed is never a formula");
        assert!(read("xl/worksheets/sheet1.xml").contains("</f><v>4321</v>"));

        if let (Ok(from), Ok(to)) = (std::env::var("TEST_BOOK"), std::env::var("TEST_OUT")) {
            let book: Book = serde_json::from_str(&std::fs::read_to_string(from).unwrap()).unwrap();
            std::fs::write(to, file(&book).unwrap()).unwrap();
        }
    }
}
