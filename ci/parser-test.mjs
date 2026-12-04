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

// Maxima receipt as the phone read it (multi-line names, "1, 25 X 2 tk", "A1lahindlus", discount summary)
r = parse(L([['MAXIMA'], ['Maxima Eesti OÜ', 'Reg. Nr. 10765896'], ['Sütiste tee 28, Tallinn'], ['KMKR kood: EE100702800'], ['Kviitung nr. 101/881'],
  ['Lastevorst M&M, 300g'], ['1, 25 X 2 tk', '2,50 A'], ['Delikatesshakkliha MAKS&MOORITS,'], ['300g', '3,99 A'], ['Röstsai Tosta EESTI PAGAR 500g', '0,99 A'],
  ['Pereviiner RAKVERE, 500g', '1,75 A'], ['Juust Tilsit FARM MILK viilutatud,'], ['500g', '2,15 A'], ['Eesti piim FARM MILK 2,5%, 1L kile'], ['0,55 X 3 tk', '1,65 A'],
  ['Õrrekanade munad M EXTRA LINE 10tk', '2,79 A'], ['A1lahindlus (Lõpphind 1,99)', '-0,80 A'], ['Kodune Seljanka SALVEST 530g', '4,49 A'],
  ['A1lahindlus (Lõpphind 3,59)', '-0,90 A'], ['Sibul, kg'], ['0,37 X 0.354 kg', '0,13 A'], ['Allahindlus', '1,70'], ['ilma KM-ta KM koos KM-ga'],
  ['A=24,0% 15,11 3,63', '18,74'], ['Kokku maksta', '18,74'], ['Makstud( Pangakaart )', '18,74']]), now);
check('maxima store', r.store, 'Maxima');
check('maxima total', r.total, 18.74);
check('maxima rows add up', Math.round(r.items.reduce((a, i) => a + i.price, 0) * 100) / 100, 18.74);
check('maxima names', r.items.map(i => i.name).slice(0, 3), ['Lastevorst M&M, 300g', 'Delikatesshakkliha MAKS&MOORITS, 300g', 'Röstsai Tosta EESTI PAGAR 500g']);
check('maxima discount name', r.items[7].name, 'Allahindlus (Lõpphind 1,99)');
check('maxima count', r.items.length, 11);
check('maxima qty', r.items.map(i => i.qty), [2, 1, 1, 1, 1, 3, 1, 1, 1, 1, 1]);

// Lidl: "Allahindlus kokku" must not be the total, Tasuda is
r = parse(L([['Lidl Eesti OÜ'], ['A. H. Tammsaare tee 47, Tallinn'], ['Reg. nr. 14131773'], ['KMKR nr. EE101924962'], ['Tallinn Akadeemia tee 31 pood'],
  ['7802687 UVIC Hiina pelmeen'], ['3,09 x 3 tk.', '9,27 A'], ['7805836 RAKVERE Pereviiner'], ['1,69 x 1 tk.', '1,69 A'], ['7604405 Seahakkliha jahuta'], ['1,99 x 1 tk.', '1,99 A'],
  ['A11ahindlus', '-0,50'], ['KM KM-ta KM-ga'], ['A= 24% 2,41 10,04', '12,45'], ['Vahesumma', '12,95'], ['Allahindlus kokku', '-0,50'], ['Tasuda', '12,45'], ['Makstud (pangakaart)', '12,45']]), now);
check('lidl total', r.total, 12.45);
check('lidl rows', r.items.map(i => [i.name, i.price]), [['UVIC Hiina pelmeen', 9.27], ['RAKVERE Pereviiner', 1.69], ['Seahakkliha jahuta', 1.99], ['Allahindlus', -0.5]]);
check('lidl store', r.store, 'Lidl');
check('lidl qty', r.items.map(i => i.qty), [3, 1, 1, 1]);
// see-through print (low confidence, no digits) is ignored
r = parse([{ text: 'UVIC Hiina pelmeen', x0: 0, y0: 0, x1: 200, y1: 20, conf: 0.95 }, { text: 'sbiT', x0: 210, y0: 0, x1: 260, y1: 20, conf: 0.4 }, { text: '9,27 A', x0: 400, y0: 0, x1: 460, y1: 20, conf: 0.95 },
  { text: 'Tasuda', x0: 0, y0: 30, x1: 100, y1: 50, conf: 0.95 }, { text: '9,27', x0: 400, y0: 30, x1: 460, y1: 50, conf: 0.95 }], now);
check('see-through', r.items.map(i => i.name), ['UVIC Hiina pelmeen']);

// AIM receipt: card-terminal slip first, "Kogus Hind Summa" columns, two-line names
r = parse(L([['Aeg : 14:33:47 Kviitung: 6662'], ['DEBIT MASTERCARD'], ['MOOK'], ['MA:', '10.51 EUR'], ['Contactless'], ['Auto.kood: 836074 T:1'],
  ['Säilitage kviitung väljavõtte kontrolliks'], ['A1M OÜ', 'Reg.nr.14238403'], ['Arve 86533337', 'Kassa: 1703'], ['Trükitud: 04.12.2026 14:33:51'], ['Teenindaja: 1706'],
  ['Nimetus Kogus Hind Summa'], ['Farmi Piim 2,5% kile 1L'], ['3 0,55', '1,65'], ['Taffel Hapukoore Sibulamaitselised'], ['Kartulikrõpsud 250g'], ['1 1,89', '1,89'],
  ['A1000 Maapähkel Röstitud ja Soolatud'], ['500g'], ['1 1,59', '1,59'], ['A1000 Krõbe Maapähkel BBQ 500g'], ['1 3,39', '3,39'], ['Coca-Cola Zero 2L'], ['1 1,89', '1,89'],
  ['Pant'], ['1 0,10', '0,10'], ['Soodustused kokku:', '2,96'], ['KOKKU EUR', '10,51'], ['Pangakaart', '10,51 EUR']]), now);
check('aim total', r.total, 10.51);
check('aim rows add up', Math.round(r.items.reduce((a, i) => a + i.price, 0) * 100) / 100, 10.51);
check('aim count', r.items.length, 6);
check('aim milk qty', [r.items[0].name, r.items[0].qty], ['Farmi Piim 2,5% kile 1L', 3]);
check('aim date', r.date, '2026-12-04');
check('aim store', r.store, 'A1M');
// same receipt but the phone glued qty + unit price onto the name line
r = parse(L([['A1M OÜ', 'Reg.nr.14238403'], ['Farmi Piim 2,5% kile 1L 3 0,55', '1,65'], ['KOKKU EUR', '1,65']]), now);
check('glued qty', r.items.map(i => [i.name, i.qty, i.price]), [['Farmi Piim 2,5% kile 1L', 3, 1.65]]);

if (fails.length) { console.log('PARSER FAILS:\n' + fails.join('\n')); process.exit(1); }
console.log('parser tests ok');
