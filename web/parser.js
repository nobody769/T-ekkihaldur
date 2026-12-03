// Turns recognized receipt text into shop / date / items / total.
//
// The text reader returns lines with their position on the photo. On a receipt the item name is on
// the left and its price on the right of the same printed row, so pieces at the same height are
// first glued back into rows. Then each row is read: "name ... 1,99 A" is an item, the KOKKU/SUMMA
// row is the total, and VAT, payment and loyalty rows are skipped.

const priceRe = /(?<![\d.,])(-?\s?\d{1,5}[.,]\s?\d{2})(-?)(?:\s*(?:€|EUR|eur))?(?:\s+[A-Za-z]{1,2}){0,2}\s*$/;
const totalRe = /\b(KOKKU|SUMMA|TASUDA|TASUMISELE|MAKSTA|MAKSMISELE|TOTAL)\b/;
const vatRe = /\bKM\b|\bKM-?TA\b|\bKMKR\b/;
const qtyRe = /^\d+([.,]\d+)?\s*(TK|KG|G|L|X|×|\*)(\b|\s|$)/i;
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

/** lines: [{text, x0, y0, x1, y1}] */
export function rows(lines) {
  const sorted = lines.filter(l => l.text && l.text.trim()).sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  const out = [];
  for (const l of sorted) {
    const cy = (l.y0 + l.y1) / 2, h = Math.max(1, l.y1 - l.y0);
    const last = out[out.length - 1];
    if (last && Math.abs(cy - last.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / last.length) < 0.55 * h) last.push(l);
    else out.push([l]);
  }
  return out.map(r => r.sort((a, b) => a.x0 - b.x0).map(l => l.text.trim()).join(' ').replace(/\s+/g, ' '));
}

function priceOf(m) {
  const v = parseFloat(m[1].replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  return m[2] === '-' ? -Math.abs(v) : v;
}

const cleanName = s => s.replace(codeRe, '').replace(/\s+/g, ' ').trim().replace(/[:.*\-]+$/, '').trim().slice(0, 60);

export function parse(lines, now = new Date()) {
  const rs = rows(lines);
  const items = [];
  let total = null, expectTotal = false, pending = null;

  for (const row of rs) {
    const up = row.toUpperCase();
    const m = row.match(priceRe);
    const price = m ? priceOf(m) : null;

    if (totalRe.test(up) && !up.includes('VAHESUMMA')) {
      if (price != null) { total = Math.abs(price); break; }
      expectTotal = true; continue;
    }
    if (expectTotal && m && price != null && m.index <= 2) { total = Math.abs(price); break; }
    expectTotal = false;

    if (vatRe.test(up) || skipWords.some(w => up.includes(w))) { pending = null; continue; }

    if (!m || price == null) { pending = letters(row) >= 2 ? row : null; continue; }
    if (Math.abs(price) >= 10000) continue;

    let name = row.slice(0, m.index).trim();
    if ((!name || qtyRe.test(name)) && pending) name = pending;
    else if (letters(name) < 2) continue;

    let value = price;
    if (discountWords.some(w => up.includes(w))) value = -Math.abs(value);
    items.push({ name: cleanName(name), price: Math.round(value * 100) / 100 });
    pending = null;
  }
  return { store: findStore(rs), date: findDate(rs, now), total, items, rows: rs };
}

function findStore(rs) {
  for (const row of rs.slice(0, 8)) {
    const up = row.toUpperCase();
    const c = chains.find(x => up.includes(x));
    if (c) return c.toLowerCase().replace(/(^|\s)\S/g, ch => ch.toUpperCase());
  }
  // No known chain: take the first header row that looks like a name, not a code/address/phone.
  const junk = /^(REG|KMKR|KM\b|TEL|E-?POST|WWW|HTTP|AADRESS|KASSA|TŠEKK|TSEKK|ARVE|KVIITUNG|KLIENT|\d)/i;
  const company = rs.slice(0, 6).find(r => /(^|\s)(AS|OÜ|OU|MTÜ|UAB|SIA|OY)\.?(\s|$)/.test(r) && !junk.test(r.trim()));
  const pick = company || rs.slice(0, 6).find(r => letters(r) >= 3 && !junk.test(r.trim()) && (r.match(/\d/g) || []).length <= r.length / 3);
  return (pick || '').replace(/(^|\s)(AS|OÜ|OU)\.?(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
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
