# Tšekkihaldur

A shared receipt app for two people, one on Android and one on iPhone. Both use the same web app installed from the browser, with the same look and the same features. It's free and needs no app store.

- **No email, no passwords.** The first person types a first name and gets a QR code. The second person scans it and types theirs. Done.
- **Photograph a receipt.** The text is read on the phone itself with PaddleOCR (PP-OCRv6, open source). The photo isn't sent anywhere to be read.
- **Check what was read**, then save it. It appears on the other phone within seconds.
- See this month's spending per person and all receipts with photos.

App: **https://nobody769.github.io/T-ekkihaldur/**

## Installing on a phone

- **Android (Chrome / Vanadium):** open the link, then menu ⋮ → *Install app* / *Add to Home screen*.
- **iPhone (Safari):** open the link, then Share → *Add to Home Screen*. Open the app from the home screen and log in there; the home-screen app keeps its own login, separate from Safari.

## One-time setup (Firebase, free)

1. Go to https://console.firebase.google.com, choose **Create a project** (Analytics not needed). It stays on the free Spark plan; do **not** add billing.
2. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.** (Not email, not Google.)
3. **Build → Firestore Database → Create database**, location `eur3 (europe-west)`, production mode.
4. **Firestore → Rules:** paste [`firestore.rules`](firestore.rules) as it is, then **Publish**.
5. **Project settings (gear) → Your apps → Web (</>)**: register an app (no hosting), copy the `firebaseConfig` values into [`web/firebase-config.js`](web/firebase-config.js), commit. The site rebuilds by itself.

## Joining

1. **Phone 1:** open the app → *Alusta uut* → first name → a QR code appears.
2. **Phone 2:** install the app first, open it → *Mul on kutse – skanni QR* → point it at the QR → type your first name.

The QR stays available under *Ühenda telefon (QR)*. If a phone is replaced or its app data gets wiped, scan it again and tap your existing name to get everything back.

## Staying connected

- Each phone has an invisible anonymous Firebase account. It never expires and there's no log-out button.
- The app asks the browser to keep its data permanently (`navigator.storage.persist()`).
- On iPhone, home-screen web apps aren't affected by Safari's 7-day cleanup of website data.
- The only ways to lose the connection are deleting the app or clearing the browser's data. Even then nothing is lost: scan the QR again and pick your name.

## Is this safe if the repo is public?

Yes. The repo only holds code. Receipts and photos live in Firestore under a 24-character random household code (about 140 bits), and only phones that joined with that code can read or write them. Nobody can list households, so the code can't be guessed or looked up. Treat the QR like a key and don't post it anywhere.

## How the photo becomes text

1. **PaddleOCR (PP-OCRv6 small, 50+ languages incl. Estonian)** finds the text lines on the photo and reads them, on the phone, using ONNX Runtime. The engine and the model (about 31 MB) are hosted on this same site. They download the first time and then stay on the phone.
2. **`web/parser.js`** rebuilds the printed rows from where the text sits on the photo:
   - `name … 1,99 A` becomes an item, and `2 tk x 1,49   2,98` gives its price to the name above.
   - *Allahindlus* (discount) rows are saved as negative amounts.
   - The **KOKKU / SUMMA / TASUDA** row is the total.
   - VAT, card payment and bonus rows are skipped.
   - The shop is taken from the top of the receipt.
   - The date chosen is the one with a 4-digit year next to a clock time, not in the future and not after "kehtib kuni".
3. You check and fix everything before saving. You get a warning if the rows don't add up to the total.

Every build is tested automatically in a real browser: a fake Estonian receipt is drawn and read, and the build fails if the shop, date, total or rows come out wrong (`ci/`).

## Free limits (Firebase Spark)

1 GB storage and 50 000 reads a day. A receipt with its photo is about 100 KB, so roughly 10 000 receipts.

## Project

- `web/` – the app (`app.js` screens + sync, `ocr.js` PaddleOCR, `parser.js` receipt reading, `qr.js` invite codes, `sw.js` offline/install)
- `build.mjs` – bundles everything and puts ONNX Runtime + the PP-OCRv6 model into `_site/`
- `.github/workflows/pages.yml` – builds and publishes to GitHub Pages on every push to `main`

The earlier Android-only app is in the git history (commit `d9bd983` and the one after).
