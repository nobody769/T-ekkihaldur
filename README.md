# Tšekkihaldur

An Android app for a shared phone by the cabinet: tap who you are, photograph the receipt, check what was read, save. It works fully offline with no account. Nothing leaves the phone.

## Download the APK

Every push to `main` builds a new APK automatically (GitHub Actions → *Build APK*).
Get the newest one from **Releases → latest → `Tsekkihaldur.apk`** and open it on the phone (allow "install unknown apps" for your browser/files app the first time).

All builds are signed with the same key (`app/debug.keystore`), so a new APK installs over the old one and the saved receipts stay.

## How the photo becomes text

1. **Text recognition happens on the phone.** It uses Google ML Kit Text Recognition (Latin script), bundled inside the APK. It's free and needs no internet and no Google Play Services. It finds every piece of text on the photo along with its position.
2. **Rows get rebuilt** (`ReceiptParser.kt`). On a receipt the name is on the left and the price on the right, so pieces at the same height are joined into one printed row.
3. **Each row is read:**
   - `name … 1,99 A` becomes an item.
   - `2 tk x 1,49   2,98` under a name gives that item its price.
   - `Allahindlus -0,50` becomes a negative row.
   - The `KOKKU` / `SUMMA` / `TASUDA` row becomes the total, and reading stops there.
   - VAT (KM), payment, card, bonus-point and change rows are skipped.
   - The date and the shop (Rimi, Selver, Prisma, Maxima, Lidl, Coop…) are taken from the top of the receipt.
4. **You check it.** The edit screen shows the photo and warns you if the rows don't add up to the total. You can also type everything in by hand.

## Data

Everything is stored on the phone inside the app: `receipts.json` plus the photos. Uninstalling the app deletes it.

## Project

Plain Kotlin and Android Views. There is no Gradle wrapper; CI uses Gradle 8.9 (AGP 8.5.2, Kotlin 1.9.24, minSdk 24).
- `MainActivity.kt` – screens
- `ReceiptParser.kt` – text → shop/date/items/total
- `Store.kt` – saving
