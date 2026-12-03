# Tšekkihaldur

A shared receipt app for two people, one on Android and one on iPhone. Both use the same web app installed from the browser, with the same look and the same features. It's free and needs no app store.

- **Photograph a receipt.** The text is read on the phone itself (Tesseract.js, open source). The photo isn't sent anywhere to be read.
- **Check what was read**, then save it. It shows up on the other person's phone within seconds.
- See this month's spending per person and all receipts with photos.

App: **https://nobody769.github.io/T-ekkihaldur/**

## Installing on a phone

- **Android (Chrome / Vanadium):** open the link, then menu ⋮ → *Install app* / *Add to Home screen*.
- **iPhone (Safari):** open the link, then Share → *Add to Home Screen*. Open the app from the home screen and log in there; the home-screen app keeps its own login, separate from Safari.

## One-time setup (Firebase, free)

1. Go to https://console.firebase.google.com, choose **Create a project** (Analytics not needed), pick the free Spark plan and do **not** add billing.
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable.**
   Under *Settings → Authorized domains*, add `nobody769.github.io`.
3. **Build → Firestore Database → Create database**, location `eur3 (europe-west)`, production mode.
4. **Firestore → Rules:** paste [`firestore.rules`](firestore.rules) with your two email addresses filled in, then **Publish**.
5. **Project settings (gear) → Your apps → Web (</>)**: register an app (no hosting), copy the `firebaseConfig` values into [`web/firebase-config.js`](web/firebase-config.js), commit. The site rebuilds by itself.
6. On each phone: open the app, **Create account** with the email from the rules, click the verification link in the email, tap **Continue**, enter your name.

## Is this safe if the repo is public?

Yes. The repo only holds the app's code. Receipts and photos are stored in your Firestore database, and Google's servers only let through two accounts that are logged in, have a verified email, and are on the list in the rules. Someone who opens the website gets a login screen and nothing else.

The Firebase config values in `web/firebase-config.js` are meant to be public; they only say which project to talk to.

## How the photo becomes text

1. The photo is turned grey and its contrast is stretched, because thermal receipts are faint grey on grey.
2. **Tesseract.js** reads it on the phone using the Estonian + English language data. The first time, it downloads about 10 MB from this site; after that it's stored on the phone.
3. **`web/parser.js`** rebuilds the printed rows from where the text sits on the photo:
   - `name … 1,99 A` becomes an item, and `2 tk x 1,49   2,98` gives its price to the name above.
   - *Allahindlus* (discount) rows are saved as negative amounts.
   - The **KOKKU / SUMMA / TASUDA** row is the total.
   - VAT, card payment and bonus rows are skipped.
   - The shop is taken from the top of the receipt.
   - The date chosen is the one with a 4-digit year next to a clock time, not in the future and not after "kehtib kuni".
4. You check and fix everything before saving. You get a warning if the rows don't add up to the total.

## Free limits (Firebase Spark)

1 GB storage and 50 000 reads a day. A receipt with its photo is about 100 KB, so roughly 10 000 receipts.

## Project

- `web/` – the app (`app.js` screens + sync, `parser.js` receipt reading, `sw.js` offline/install)
- `build.mjs` – bundles Firebase and copies Tesseract + language data into `_site/`
- `.github/workflows/pages.yml` – builds and publishes to GitHub Pages on every push to `main`

The earlier Android-only app is in the git history (commit `d9bd983` and the one after).
