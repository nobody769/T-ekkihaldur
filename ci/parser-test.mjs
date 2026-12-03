// Quick checks of the receipt parser on hand-made cases (runs in the build, no browser needed).
import { parse } from '../web/parser.js';
const L = rows => { const out = []; rows.forEach((r, i) => { out.push({ text: r[0], x0: 0, y0: i * 30, x1: 300, y1: i * 30 + 20, conf: 1 }); if (r[1]) out.push({ text: r[1], x0: 400, y0: i * 30, x1: 460, y1: i * 30 + 20, conf: r[2] ?? 1 }); }); return out; };
const now = new Date(2026, 11, 3);
const head = [['HARJU TARBIJATE ÜHISTU', 'Reg.10347236'], ['Arve 240578429 19.11.2026 19:40', '2405']];
const fails = [];
const check = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) fails.push(`${name}: got ${g}, want ${w}`); };
const prices = r => r.items.map(i => i.price);

// three identical items, two prices smudged → reasoned from the clear one + the total
let r = parse(L([...head, ['PIIM 2.5% FARMI 1L', '0.62'], ['PIIM 2.5% FARMI 1L', '0.6^'], ['PIIM 2.5% FARMI 1L', '0.32', 0.5], ['KOKKU EUR', '1.86'], ['Pangakaart', '1.86 EUR']]), now);
check('smudged milk', prices(r), [0.62, 0.62, 0.62]);
check('store', r.store, 'HARJU TARBIJATE ÜHISTU');
check('date', r.date, '2026-11-19');
// a price that can't be reasoned out stays empty
r = parse(L([...head, ['PIIM', '0.6'], ['LEIB', '0.9'], ['KOKKU EUR', '2.00']]), now);
check('unknowable', prices(r), [null, null]);
// readable digits must fit the guess
r = parse(L([...head, ['PIIM 1L', '0.6'], ['LEIB', '1.00'], ['KOKKU EUR', '2.00']]), now);
check('digits must fit', prices(r), [null, 1]);
// one missing, rest clear → total minus the others
r = parse(L([...head, ['PIIM 1L', '0.6'], ['LEIB', '1.38'], ['KOKKU EUR', '2.00']]), now);
check('one missing', prices(r), [0.62, 1.38]);

if (fails.length) { console.log('PARSER FAILS:\n' + fails.join('\n')); process.exit(1); }
console.log('parser tests ok');
