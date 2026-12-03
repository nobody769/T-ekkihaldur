package ee.tsekkihaldur.app

import android.content.ActivityNotFoundException
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private class Draft(
        var store: String,
        var date: String,
        var total: String,
        val items: MutableList<Item>,
        var photo: File?,
        var note: String,
    )

    private lateinit var scroll: ScrollView
    private lateinit var box: LinearLayout
    private var screen = "who"
    private var me: String? = null
    private var draft: Draft? = null
    private var pendingShot: File? = null

    private val et = Locale("et", "EE")
    private val personColors = intArrayOf(0xFF1F5BFF.toInt(), 0xFFE2700B.toInt(), 0xFF0F9D58.toInt(), 0xFF9B27B0.toInt())
    private val red = 0xFFD7261E.toInt()
    private val dark get() = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    private val ink get() = if (dark) 0xFFF1F1EE.toInt() else 0xFF111111.toInt()
    private val paper get() = if (dark) 0xFF1A1A1A.toInt() else Color.WHITE
    private val mute get() = if (dark) 0xFFA3A3A0.toInt() else 0xFF6B6B6B.toInt()
    private val line get() = if (dark) 0xFF3A3A3A.toInt() else 0xFFD9D7D2.toInt()

    private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    private val takePicture = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val f = pendingShot
        if (ok && f != null && f.exists() && f.length() > 0) onPhoto(f) else showSnap()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)
        me = savedInstanceState?.getString("me")
        pendingShot = savedInstanceState?.getString("shot")?.let { File(it) }

        scroll = ScrollView(this).apply { isFillViewport = true; setBackgroundColor(paper) }
        box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(40))
        }
        scroll.addView(box)
        setContentView(scroll)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when (screen) {
                    "who" -> finish()
                    "detail" -> showList()
                    "setup" -> if (Store.people.size >= 2) showWho() else finish()
                    else -> showWho()
                }
            }
        })
        if (me != null && savedInstanceState?.getString("screen") == "snap") showSnap() else showWho()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("me", me)
        outState.putString("screen", screen)
        pendingShot?.let { outState.putString("shot", it.absolutePath) }
    }

    // ---------- small UI helpers ----------

    private fun dp(v: Int) = (v * resources.displayMetrics.density).roundToInt()
    private fun money(v: Double) = String.format(et, "%.2f", v)
    private fun num(s: String) = s.replace(" ", "").replace(',', '.').toDoubleOrNull() ?: 0.0
    private fun today(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    /** Dates are stored as YYYY-MM-DD (sorts and groups by month easily) but always shown as DD.MM.YYYY. */
    private fun showDate(iso: String): String {
        val m = Regex("""(\d{4})-(\d{2})-(\d{2})""").matchEntire(iso.trim()) ?: return iso
        return "${m.groupValues[3]}.${m.groupValues[2]}.${m.groupValues[1]}"
    }
    private fun colorOf(name: String?) = personColors[max(0, Store.people.indexOf(name)) % personColors.size]
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_LONG).show()

    private fun clear(name: String) {
        screen = name
        box.removeAllViews()
        scroll.post { scroll.scrollTo(0, 0) }
    }

    private fun lp(top: Int = 12) = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
    ).apply { topMargin = dp(top) }

    private fun add(v: View, top: Int = 12): View { box.addView(v, lp(top)); return v }

    private fun text(s: String, size: Float = 16f, color: Int = ink, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color)
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun title(s: String) = text(s, 30f, ink, true)

    private fun button(label: String, bg: Int = ink, fg: Int = paper, height: Int = 56, size: Float = 17f, outline: Boolean = false, onClick: () -> Unit) =
        Button(this).apply {
            text = label; isAllCaps = false; textSize = size; setTextColor(if (outline) ink else fg)
            setTypeface(typeface, Typeface.BOLD)
            minHeight = dp(height); minimumHeight = dp(height)
            background = GradientDrawable().apply {
                cornerRadius = dp(14).toFloat()
                if (outline) { setColor(Color.TRANSPARENT); setStroke(dp(2), line) } else setColor(bg)
            }
            stateListAnimator = null
            setOnClickListener { onClick() }
        }

    private fun input(value: String, hint: String, type: Int = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES) =
        EditText(this).apply {
            setText(value); this.hint = hint; inputType = type; textSize = 17f
            setTextColor(ink); setHintTextColor(mute); setSingleLine()
        }

    private fun onChange(e: EditText, f: (String) -> Unit) = e.addTextChangedListener(object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun afterTextChanged(s: Editable?) = f(s?.toString() ?: "")
    })

    private fun row(vararg views: View, weights: FloatArray? = null) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        views.forEachIndexed { i, v ->
            val w = weights?.getOrNull(i) ?: 1f
            addView(v, LinearLayout.LayoutParams(if (w == 0f) LinearLayout.LayoutParams.WRAP_CONTENT else 0, LinearLayout.LayoutParams.WRAP_CONTENT, w).apply {
                if (i > 0) marginStart = dp(10)
            })
        }
    }

    private fun personTag(name: String?, suffix: String = "") = text("●  ${name ?: ""}$suffix", 18f, ink, true).apply {
        val s = android.text.SpannableString(text)
        s.setSpan(android.text.style.ForegroundColorSpan(colorOf(name)), 0, 1, 0)
        text = s
    }

    private fun divider() = View(this).apply { setBackgroundColor(line) }.also { box.addView(it, lp(18).apply { height = dp(2) }) }

    private fun monthTotals(): Map<String, Double> {
        val m = today().take(7)
        val t = Store.people.associateWith { 0.0 }.toMutableMap()
        Store.receipts.filter { it.date.take(7) == m && it.buyer in t }.forEach { t[it.buyer] = t[it.buyer]!! + it.total }
        return t
    }

    private fun totalsBlock(label: String) {
        add(text(label, 15f, mute), 4)
        monthTotals().forEach { (p, v) ->
            add(row(personTag(p), text("${money(v)} €", 18f, ink, true).apply { gravity = Gravity.END }), 6)
        }
    }

    // ---------- screens ----------

    private fun showSetup() {
        clear("setup")
        add(title("Kes kasutavad?"), 0)
        add(text("Kirjuta kõigi nimed. Seda saab hiljem muuta.", 16f, mute), 6)
        val names = Store.people.ifEmpty { listOf("", "") }.toMutableList()
        val fields = mutableListOf<EditText>()
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        fun addField(v: String) {
            val e = input(v, "Nimi ${fields.size + 1}", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
            fields.add(e); list.addView(e, lp(8))
        }
        names.forEach { addField(it) }
        add(list, 12)
        add(button("Lisa inimene", outline = true) { if (fields.size < 4) addField("") else toast("Kuni 4 inimest") }, 16)
        add(button("Salvesta") {
            val clean = fields.map { it.text.toString().trim() }.filter { it.isNotEmpty() }.distinct()
            if (clean.size < 2) toast("Lisa vähemalt kaks nime") else { Store.people = clean; showWho() }
        }, 10)
    }

    private fun showWho() {
        val people = Store.people
        if (people.size < 2) { showSetup(); return }
        me = null
        clear("who")
        add(title("Kes sa oled?"), 0)
        add(text("Vajuta oma nimele ja pildista tšekk.", 16f, mute), 6)
        people.forEachIndexed { i, p ->
            add(button(p, bg = personColors[i % personColors.size], fg = Color.WHITE, height = 92, size = 26f) {
                me = p; showSnap()
            }, if (i == 0) 20 else 12)
        }
        divider()
        totalsBlock("Selle kuu ostud")
        add(row(
            button("Kõik tšekid (${Store.receipts.size})", outline = true) { showList() },
            button("Inimesed", outline = true) { showSetup() },
        ), 20)
    }

    private fun showSnap() {
        clear("snap")
        add(row(personTag(me), button("Pole sina?", outline = true, height = 44, size = 15f) { showWho() }, weights = floatArrayOf(1f, 0f)), 0)
        add(button("Pildista tšekk", height = 200, size = 26f) { launchCamera() }, 24)
        add(text("Tšekk tasaselt, hea valgus, kogu tšekk kaadris.", 15f, mute).apply { gravity = Gravity.CENTER }, 10)
        add(button("Sisesta käsitsi", outline = true) {
            draft = Draft("", today(), "", mutableListOf(), null, ""); showReview()
        }, 24)
    }

    private fun launchCamera() {
        val dir = File(cacheDir, "camera").apply { mkdirs() }
        dir.listFiles()?.filter { it.name.startsWith("shot_") }?.forEach { it.delete() }
        val f = File(dir, "shot_${System.currentTimeMillis()}.jpg")
        pendingShot = f
        val uri = FileProvider.getUriForFile(this, "$packageName.files", f)
        try { takePicture.launch(uri) } catch (e: ActivityNotFoundException) { toast("Kaamerarakendust ei leitud") }
    }

    private fun showReading(photo: Bitmap?) {
        clear("reading")
        add(personTag(me), 0)
        if (photo != null) add(ImageView(this).apply {
            setImageBitmap(photo); scaleType = ImageView.ScaleType.FIT_CENTER; adjustViewBounds = true; maxHeight = dp(260)
        }, 16)
        add(row(ProgressBar(this), text("Loen tšekki…", 18f, ink, true), weights = floatArrayOf(0f, 1f)), 20)
    }

    private fun onPhoto(shot: File) {
        showReading(null)
        Thread {
            try {
                val bmp = loadRotated(shot, 3000)
                val keep = File(File(cacheDir, "camera"), "keep_${System.currentTimeMillis()}.jpg")
                FileOutputStream(keep).use { scaled(bmp, 1600).compress(Bitmap.CompressFormat.JPEG, 80, it) }
                shot.delete()
                runOnUiThread {
                    showReading(BitmapFactory.decodeFile(keep.path))
                    recognizer.process(InputImage.fromBitmap(bmp, 0))
                        .addOnSuccessListener { result ->
                            val lines = result.textBlocks.flatMap { b ->
                                b.lines.mapNotNull { l -> l.boundingBox?.let { r -> OcrLine(l.text, r.left, r.top, r.right, r.bottom) } }
                            }
                            val p = ReceiptParser.parse(lines)
                            val itemSum = p.items.sumOf { it.price }
                            val total = p.total ?: itemSum
                            val note = when {
                                lines.isEmpty() -> "Teksti ei leitud. Pildista uuesti või sisesta käsitsi."
                                p.items.isEmpty() -> "Ridu ei õnnestunud lugeda. Kontrolli summat ja lisa read käsitsi."
                                p.total == null -> "Kogusummat ei leitud, kasutasin ridade summat."
                                else -> ""
                            }
                            draft = Draft(p.store, p.date ?: today(), if (total != 0.0) money(total) else "",
                                p.items.map { Item(it.name, it.price) }.toMutableList(), keep, note)
                            showReview()
                        }
                        .addOnFailureListener {
                            draft = Draft("", today(), "", mutableListOf(), keep, "Teksti lugemine ebaõnnestus. Sisesta andmed käsitsi.")
                            showReview()
                        }
                }
            } catch (t: Throwable) {
                runOnUiThread { toast("Pilti ei saanud avada"); showSnap() }
            }
        }.start()
    }

    private fun loadRotated(f: File, maxSide: Int): Bitmap {
        val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(f.path, o)
        var sample = 1
        while (max(o.outWidth, o.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val bmp = BitmapFactory.decodeFile(f.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalStateException("decode failed")
        val deg = when (ExifInterface(f.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        if (deg == 0f) return bmp
        return Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, Matrix().apply { postRotate(deg) }, true)
    }

    private fun scaled(b: Bitmap, maxSide: Int): Bitmap {
        val k = maxSide.toFloat() / max(b.width, b.height)
        if (k >= 1f) return b
        return Bitmap.createScaledBitmap(b, (b.width * k).roundToInt(), (b.height * k).roundToInt(), true)
    }

    private fun showReview() {
        val d = draft ?: run { showWho(); return }
        clear("review")
        add(row(personTag(me, " maksis"), button("Uuesti", outline = true, height = 44, size = 15f) { showSnap() }, weights = floatArrayOf(1f, 0f)), 0)
        d.photo?.let { p ->
            add(ImageView(this).apply {
                setImageBitmap(BitmapFactory.decodeFile(p.path)); scaleType = ImageView.ScaleType.FIT_CENTER
                adjustViewBounds = true; maxHeight = dp(240)
            }, 14)
        }
        if (d.note.isNotEmpty()) add(text(d.note, 15f, red), 10)

        add(text("Pood", 13f, mute), 16)
        add(input(d.store, "nt Rimi").also { e -> onChange(e) { d.store = it } }, 0)
        add(text("Kuupäev", 13f, mute), 12)
        add(button(showDate(d.date), outline = true, height = 48, size = 18f) {}.also { b ->
            b.gravity = Gravity.START or Gravity.CENTER_VERTICAL
            b.setPadding(dp(14), 0, dp(14), 0)
            b.setOnClickListener {
                val p = d.date.split("-").mapNotNull { it.toIntOrNull() }
                val c = java.util.Calendar.getInstance()
                val y = p.getOrNull(0) ?: c.get(java.util.Calendar.YEAR)
                val mo = (p.getOrNull(1) ?: (c.get(java.util.Calendar.MONTH) + 1)) - 1
                val day = p.getOrNull(2) ?: c.get(java.util.Calendar.DAY_OF_MONTH)
                android.app.DatePickerDialog(this, { _, yy, mm, dd ->
                    d.date = String.format(Locale.US, "%04d-%02d-%02d", yy, mm + 1, dd)
                    b.text = showDate(d.date)
                }, y, mo, day).show()
            }
        }, 4)

        add(text("Read", 22f, ink, true), 22)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        add(list, 4)
        val mismatch = text("", 14f, red)

        fun check() {
            val sum = d.items.sumOf { it.price }
            val diff = abs(sum - num(d.total))
            mismatch.visibility = if (d.items.isNotEmpty() && diff > 0.009) View.VISIBLE else View.GONE
            mismatch.text = "Read kokku ${money(sum)} €, kogusummast erinevus ${money(diff)} €. Võrdle pildiga."
        }

        fun draw() {
            list.removeAllViews()
            if (d.items.isEmpty()) list.addView(text("Ridu pole. Piisab ka ainult kogusummast.", 15f, mute), lp(4))
            d.items.forEachIndexed { i, item ->
                val name = input(item.name, "Toode").also { e -> onChange(e) { s -> d.items[i].name = s } }
                val price = input(if (item.price != 0.0) money(item.price) else "", "0,00",
                    InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED).apply {
                    gravity = Gravity.END
                    onChange(this) { s -> d.items[i].price = num(s); check() }
                }
                val del = button("×", outline = true, height = 44, size = 20f) { d.items.removeAt(i); draw() }
                list.addView(row(name, price, del, weights = floatArrayOf(1f, 0f, 0f)).apply {
                    (price.layoutParams as LinearLayout.LayoutParams).width = dp(104)
                    (del.layoutParams as LinearLayout.LayoutParams).width = dp(48)
                }, lp(2))
            }
            check()
        }
        draw()
        add(button("Lisa rida", outline = true, height = 48) { d.items.add(Item("", 0.0)); draw() }, 10)
        divider()

        val totalField = input(d.total, "0,00", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            textSize = 22f; gravity = Gravity.END; setTypeface(typeface, Typeface.BOLD)
            onChange(this) { s -> d.total = s; check() }
        }
        add(row(text("KOKKU", 22f, ink, true), totalField, text("€", 22f, ink, true), weights = floatArrayOf(1f, 1f, 0f)), 8)
        add(mismatch, 4)
        check()

        add(row(
            button("Loobu", outline = true) { draft = null; showWho() },
            button("Salvesta") { save(d) },
        ), 24)
    }

    private fun save(d: Draft) {
        val total = num(d.total)
        val items = d.items.filter { it.name.isNotBlank() || it.price != 0.0 }.map { Item(it.name.trim(), it.price) }
        if (total == 0.0 && items.isEmpty()) { toast("Sisesta vähemalt kogusumma"); return }
        val id = UUID.randomUUID().toString()
        var photoName: String? = null
        d.photo?.let { p ->
            val dest = File(Store.photoDir, "$id.jpg")
            if (p.renameTo(dest) || runCatching { p.copyTo(dest, true); p.delete() }.isSuccess) photoName = dest.name
        }
        val date = if (Regex("""\d{4}-\d{2}-\d{2}""").matches(d.date.trim())) d.date.trim() else today()
        val buyer = me ?: Store.people.first()
        Store.add(Receipt(id, buyer, d.store.trim(), date, total, items, photoName, System.currentTimeMillis()))
        toast("Salvestatud ✓ ${money(total)} € – $buyer")
        draft = null
        showWho()
    }

    private fun showList() {
        clear("list")
        add(row(title("Tšekid"), button("Tagasi", outline = true, height = 44, size = 15f) { showWho() }, weights = floatArrayOf(1f, 0f)), 0)
        totalsBlock("Selle kuu ostud")
        divider()
        if (Store.receipts.isEmpty()) add(text("Tšekke veel pole. Vajuta oma nimele ja pildista üks.", 16f, mute), 12)
        Store.receipts.forEach { r ->
            val item = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(0, dp(10), 0, dp(10))
                isClickable = true; isFocusable = true
                setOnClickListener { showDetail(r) }
                addView(row(personTag(r.buyer, "  ${r.store.ifEmpty { "Tšekk" }}"),
                    text("${money(r.total)} €", 18f, ink, true).apply { gravity = Gravity.END }, weights = floatArrayOf(1f, 0f)))
                addView(text("${showDate(r.date)} · ${r.buyer} · ${r.items.size} rida", 14f, mute))
            }
            add(item, 0)
            box.addView(View(this).apply { setBackgroundColor(line) }, lp(0).apply { height = dp(1) })
        }
    }

    private fun showDetail(r: Receipt) {
        clear("detail")
        add(row(personTag(r.buyer, " maksis"), button("Tagasi", outline = true, height = 44, size = 15f) { showList() }, weights = floatArrayOf(1f, 0f)), 0)
        add(title(r.store.ifEmpty { "Tšekk" }), 14)
        add(text(showDate(r.date), 15f, mute), 2)
        r.photo?.let { File(Store.photoDir, it) }?.takeIf { it.exists() }?.let { f ->
            add(ImageView(this).apply {
                setImageBitmap(BitmapFactory.decodeFile(f.path)); scaleType = ImageView.ScaleType.FIT_CENTER
                adjustViewBounds = true; maxHeight = dp(420)
            }, 14)
        }
        r.items.forEach { add(row(text(it.name, 16f), text(money(it.price), 16f).apply { gravity = Gravity.END }, weights = floatArrayOf(1f, 0f)), 6) }
        divider()
        add(row(text("KOKKU", 22f, ink, true), text("${money(r.total)} €", 22f, ink, true).apply { gravity = Gravity.END }, weights = floatArrayOf(1f, 0f)), 8)
        add(button("Kustuta tšekk", bg = red, fg = Color.WHITE) {
            AlertDialog.Builder(this)
                .setTitle("Kustutada see tšekk?")
                .setNegativeButton("Jäta alles", null)
                .setPositiveButton("Kustuta") { _, _ -> Store.delete(r.id); toast("Kustutatud"); showList() }
                .show()
        }, 28)
    }
}
