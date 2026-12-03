import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut,
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, setDoc, onSnapshot, query, orderBy, limit, writeBatch,
} from 'firebase/firestore';
import { firebaseConfig } from './firebase-config.js';
import { parse, isoOf } from './parser.js';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');
const COLORS = ['var(--p0)', 'var(--p1)', 'var(--p2)', 'var(--p3)'];
const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.6"/></svg>';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const money = n => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
const today = () => isoOf(new Date());
const showDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : (iso || ''); };
const $ = s => app.querySelector(s);
function toast(msg, ms = 2600) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, ms); }

let auth, db, user = null;
let members = {}, receipts = [], loaded = false, unsubs = [];
let view = 'loading', draft = null, openId = null, busy = false;

const myName = () => members[user?.uid] || '';
const memberList = () => Object.entries(members).sort((a, b) => a[1].localeCompare(b[1]));
const colorOf = uid => COLORS[Math.max(0, memberList().findIndex(([id]) => id === uid)) % COLORS.length];
const nameOf = r => members[r.buyerUid] || r.buyer || '?';

function go(v) { view = v; render(); window.scrollTo(0, 0); }

function render() {
  const f = {
    loading: () => slip(`<h1>Tšekkihaldur</h1><p class="sub">Laadin…</p>`),
    noconfig: () => slip(`<h1>Seadistamata</h1><p class="sub">Firebase'i andmed puuduvad failis <span class="mono">web/firebase-config.js</span>. Vaata README juhiseid.</p>`),
    login: renderLogin, verify: renderVerify, denied: renderDenied, name: renderName,
    home: renderHome, reading: renderReading, review: renderReview, list: renderList,
  }[view];
  if (f) f();
}
const slip = html => { app.innerHTML = `<div class="slip">${html}</div>`; };

/* ---------- start ---------- */
function start() {
  if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('PASTE')) { go('noconfig'); return; }
  const fb = initializeApp(firebaseConfig);
  auth = getAuth(fb);
  try { db = initializeFirestore(fb, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
  catch { db = initializeFirestore(fb, {}); }
  onAuthStateChanged(auth, async u => {
    stopListening();
    user = u;
    if (!u) return go('login');
    if (!u.emailVerified) return go('verify');
    await u.getIdToken(true).catch(() => {});
    listen();
  });
}

function stopListening() { unsubs.forEach(f => f()); unsubs = []; members = {}; receipts = []; loaded = false; }

function denied(e) { if (e && e.code === 'permission-denied') { stopListening(); go('denied'); } }

function listen() {
  go('loading');
  let gotMembers = false;
  unsubs.push(onSnapshot(collection(db, 'members'), s => {
    members = {};
    s.forEach(d => { const n = d.data().name; if (n) members[d.id] = String(n); });
    gotMembers = true;
    if (!members[user.uid]) { if (!s.metadata.fromCache) go('name'); return; }
    if (view === 'loading' || view === 'name') go('home'); else if (view === 'home' || view === 'list') render();
  }, denied));
  unsubs.push(onSnapshot(query(collection(db, 'receipts'), orderBy('createdAt', 'desc'), limit(1000)), s => {
    receipts = s.docs.map(d => ({ id: d.id, ...d.data() }));
    loaded = true;
    if (view === 'home' || view === 'list') render();
  }, denied));
  setTimeout(() => { if (!gotMembers && view === 'loading') slip(`<h1>Tšekkihaldur</h1><p class="sub">Ühendan… Kontrolli internetiühendust.</p>`); }, 10000);
}

/* ---------- account screens ---------- */
function renderLogin() {
  slip(`<h1>Tšekkihaldur</h1><p class="sub">Logi sisse. Ligi pääsevad ainult lubatud kontod.</p>
    <form id="f"><label class="f">E-post<input id="em" type="email" autocomplete="username" required></label>
    <label class="f">Parool<input id="pw" type="password" autocomplete="current-password" minlength="6" required></label>
    <div class="row"><button type="submit" id="in">Logi sisse</button></div>
    <div class="row"><button type="button" class="ghost" id="new">Loo konto</button></div></form>
    <div class="row"><button class="link" id="forgot">Unustasin parooli</button></div>`);
  const em = $('#em'), pw = $('#pw');
  const run = async fn => {
    if (busy) return;
    if (!em.value || pw.value.length < 6) { toast('Sisesta e-post ja vähemalt 6-märgiline parool'); return; }
    busy = true;
    try { await fn(); } catch (e) { toast(authMsg(e)); } finally { busy = false; }
  };
  $('#f').onsubmit = e => { e.preventDefault(); run(() => signInWithEmailAndPassword(auth, em.value.trim(), pw.value)); };
  $('#new').onclick = () => run(async () => { const c = await createUserWithEmailAndPassword(auth, em.value.trim(), pw.value); await sendEmailVerification(c.user); });
  $('#forgot').onclick = async () => {
    if (!em.value) { toast('Kirjuta enne e-post'); return; }
    try { await sendPasswordResetEmail(auth, em.value.trim()); toast('Parooli taastamise link saadetud'); } catch (e) { toast(authMsg(e)); }
  };
}
const authMsg = e => ({
  'auth/invalid-credential': 'Vale e-post või parool', 'auth/wrong-password': 'Vale parool', 'auth/user-not-found': 'Sellist kontot pole',
  'auth/email-already-in-use': 'See e-post on juba kasutusel, logi sisse', 'auth/invalid-email': 'Vigane e-post',
  'auth/weak-password': 'Parool on liiga nõrk', 'auth/too-many-requests': 'Liiga palju katseid, oota natuke',
  'auth/network-request-failed': 'Internet puudub',
}[e?.code] || 'Viga: ' + (e?.code || 'tundmatu'));

function renderVerify() {
  slip(`<h1>Kinnita e-post</h1><p class="sub">Saatsime kinnituslingi aadressile <b>${esc(user.email)}</b>. Ava link (vaata ka rämpsposti), siis vajuta Jätka.</p>
    <button id="cont">Jätka</button><div class="row"><button class="ghost" id="again">Saada uuesti</button><button class="ghost" id="out">Logi välja</button></div>`);
  $('#cont').onclick = async () => {
    await user.reload().catch(() => {});
    if (auth.currentUser.emailVerified) { await auth.currentUser.getIdToken(true); user = auth.currentUser; listen(); }
    else toast('Pole veel kinnitatud');
  };
  $('#again').onclick = () => sendEmailVerification(user).then(() => toast('Saadetud')).catch(e => toast(authMsg(e)));
  $('#out').onclick = () => signOut(auth);
}

function renderDenied() {
  slip(`<h1>Ligipääs puudub</h1><p class="sub">Konto <b>${esc(user?.email)}</b> ei ole lubatud kontode nimekirjas.</p><button class="ghost" id="out">Logi välja</button>`);
  $('#out').onclick = () => signOut(auth);
}

function renderName() {
  slip(`<h1>Mis su nimi on?</h1><p class="sub">See nimi näitab, kes ostu tegi.</p>
    <label class="f">Nimi<input id="nm" maxlength="24" autocomplete="given-name"></label><div class="row"><button id="ok">Salvesta</button></div>`);
  $('#ok').onclick = async () => {
    const n = $('#nm').value.trim();
    if (!n) { toast('Kirjuta nimi'); return; }
    try { await setDoc(doc(db, 'members', user.uid), { name: n, email: user.email }); } catch (e) { denied(e); toast('Ei saanud salvestada'); }
  };
}

/* ---------- home ---------- */
function monthTotals() {
  const m = today().slice(0, 7), t = {};
  for (const [id] of memberList()) t[id] = 0;
  for (const r of receipts) if ((r.date || '').slice(0, 7) === m && r.buyerUid in t) t[r.buyerUid] += num(r.total);
  return t;
}
function totalsHtml() {
  const t = monthTotals();
  return `<div class="sum"><b>Selle kuu ostud</b><span></span>${memberList().map(([id, n]) => `<span><i class="chip" style="background:${colorOf(id)}"></i>${esc(n)}</span><span class="amt">${money(t[id] || 0)} €</span>`).join('')}</div>`;
}
function renderHome() {
  slip(`<div class="top"><h1 style="margin:0">Tere, ${esc(myName())}</h1></div>
    <label class="cam">${CAM}<b>Pildista tšekk</b><span style="opacity:.75">Tasaselt, hea valgus, kogu tšekk kaadris</span><input type="file" accept="image/*" capture="environment" id="file"></label>
    <div class="row"><button class="ghost" id="manual">Sisesta käsitsi</button><button class="ghost" id="gallery">Vali galeriist</button></div>
    <input type="file" accept="image/*" id="gfile" hidden>
    <div class="dash"></div>${totalsHtml()}
    <div class="row"><button class="ghost" id="all">Kõik tšekid (${receipts.length})</button></div>
    ${loaded ? '' : '<p class="note">Sünkroniseerin…</p>'}
    <div class="row"><button class="link" id="out">Logi välja (${esc(user.email)})</button></div>`);
  const pick = inp => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) readReceipt(f); };
  $('#file').onchange = e => pick(e.target);
  $('#gfile').onchange = e => pick(e.target);
  $('#gallery').onclick = () => $('#gfile').click();
  $('#manual').onclick = () => { draft = { store: '', date: today(), total: '', items: [], photo: null, note: '' }; go('review'); };
  $('#all').onclick = () => { openId = null; go('list'); };
  $('#out').onclick = () => signOut(auth);
}

/* ---------- photo → text ---------- */
async function loadBitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); }); }
}
function canvasOf(src, maxSide) {
  const w = src.width, h = src.height, k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
/** Grey + contrast stretch: thermal receipts are faint grey on grey, the reader wants black on white. */
function enhance(c) {
  const ctx = c.getContext('2d'), img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  const hist = new Uint32Array(256), n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = g; hist[g]++; }
  let lo = 0, hi = 255, acc = 0;
  while (lo < 255 && (acc += hist[lo]) < n * 0.02) lo++;
  acc = 0; while (hi > 0 && (acc += hist[hi]) < n * 0.08) hi--;
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const v = Math.max(0, Math.min(255, (d[i] - lo) * 255 / span)); d[i] = d[i + 1] = d[i + 2] = v; }
  ctx.putImageData(img, 0, 0);
  return c;
}
function jpegDataUrl(c) {
  let q = 0.6, url = c.toDataURL('image/jpeg', q);
  while (url.length > 700000 && q > 0.25) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
  return url;
}

let worker = null, onLog = () => {};
async function getWorker() {
  if (worker) return worker;
  const base = new URL('tess/', location.href).href;
  worker = await Tesseract.createWorker(['est', 'eng'], 1, {
    workerPath: base + 'worker.min.js', corePath: base + 'core/', langPath: base + 'lang', gzip: true,
    logger: m => onLog(m),
  });
  await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
  return worker;
}

async function readReceipt(file) {
  let bmp;
  try { bmp = await loadBitmap(file); } catch { toast('Pilti ei saanud avada'); return; }
  const photo = jpegDataUrl(canvasOf(bmp, 1100));
  draft = { store: '', date: today(), total: '', items: [], photo, note: '' };
  go('reading');
  onLog = m => {
    const bar = $('#bar'), st = $('#st');
    if (!bar || !st) return;
    const p = Math.round((m.progress || 0) * 100);
    if (m.status === 'recognizing text') { st.textContent = `Loen teksti… ${p}%`; bar.style.width = p + '%'; }
    else if (/load|download|initializ/i.test(m.status)) { st.textContent = 'Valmistan ette (esimesel korral laeb ~10 MB)…'; bar.style.width = Math.max(3, p / 4) + '%'; }
  };
  try {
    const w = await getWorker();
    const { data } = await w.recognize(enhance(canvasOf(bmp, 2400)));
    const lines = (data.lines || []).map(l => ({ text: l.text, x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 }));
    const p = parse(lines);
    const sum = p.items.reduce((s, it) => s + it.price, 0);
    const total = p.total ?? sum;
    draft.store = p.store; draft.date = p.date || today();
    draft.items = p.items.map(it => ({ name: it.name, price: money(it.price) }));
    draft.total = total ? money(total) : '';
    draft.note = !lines.length ? 'Teksti ei leitud. Pildista uuesti või sisesta käsitsi.'
      : !p.items.length ? 'Ridu ei õnnestunud lugeda. Kontrolli summat ja lisa read käsitsi.'
      : p.total == null ? 'Kogusummat ei leitud, kasutasin ridade summat.' : '';
  } catch (e) {
    console.error(e);
    draft.note = 'Teksti lugemine ebaõnnestus (esimesel korral on vaja internetti). Sisesta andmed käsitsi.';
  }
  if (view === 'reading') go('review');
}

function renderReading() {
  slip(`<div class="top"><span><i class="chip" style="background:${colorOf(user.uid)}"></i><b>${esc(myName())}</b></span></div>
    <img class="thumb" alt="Tšeki pilt" src="${esc(draft.photo)}">
    <div class="status"><span class="spin"></span><span id="st">Loen tšekki…</span></div><div class="bar"><i id="bar"></i></div>
    <div class="row"><button class="ghost" id="stop">Katkesta</button></div>`);
  $('#stop').onclick = () => { draft = null; go('home'); };
}

/* ---------- review ---------- */
function renderReview() {
  const d = draft;
  slip(`<div class="top"><span><i class="chip" style="background:${colorOf(user.uid)}"></i><b>${esc(myName())}</b> maksis</span><button class="ghost small" id="cancel">Loobu</button></div>
    ${d.photo ? `<img class="thumb" alt="Tšeki pilt" src="${esc(d.photo)}">` : ''}
    ${d.note ? `<p class="warn">${esc(d.note)}</p>` : ''}
    <label class="f">Pood<input id="store" value="${esc(d.store)}" maxlength="60" placeholder="nt Rimi"></label>
    <label class="f">Kuupäev</label><div class="datebox"><span id="dshow">${esc(showDate(d.date))}</span><input id="date" type="date" value="${esc(d.date)}" aria-label="Kuupäev"></div>
    <h2>Read</h2><table><tbody id="items"></tbody></table>
    <div class="row" style="margin-top:10px"><button class="ghost" id="addit">Lisa rida</button></div>
    <div class="dash"></div>
    <div class="tot"><span>KOKKU</span><span class="amt"><input id="total" inputmode="decimal" value="${esc(d.total)}" placeholder="0,00"> €</span></div>
    <p class="warn" id="mis" hidden></p>
    <div class="row"><button id="save">Salvesta</button></div>`);
  drawItems();
  $('#store').oninput = e => d.store = e.target.value;
  $('#date').onchange = e => { if (e.target.value) { d.date = e.target.value; $('#dshow').textContent = showDate(d.date); } };
  $('#total').oninput = e => { d.total = e.target.value; checkSum(); };
  $('#addit').onclick = () => { d.items.push({ name: '', price: '' }); drawItems(); $('#items tr:last-child input')?.focus(); };
  $('#cancel').onclick = () => { draft = null; go('home'); };
  $('#save').onclick = saveReceipt;
}
function drawItems() {
  const tb = $('#items'), d = draft;
  tb.innerHTML = d.items.length ? d.items.map((it, i) => `<tr><td><input data-k="name" data-i="${i}" value="${esc(it.name)}" placeholder="Toode"></td><td class="p"><input data-k="price" data-i="${i}" inputmode="decimal" value="${esc(it.price)}" placeholder="0,00"></td><td class="x"><button data-del="${i}" aria-label="Eemalda">×</button></td></tr>`).join('')
    : '<tr><td style="color:var(--mute)">Ridu pole. Piisab ka ainult kogusummast.</td></tr>';
  tb.querySelectorAll('input').forEach(inp => inp.oninput = () => { d.items[+inp.dataset.i][inp.dataset.k] = inp.value; checkSum(); });
  tb.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { d.items.splice(+b.dataset.del, 1); drawItems(); });
  checkSum();
}
function checkSum() {
  const el = $('#mis'); if (!el) return;
  const s = draft.items.reduce((a, it) => a + num(it.price), 0), diff = Math.abs(s - num(draft.total));
  el.hidden = !(draft.items.length && diff > 0.009);
  el.textContent = `Read kokku ${money(s)} €, kogusummast erinevus ${money(diff)} €. Võrdle pildiga.`;
}
function saveReceipt() {
  const d = draft, total = Math.round(num(d.total) * 100) / 100;
  const items = d.items.filter(it => String(it.name).trim() || num(it.price)).map(it => ({ name: String(it.name).trim(), price: Math.round(num(it.price) * 100) / 100 }));
  if (!total && !items.length) { toast('Sisesta vähemalt kogusumma'); return; }
  const ref = doc(collection(db, 'receipts'));
  const b = writeBatch(db);
  b.set(ref, { buyerUid: user.uid, buyer: myName(), store: d.store.trim(), date: d.date || today(), total, items, hasPhoto: !!d.photo, createdAt: Date.now() });
  if (d.photo) b.set(doc(db, 'photos', ref.id), { data: d.photo });
  // Saved on the phone right away; it reaches the other phone as soon as there is internet.
  b.commit().catch(e => { denied(e); toast('Salvestamine ebaõnnestus: ' + (e.code || 'viga')); });
  draft = null;
  toast(`Salvestatud ✓ ${money(total)} €`);
  go('home');
}

/* ---------- list + detail ---------- */
function renderList() {
  const r = openId && receipts.find(x => x.id === openId);
  if (r) return renderDetail(r);
  slip(`<div class="top"><h1 style="margin:0">Tšekid</h1><button class="ghost small" id="back">Tagasi</button></div>
    ${totalsHtml()}<div class="dash"></div>
    <div>${receipts.length ? receipts.map(x => `<button class="it" data-id="${esc(x.id)}"><span><i class="chip" style="background:${colorOf(x.buyerUid)}"></i>${esc(x.store || 'Tšekk')}</span><span class="amt">${money(num(x.total))} €</span><small>${esc(showDate(x.date))} · ${esc(nameOf(x))} · ${(x.items || []).length} rida</small></button>`).join('')
      : '<p class="sub">Tšekke veel pole.</p>'}</div>`);
  $('#back').onclick = () => go('home');
  app.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { openId = b.dataset.id; render(); window.scrollTo(0, 0); });
}
function renderDetail(r) {
  slip(`<div class="top"><span><i class="chip" style="background:${colorOf(r.buyerUid)}"></i><b>${esc(nameOf(r))}</b> maksis</span><button class="ghost small" id="back">Tagasi</button></div>
    <h1>${esc(r.store || 'Tšekk')}</h1><p class="sub mono">${esc(showDate(r.date))}</p>
    ${r.hasPhoto ? '<img class="thumb" id="ph" alt="Tšeki pilt" hidden>' : ''}
    <table><tbody>${(r.items || []).map(it => `<tr><td>${esc(it.name)}</td><td class="amt">${money(num(it.price))}</td></tr>`).join('')}</tbody></table>
    <div class="tot"><span>KOKKU</span><span class="amt">${money(num(r.total))} €</span></div>
    <div class="row"><button class="danger" id="del">Kustuta tšekk</button></div>`);
  $('#back').onclick = () => { openId = null; render(); };
  if (r.hasPhoto) getDoc(doc(db, 'photos', r.id)).then(s => {
    const src = s.exists() ? String(s.data().data || '') : '';
    const img = $('#ph');
    if (img && openId === r.id && src.startsWith('data:image/')) { img.src = src; img.hidden = false; }
  }).catch(() => {});
  $('#del').onclick = () => confirmBox('Kustutada see tšekk?', () => {
    const b = writeBatch(db);
    b.delete(doc(db, 'receipts', r.id)); b.delete(doc(db, 'photos', r.id));
    b.commit().catch(e => toast('Kustutamine ebaõnnestus: ' + (e.code || 'viga')));
    openId = null; toast('Kustutatud'); render();
  });
}
function confirmBox(text, yes) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="slip"><h2 style="margin-top:0">${esc(text)}</h2><div class="row"><button class="ghost" data-n>Jäta alles</button><button class="danger" data-y>Kustuta</button></div></div>`;
  document.body.append(m);
  m.querySelector('[data-n]').onclick = () => m.remove();
  m.querySelector('[data-y]').onclick = () => { m.remove(); yes(); };
}

start();
