// Turns recognized receipt text into shop / date / items / total.
//
// The text reader returns lines with their position on the photo. On a receipt the item name is on
// the left and its price on the right of the same printed row, so pieces at the same height are
// first glued back into rows. Then each row is read: "name ... 1,99 A" is an item, the KOKKU/SUMMA
// row is the total, and VAT, payment and loyalty rows are skipped.

const priceRe = /(?<![\d.,])(-?\s?\d{1,5}[.,]\s?\d{2})(-?)(?:\s*(?:€|EUR|eur))?(?:\s+[A-Za-z]{1,2}){0,2}\s*$/;
const totalRe = /\b(KOKKU|SUMMA|TASUDA|TASUMISELE|MAKSTA|MAKSMISELE|TOTAL)\b/;
const vatRe = /\bKM\b|\bKM-?TA\b|\bKMKR\b/;
const qtyRe = /^\d+([.,]\s?\d+)?\s*(TK|KG|G|L|X|×|\*)(\b|\s|$)/i;
const codeRe = /^\d{4,}\s+/;
const dateRe = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g;
const isoRe = /(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g;
const timeRe = /(?<!\d)([01]?\d|2[0-3])[:.][0-5]\d(?!\d)/g;
const validRe = /\b(KEHTIB|KEHTIV|KUNI|PARIM ENNE|AEGUB|VALID)\b/;

const skipWords = ['VAHESUMMA', 'KÄIBEMAKS', 'KAIBEMAKS', 'MAKSTUD', 'MAKSEKAART', 'KAARDIMAKSE', 'KAART',
  'SULARAHA', 'TAGASI', 'VAHETUSRAHA', 'BOONUS', 'PUNKT', 'SÄÄST', 'SAAST', 'KASSA', 'TERMINAL', 'VISA',
  'MASTERCARD', 'MAESTRO', 'NETO', 'BRUTO', 'TEHING', 'AUTORIS'];
const discountWords = ['ALLAHINDLUS', 'SOODUSTUS', 'SOODUS', 'ALLAH.'];
const chains = ['RIMI', 'SELVER', 'PRISMA', 'MAXIMA', 'LIDL', 'COOP', 'KONSUM', 'GROSSI', 'ALEPA', 'R-KIOSK',
  'CIRCLE K', 'NESTE', 'OLEREX', 'ALEXELA', 'APOTHEKA', 'BENU', 'SÜDAMEAPTEEK', 'STOCKMANN', 'KAUBAMAJA',
  'DEPO', 'BAUHOF', 'K-RAUTA', 'ESPAK', 'JYSK', 'PEPCO', 'ACTION', 'TOKMANNI', 'MCDONALD', 'HESBURGER', 'BOLT', 'WOLT'];

const letters = s => (s.match(/\p{L}/gu) || []).length;
// fix typical reader slips: "A1lahindlus" → "Allahindlus", "1" between letters → "l"
const fixText = s => s.replace(/\bA[1Il|]{2}ahind/gi, 'Allahind').replace(/(\p{L})11(?=\p{L})/gu, '$1ll')
  .replace(/(\p{L})1(?=\p{L})/gu, '$1l').replace(/\bA1l/g, 'All');
// "1,25 X 2 tk" → 2, "3,09 x 3 tk." → 3, "2 tk x 1,49" → 2, "0,37 X 0.354 kg" → 1 (weighed)
export function qtyOf(t) {
  const s = String(t || '');
  const m = /[X×*]\s*(\d+(?:[.,]\d+)?)\s*(tk|kg|g|l)?/i.exec(s);
  if (m) {
    if (/^(kg|g|l)$/i.test(m[2] || '')) return 1;
    const v = parseFloat(m[1].replace(',', '.'));
    if (Number.isInteger(v) && v >= 1 && v <= 99) return v;
  }
  const m2 = /^(\d{1,2})\s*tk\b/i.exec(s.trim());
  return m2 ? +m2[1] : 1;
}
const colQtyRe = /^(\d{1,3}(?:[.,]\d{1,3})?)\s+-?\d{1,4}[.,]\d{2}$/;          // "3 0,55" (qty + unit price) before the line total
const tailQtyRe = /\s+(\d{1,3}(?:[.,]\d{1,3})?)\s+-?\d{1,4}[.,]\d{2}$/;      // same, glued to the end of a name
const colQty = t => { const v = parseFloat(String(t).replace(',', '.')); return Number.isInteger(v) && v >= 1 && v <= 99 ? v : 1; };
const vatLineRe = /^[A-Z]?\s*=\s*\d+(?:[.,]\d+)?\s*%/;

/** lines: [{text, x0, y0, x1, y1}] */
/** Rows with the reader's confidence for the rightmost piece (where the price is). */
function rowsDetailed(lines) {
  const sorted = lines.filter(l => l.text && l.text.trim() && !(typeof l.conf === 'number' && l.conf < 0.6 && !/\d/.test(l.text))).sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  const out = [];
  for (const l of sorted) {
    const cy = (l.y0 + l.y1) / 2, h = Math.max(1, l.y1 - l.y0);
    const last = out[out.length - 1];
    if (last && Math.abs(cy - last.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / last.length) < 0.55 * h) last.push(l);
    else out.push([l]);
  }
  return out.map(r => {
    r.sort((a, b) => a.x0 - b.x0);
    const lastConf = r[r.length - 1].conf;
    return { text: r.map(l => l.text.trim()).join(' ').replace(/\s+/g, ' '), conf: typeof lastConf === 'number' ? lastConf : 1 };
  });
}
export const rows = lines => rowsDetailed(lines).map(r => r.text);

// A price the reader only half got ("0.6", "0.6^", "0.~2"): the row is an item, the amount is unknown.
const partialRe = /\s(-?\d{1,4}[.,]\d?)[^\s\d]{0,3}\s*[A-Za-z]?\s*$/;
const SURE = 0.8;   // below this the reader itself isn't sure about the price
const norm = s => String(s).toUpperCase().replace(/[^A-Z0-9ÕÄÖÜŠŽ]/g, '');

function priceOf(m) {
  const v = parseFloat(m[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  return m[2] === '-' ? -Math.abs(v) : v;
}

const cleanName = s => s.replace(codeRe, '').replace(/\s+/g, ' ').trim().replace(/[:.*\-]+$/, '').trim().slice(0, 60);

export function parse(lines, now = new Date()) {
  const rd = rowsDetailed(lines), rs = rd.map(r => r.text);
  const items = [], orphans = [];
  let total = null, expectTotal = false, pending = null;

  let discountsSoFar = 0;
  for (const { text: raw, conf } of rd) {
    const row = fixText(raw);
    const up = row.toUpperCase();
    const m = row.match(priceRe);
    const price = m ? priceOf(m) : null;

    const discountRow = discountWords.some(w => up.includes(w));
    if (discountRow && /KOKKU|KOKKU:|SUMMA/.test(up)) { pending = null; continue; }   // "Allahindlus kokku -0,50" = summary
    if (totalRe.test(up) && !up.includes('VAHESUMMA') && !discountRow) {
      if (price != null) { total = Math.abs(price); break; }
      expectTotal = true; continue;
    }
    if (expectTotal && m && price != null && m.index <= 2) { total = Math.abs(price); break; }
    expectTotal = false;

    if (vatRe.test(up) || vatLineRe.test(up) || skipWords.some(w => up.includes(w))) { pending = null; continue; }

    if (!m || price == null) {
      const pm = row.match(partialRe), pname = pm ? row.slice(0, pm.index).trim() : '';
      if (pm && letters(pname) >= 2 && !qtyRe.test(pname)) {
        if (pending) orphans.push(pending);
        items.push({ name: cleanName(pname), price: null, hint: pm[1], partial: true }); pending = null; continue;
      }
      if (pending && /\d/.test(row) && letters(row) < 3 && !/[X×*]/i.test(row) && !colQtyRe.test(row)) { pending += ' ' + row; continue; }   // "500g"
      if (pending && items.length && letters(row) >= 2 && !totalRe.test(up)) { pending += ' ' + row; continue; }   // name over two lines
      if (pending && items.length) orphans.push(pending);
      pending = letters(row) >= 2 ? row : null; continue;
    }
    if (Math.abs(price) >= 10000) continue;

    let name = row.slice(0, m.index).trim();
    let qty = 1, usedPending = false;
    if (/[:=]\s*$/.test(name)) { pending = null; continue; }   // "SUMMA:" / "MA=" labels are not products
    const cm = colQtyRe.exec(name), tm = !cm && letters(name) >= 2 ? tailQtyRe.exec(name) : null;
    if (cm) {                                                     // "3 0,55  1,65" under the name (Kogus Hind Summa)
      if (!pending) continue;
      qty = colQty(cm[1]); name = pending; usedPending = true;
    } else {
      if (tm) { qty = colQty(tm[1]); name = name.slice(0, tm.index).trim(); }
      if (pending && name && letters(name) < 3 && /,\s*$/.test(pending) && !/[X×*]/i.test(name)) { name = pending + ' ' + name; usedPending = true; }
      else if ((!name || qtyRe.test(name)) && pending) { qty = qtyOf(name); name = pending; usedPending = true; }
      else if (letters(name) < 2) continue;
    }
    if (pending && !usedPending) orphans.push(pending);

    let value = price;
    const isDiscount = discountWords.some(w => up.includes(w));
    // "Allahindlus 1,70" printed without a minus that equals the discounts above = the receipt's summary line
    if (isDiscount && price > 0 && discountsSoFar < 0 && Math.abs(price + discountsSoFar) < 0.011) { pending = null; continue; }
    if (isDiscount) value = -Math.abs(value);
    value = Math.round(value * 100) / 100;
    if (value < 0) discountsSoFar = Math.round((discountsSoFar + value) * 100) / 100;
    if (conf < SURE) items.push({ name: cleanName(name), price: null, hint: String(Math.abs(value)), qty });
    else items.push({ name: cleanName(name), price: value, qty });
    pending = null;
  }
  if (pending) orphans.push(pending);
  // A name row whose price was missing entirely: keep it if the same product appears with a price.
  const names = new Set(items.map(it => norm(it.name)));
  for (const o of orphans) { const n = cleanName(o); if (names.has(norm(n))) items.push({ name: n, price: null }); }

  fillMissingPrices(items, total);
  return { store: findStore(rs), date: findDate(rs, now), total, items: items.map(({ name, price, guessed, qty }) => ({ name, price, guessed: !!guessed, qty: qty || 1 })), rows: rs };
}

const r2 = n => Math.round(n * 100) / 100;
const sumKnown = items => r2(items.reduce((a, it) => a + (it.price ?? 0), 0));

/**
 * Reasons out unreadable prices, and leaves them empty when it can't be sure:
 *  1. the same product elsewhere on the receipt with a clear price → probably the same price
 *     (only if what was readable fits, e.g. "0.6" fits 0.62);
 *  2. the rows must still add up to the total, otherwise those guesses are dropped;
 *  3. one price missing → it is the total minus the others; several of the same product → split equally.
 */
function fillMissingPrices(items, total) {
  const sure = {};
  for (const it of items) if (it.price != null) (sure[norm(it.name)] ||= []).push(it.price);
  for (const it of items) {
    if (it.price != null) continue;
    const list = sure[norm(it.name)];
    if (!list) continue;
    const counts = {}; for (const v of list) counts[v] = (counts[v] || 0) + 1;
    const cand = +Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const hint = (it.hint || '').replace(',', '.');
    if (!it.partial || !hint || cand.toFixed(2).startsWith(hint)) { it.price = cand; it.guessed = true; }
  }
  if (total == null) return;
  if (items.some(it => it.guessed) && Math.abs(sumKnown(items) - total) > 0.011 && items.every(it => it.price != null)) {
    for (const it of items) if (it.guessed) { it.price = null; it.guessed = false; }
  }
  const unknown = items.filter(it => it.price == null);
  const diff = r2(total - sumKnown(items));
  if (!unknown.length || diff <= 0) return;
  const fits = (it, v) => !it.partial || !it.hint || v.toFixed(2).startsWith(it.hint.replace(',', '.'));
  if (unknown.length === 1) { if (fits(unknown[0], diff)) { unknown[0].price = diff; unknown[0].guessed = true; } return; }
  const same = unknown.every(it => norm(it.name) === norm(unknown[0].name));
  const per = r2(diff / unknown.length);
  if (same && Math.abs(per * unknown.length - diff) < 0.011 && unknown.every(it => fits(it, per))) for (const it of unknown) { it.price = per; it.guessed = true; }
}

const cutCodes = s => s.replace(/\s+(REG|KMKR|KM)\b.*$/i, '').trim();
function findStore(rs) {
  for (const row of rs.slice(0, 8)) {
    const up = row.toUpperCase();
    const c = chains.find(x => up.includes(x));
    if (c) return c.toLowerCase().replace(/(^|\s)\S/g, ch => ch.toUpperCase());
  }
  // No known chain: take the first header row that looks like a name, not a code/address/phone.
  const junk = /^(REG|KMKR|KM\b|TEL|E-?POST|WWW|HTTP|AADRESS|KASSA|TŠEKK|TSEKK|ARVE|KVIITUNG|KLIENT|SUMMA|AEG|DEBIT|CONTACT|APPL|AUTO|\d)/i;
  const company = rs.slice(0, 16).find(r => /(^|\s)(AS|OÜ|OU|MTÜ|UAB|SIA|OY)\.?(\s|$)/.test(r) && !junk.test(r.trim()));
  const pick = company || rs.slice(0, 6).find(r => letters(r) >= 3 && !junk.test(r.trim()) && (r.match(/\d/g) || []).length <= r.length / 3);
  return cutCodes(pick || '').replace(/(^|\s)(AS|OÜ|OU)\.?(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

const pad = n => String(n).padStart(2, '0');
export const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Picks the real purchase date: 4-digit year, next to a clock time, not in the future, not "valid until". */
function findDate(rs, now) {
  const today = isoOf(now);
  const yearAgo = (now.getFullYear() - 1) + today.slice(4);
  let best = null;
  for (const row of rs) {
    const up = row.toUpperCase();
    const dates = [...row.matchAll(dateRe)];
    const hasTime = [...row.matchAll(timeRe)].some(t => !dates.some(d => t.index >= d.index && t.index < d.index + d[0].length));
    const consider = (iso, four) => {
      let s = (four ? 2 : 0) + (hasTime ? 3 : 0) + (iso <= today ? 3 : -10) + (iso >= yearAgo ? 1 : 0) - (validRe.test(up) ? 6 : 0);
      if (!best || s > best.s) best = { iso, s };
    };
    for (const m of row.matchAll(isoRe)) consider(`${m[1]}-${m[2]}-${m[3]}`, true);
    for (const m of dates) {
      const d = +m[1], mo = +m[2]; let y = +m[3];
      if (y < 100) y += 2000;
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2000 && y <= 2099) consider(`${y}-${pad(mo)}-${pad(d)}`, m[3].length === 4);
    }
  }
  return best ? best.iso : null;
}
