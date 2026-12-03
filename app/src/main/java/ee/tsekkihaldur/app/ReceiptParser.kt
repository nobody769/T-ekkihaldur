package ee.tsekkihaldur.app

import kotlin.math.abs
import kotlin.math.max

/** One line of text found by the on-device text recognizer, with its position on the photo. */
data class OcrLine(val text: String, val left: Int, val top: Int, val right: Int, val bottom: Int)

data class Parsed(val store: String, val date: String?, val total: Double?, val items: List<Item>)

/**
 * Turns recognized text into shop / date / items / total.
 *
 * The recognizer returns loose text pieces; on a receipt the item name sits on the left and its
 * price on the right of the same printed row. So pieces are first glued back into rows by their
 * height on the photo, then each row is read: "name ... 1,99 A" becomes an item, the KOKKU/SUMMA
 * row becomes the total, and VAT, payment and loyalty rows are skipped.
 */
object ReceiptParser {

    private val priceRe = Regex("""(?<![\d.,])(-?\s?\d{1,5}[.,]\d{2})(-?)(?:\s*(?:€|EUR|eur))?(?:\s+[A-Za-z]{1,2})?\s*$""")
    private val totalRe = Regex("""\b(KOKKU|SUMMA|TASUDA|TASUMISELE|MAKSTA|MAKSMISELE|TOTAL)\b""")
    private val vatRe = Regex("""\bKM\b|\bKM-?TA\b|\bKMKR\b""")
    private val qtyRe = Regex("""^\d+([.,]\d+)?\s*(TK|KG|G|L|X|\*)(\b|\s|$)""", RegexOption.IGNORE_CASE)
    private val codeRe = Regex("""^\d{4,}\s+""")
    private val dateRe = Regex("""(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)""")
    private val isoRe = Regex("""(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)""")

    private val skipWords = listOf(
        "VAHESUMMA", "KÄIBEMAKS", "KAIBEMAKS", "MAKSTUD", "MAKSEKAART", "KAARDIMAKSE", "KAART",
        "SULARAHA", "TAGASI", "VAHETUSRAHA", "BOONUS", "PUNKT", "SÄÄST", "SAAST", "KASSA",
        "TERMINAL", "VISA", "MASTERCARD", "MAESTRO", "NETO", "BRUTO", "TEHING", "AUTORIS",
    )
    private val discountWords = listOf("ALLAHINDLUS", "SOODUSTUS", "SOODUS", "ALLAH.")

    private val chains = listOf(
        "RIMI", "SELVER", "PRISMA", "MAXIMA", "LIDL", "COOP", "KONSUM", "GROSSI", "ALEPA",
        "R-KIOSK", "CIRCLE K", "NESTE", "OLEREX", "ALEXELA", "APOTHEKA", "BENU", "SÜDAMEAPTEEK",
        "STOCKMANN", "KAUBAMAJA", "DEPO", "BAUHOF", "K-RAUTA", "ESPAK", "JYSK", "PEPCO", "ACTION",
        "TOKMANNI", "MCDONALD", "HESBURGER", "BOLT", "WOLT",
    )

    fun rows(lines: List<OcrLine>): List<String> {
        val sorted = lines.filter { it.text.isNotBlank() }.sortedBy { (it.top + it.bottom) / 2 }
        val rows = mutableListOf<MutableList<OcrLine>>()
        for (l in sorted) {
            val cy = (l.top + l.bottom) / 2.0
            val h = max(1, l.bottom - l.top)
            val last = rows.lastOrNull()
            if (last != null && abs(cy - last.map { (it.top + it.bottom) / 2.0 }.average()) < 0.55 * h) last.add(l)
            else rows.add(mutableListOf(l))
        }
        return rows.map { r -> r.sortedBy { it.left }.joinToString(" ") { it.text.trim() } }
    }

    private fun priceOf(m: MatchResult): Double? {
        val v = m.groupValues[1].replace(" ", "").replace(',', '.').toDoubleOrNull() ?: return null
        return if (m.groupValues[2] == "-") -abs(v) else v
    }

    private fun cleanName(s: String): String =
        s.replace(codeRe, "").replace(Regex("""\s+"""), " ").trim().trimEnd(':', '.', '*', '-').trim().take(60)

    fun parse(lines: List<OcrLine>): Parsed {
        val rows = rows(lines)
        val items = mutableListOf<Item>()
        var total: Double? = null
        var expectTotal = false
        var pending: String? = null

        for (row in rows) {
            val up = row.uppercase()
            val m = priceRe.find(row)
            val price = m?.let { priceOf(it) }

            // Total row (or a total word whose amount is printed on the next row).
            if (totalRe.containsMatchIn(up) && !up.contains("VAHESUMMA")) {
                if (price != null) { total = abs(price); break }
                expectTotal = true; continue
            }
            if (expectTotal && m != null && price != null && m.range.first <= 2) { total = abs(price); break }
            expectTotal = false

            if (vatRe.containsMatchIn(up) || skipWords.any { up.contains(it) }) { pending = null; continue }

            if (m == null || price == null) {
                // A name with no price: its price may be on the next row ("2 tk x 1,49   2,98").
                pending = if (row.count { it.isLetter() } >= 2) row else null
                continue
            }
            if (abs(price) >= 10000) continue

            var name = row.substring(0, m.range.first).trim()
            if ((name.isEmpty() || qtyRe.containsMatchIn(name)) && pending != null) name = pending
            else if (name.count { it.isLetter() } < 2) continue

            var value = price
            if (discountWords.any { up.contains(it) }) value = -abs(value)
            items.add(Item(cleanName(name), value))
            pending = null
        }

        return Parsed(store = findStore(rows), date = findDate(rows), total = total, items = items)
    }

    private fun findStore(rows: List<String>): String {
        for (row in rows.take(8)) {
            val up = row.uppercase()
            chains.firstOrNull { up.contains(it) }?.let { c ->
                return c.lowercase().split(" ").joinToString(" ") { w -> w.replaceFirstChar { it.uppercase() } }
            }
        }
        return rows.take(3).firstOrNull { r -> r.count { it.isLetter() } >= 3 }?.trim()?.take(40) ?: ""
    }

    private val timeRe = Regex("""(?<!\d)([01]?\d|2[0-3])[:.][0-5]\d(?!\d)""")
    private val validRe = Regex("""\b(KEHTIB|KEHTIV|KUNI|PARIM ENNE|AEGUB|VALID)\b""")

    /**
     * A receipt can hold several date-like strings (bonus validity, card expiry, codes that happen
     * to look like 2.12.26). Every candidate is scored, and the real purchase date is the one that
     * has a 4-digit year, sits next to a clock time, isn't in the future and isn't marked "valid until".
     */
    private fun findDate(rows: List<String>): String? {
        val cal = java.util.Calendar.getInstance()
        val today = "%04d-%02d-%02d".format(cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1, cal.get(java.util.Calendar.DAY_OF_MONTH))
        val yearAgo = "%04d".format(cal.get(java.util.Calendar.YEAR) - 1) + today.substring(4)

        data class Cand(val iso: String, val score: Int)
        val cands = mutableListOf<Cand>()
        for (row in rows) {
            val up = row.uppercase()
            val hasTime = timeRe.findAll(row).any { t -> dateRe.findAll(row).none { it.range.contains(t.range.first) } }
            fun score(iso: String, fourDigit: Boolean): Int {
                var s = 0
                if (fourDigit) s += 2
                if (hasTime) s += 3
                s += if (iso <= today) 3 else -10
                if (iso >= yearAgo) s += 1
                if (validRe.containsMatchIn(up)) s -= 6
                return s
            }
            isoRe.findAll(row).forEach {
                val iso = "${it.groupValues[1]}-${it.groupValues[2]}-${it.groupValues[3]}"
                cands.add(Cand(iso, score(iso, true)))
            }
            dateRe.findAll(row).forEach {
                val d = it.groupValues[1].toInt()
                val mo = it.groupValues[2].toInt()
                var y = it.groupValues[3].toInt()
                val four = it.groupValues[3].length == 4
                if (y < 100) y += 2000
                if (d in 1..31 && mo in 1..12 && y in 2000..2099) {
                    val iso = "%04d-%02d-%02d".format(y, mo, d)
                    cands.add(Cand(iso, score(iso, four)))
                }
            }
        }
        return cands.maxByOrNull { it.score }?.iso
    }
}
