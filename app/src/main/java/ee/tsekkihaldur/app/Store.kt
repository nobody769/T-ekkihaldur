package ee.tsekkihaldur.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class Item(var name: String, var price: Double)

data class Receipt(
    val id: String,
    val buyer: String,
    val store: String,
    val date: String,      // YYYY-MM-DD
    val total: Double,
    val items: List<Item>,
    val photo: String?,    // file name inside the photos folder
    val createdAt: Long,
)

/** Everything is kept on the phone: names in SharedPreferences, receipts in one JSON file, photos as JPEGs. */
object Store {
    private lateinit var file: File
    private lateinit var prefs: SharedPreferences
    lateinit var photoDir: File
        private set

    val receipts = mutableListOf<Receipt>()

    fun init(ctx: Context) {
        if (::file.isInitialized) return
        file = File(ctx.filesDir, "receipts.json")
        photoDir = File(ctx.filesDir, "photos").apply { mkdirs() }
        prefs = ctx.getSharedPreferences("tsekkihaldur", Context.MODE_PRIVATE)
        load()
    }

    var people: List<String>
        get() = prefs.getString("people", "")!!.split("\n").map { it.trim() }.filter { it.isNotEmpty() }
        set(value) { prefs.edit().putString("people", value.joinToString("\n")).apply() }

    private fun load() {
        receipts.clear()
        if (!file.exists()) return
        try {
            val arr = JSONArray(file.readText())
            for (i in 0 until arr.length()) receipts.add(fromJson(arr.getJSONObject(i)))
            receipts.sortByDescending { it.createdAt }
        } catch (e: Exception) {
            // Keep a copy of a damaged file instead of silently losing it.
            file.copyTo(File(file.parentFile, "receipts.broken-${System.currentTimeMillis()}.json"), overwrite = true)
        }
    }

    private fun save() {
        val arr = JSONArray()
        receipts.forEach { arr.put(toJson(it)) }
        val tmp = File(file.parentFile, "receipts.json.tmp")
        tmp.writeText(arr.toString())
        if (!tmp.renameTo(file)) { file.writeText(arr.toString()); tmp.delete() }
    }

    fun add(r: Receipt) { receipts.add(0, r); save() }

    fun delete(id: String) {
        val r = receipts.firstOrNull { it.id == id } ?: return
        receipts.remove(r)
        r.photo?.let { File(photoDir, it).delete() }
        save()
    }

    private fun toJson(r: Receipt) = JSONObject().apply {
        put("id", r.id); put("buyer", r.buyer); put("store", r.store); put("date", r.date)
        put("total", r.total); put("photo", r.photo ?: JSONObject.NULL); put("createdAt", r.createdAt)
        put("items", JSONArray().apply { r.items.forEach { put(JSONObject().put("name", it.name).put("price", it.price)) } })
    }

    private fun fromJson(o: JSONObject): Receipt {
        val items = mutableListOf<Item>()
        val arr = o.optJSONArray("items") ?: JSONArray()
        for (i in 0 until arr.length()) {
            val it = arr.getJSONObject(i)
            items.add(Item(it.optString("name"), it.optDouble("price", 0.0)))
        }
        return Receipt(
            id = o.getString("id"),
            buyer = o.optString("buyer"),
            store = o.optString("store"),
            date = o.optString("date"),
            total = o.optDouble("total", 0.0),
            items = items,
            photo = if (o.isNull("photo")) null else o.optString("photo"),
            createdAt = o.optLong("createdAt"),
        )
    }
}
