import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, getDocFromServer, setDoc, updateDoc, deleteDoc, onSnapshot, query, orderBy, limit, writeBatch,
  terminate, clearIndexedDbPersistence,
} from 'firebase/firestore';
import { firebaseConfig } from './firebase-config.js';
import { parse, isoOf } from './parser.js';
import { readLines, initOcr } from './ocr.js';
import { qrSvg, codeFrom, scanFile, scanLive } from './qr.js';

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
const randomId = n => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(n)); return [...b].map(x => a[x % a.length]).join(''); };
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function toast(msg, ms = 2600) { toastEl.textContent = msg; toastEl.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.hidden = true, ms); }

// The household code is the key to the shared data. It is kept in two places on the phone.
const store = {
  get() { try { return localStorage.getItem('hid'); } catch { return null; } },
  set(v) { try { localStorage.setItem('hid', v); } catch {} try { document.cookie = `hid=${v};max-age=315360000;path=/;SameSite=Strict;Secure`; } catch {} },
  clear() { try { localStorage.removeItem('hid'); } catch {} try { document.cookie = 'hid=;max-age=0;path=/'; } catch {} },
  fromCookie() { const m = /(?:^|;\s*)hid=([A-Za-z0-9]+)/.exec(document.cookie); return m ? m[1] : null; },
};

let auth, db, user = null, hid = null, house = null;
let receipts = [], loaded = false, unsubs = [];
let view = 'loading', draft = null, openId = null, busy = false, stopScan = null, pendingCode = null;
let month = today().slice(0, 7);

const people = () => Object.entries(house?.people || {}).sort((a, b) => (a[1].added || 0) - (b[1].added || 0));
const myPid = () => house?.members?.[user?.uid];
const nameOfPid = pid => house?.people?.[pid]?.name || '?';
const PALETTE = ['#6d93ff', '#ffa14a', '#43c987', '#d070e0', '#ff5a4f', '#f2c94c', '#2dd4d4', '#f472b6'];
const colorOf = pid => {
  const c = house?.people?.[pid]?.color;
  if (c && /^#[0-9a-fA-F]{6}$/.test(c)) return c;
  return PALETTE[Math.max(0, people().findIndex(([id]) => id === pid)) % PALETTE.length];
};
const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
const inviteLink = () => new URL(`./#liitu=${hid}`, location.href).href;

// Every screen is a step in the browser history, so the phone's back button / swipe goes back one
// screen inside the app instead of leaving it. Start screens replace the history entry.
const ROOT = new Set(['loading', 'offline', 'noconfig', 'welcome', 'home', 'lost']);
function go(v, mode) {
  if (stopScan && v !== 'scan') { stopScan(); stopScan = null; }
  view = v;
  mode = mode || (ROOT.has(v) ? 'replace' : 'push');
  const st = { v, openId };
  try { mode === 'push' ? history.pushState(st, '') : history.replaceState(st, ''); } catch {}
  render(); window.scrollTo(0, 0);
}
/** In-app "Tagasi" buttons behave exactly like the phone's back gesture. */
function back() { if (history.state && !ROOT.has(history.state.v)) history.back(); else go(hid ? 'home' : 'welcome'); }
addEventListener('popstate', e => {
  if (stopScan) { stopScan(); stopScan = null; }
  let v = e.state?.v || (hid ? 'home' : 'welcome');
  if (hid && myPid() && ['welcome', 'create', 'scan', 'pick', 'lost'].includes(v)) {
    // a setup screen from before connecting: skip it (leaving the app if it was the first screen)
    if (view !== 'home') { view = 'home'; openId = null; try { history.replaceState({ v: 'home' }, ''); } catch {} render(); window.scrollTo(0, 0); }
    else history.back();
    return;
  }
  if (v === 'reading' || (v === 'review' && !draft)) v = 'home';
  if (v === 'pick' && !house) v = hid ? 'home' : 'welcome';
  if (['home', 'list', 'invite', 'stats', 'settings'].includes(v) && !myPid()) v = hid ? 'loading' : 'welcome';
  if (v !== 'review') draft = null;
  view = v; openId = e.state?.openId || null;
  render(); window.scrollTo(0, 0);
});
const slip = html => { app.innerHTML = `<div class="slip">${html}</div>`; };

function render() {
  const f = {
    loading: () => { app.innerHTML = '<div class="splash"><img src="icon-192.png" alt=""><b>Tšekkihaldur</b><span class="spin"></span></div>'; },
    offline: () => slip(`<h1>Tšekkihaldur</h1><p class="sub">Ei saa ühendust. Kontrolli internetti, rakendus proovib ise uuesti.</p>`),
    noconfig: () => slip(`<h1>Seadistamata</h1><p class="sub">Firebase'i andmed puuduvad failis <span class="mono">web/firebase-config.js</span>. Vaata README juhiseid.</p>`),
    welcome: renderWelcome, create: renderCreate, scan: renderScan, pick: renderPick, invite: renderInvite, lost: renderLost,
    home: renderHome, reading: renderReading, review: renderReview, list: renderList, stats: renderStats, settings: renderSettings,
  }[view];
  if (f) f();
}

/* ---------- start: anonymous account, no email, never signs out ---------- */
function start() {
  if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('PASTE')) { go('noconfig'); return; }
  const m = /liitu=([A-Za-z0-9]{20,40})/.exec(location.hash);
  if (m) { pendingCode = m[1]; history.replaceState(null, '', location.pathname + location.search); }
  navigator.storage?.persist?.().catch(() => {});   // ask the browser never to clear this app's data

  const fb = initializeApp(firebaseConfig);
  auth = getAuth(fb);
  try { db = initializeFirestore(fb, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
  catch { db = initializeFirestore(fb, {}); }

  onAuthStateChanged(auth, async u => {
    if (!u) {
      try { await signInAnonymously(auth); } catch { go('offline'); setTimeout(() => location.reload(), 15000); }
      return;
    }
    user = u;
    hid = store.get() || store.fromCookie();
    if (hid) store.set(hid);
    if (pendingCode && pendingCode !== hid) return openInvite(pendingCode);
    if (!hid) return go('welcome');
    listen();
  });
}

function stopListening() { unsubs.forEach(f => f()); unsubs = []; }

function listen() {
  stopListening();
  go('loading');
  unsubs.push(onSnapshot(doc(db, 'households', hid), { includeMetadataChanges: true }, s => {
    if (!s.exists() || s.data().deleted) {
      if (s.metadata.fromCache) return;
      stopListening(); store.clear(); hid = null; house = null; receipts = [];
      toast('Ühised andmed on kustutatud', 4000); go('welcome'); return;
    }
    house = s.data();
    if (!myPid()) { if (!s.metadata.fromCache) go('lost'); return; }
    if (['loading', 'lost', 'pick', 'welcome'].includes(view)) go('home');
    else if (['home', 'list', 'stats', 'settings'].includes(view)) render();
  }, e => { if (e.code === 'permission-denied') go('lost'); }));
  unsubs.push(onSnapshot(query(collection(db, 'households', hid, 'receipts'), orderBy('createdAt', 'desc'), limit(1000)), { includeMetadataChanges: true }, s => {
    receipts = s.docs.map(d => ({ id: d.id, ...d.data() }));
    loaded = !s.metadata.fromCache || loaded;
    if (!s.metadata.fromCache) checkMilk();
    if (['home', 'list', 'stats'].includes(view)) render();
  }, () => {}));
}

/* ---------- first time ---------- */
function renderWelcome() {
  slip(`<h1>Tšekkihaldur</h1><div style="height:14px"></div>
    <button id="new">Alusta uut</button>
    <div class="row"><button class="ghost" id="join">Mul on kutse – skanni QR</button></div>
    ${isIOS && !standalone() ? '<p class="note">iPhone\'is: lisa enne rakendus avakuvale (Jaga → Lisa avakuvale) ja ava see sealt, alles siis alusta või liitu.</p>' : ''}`);
  $('#new').onclick = () => go('create');
  $('#join').onclick = () => go('scan');
}

function renderCreate() {
  slip(`<h1>Mis su eesnimi on?</h1><p class="sub">Pärast saad teisele telefonile QR-koodi näidata.</p>
    <label class="f">Eesnimi<input id="nm" maxlength="24" autocomplete="given-name"></label>
    <div class="row"><button class="ghost" id="back">Tagasi</button><button id="ok">Edasi</button></div>`);
  $('#back').onclick = back;
  $('#ok').onclick = async () => {
    const name = $('#nm').value.trim();
    if (!name || busy) { if (!name) toast('Kirjuta eesnimi'); return; }
    busy = true;
    const newHid = randomId(24), pid = randomId(10);
    try {
      await setDoc(doc(db, 'households', newHid), { people: { [pid]: { name, added: Date.now() } }, members: { [user.uid]: pid }, created: Date.now() });
      hid = newHid; store.set(hid); listen(); go('home', 'replace'); go('invite', 'push');
    } catch (e) { toast('Ei õnnestunud: ' + (e.code || 'viga')); }
    busy = false;
  };
}

function renderScan() {
  slip(`<h1>Skanni QR-kood</h1><p class="sub">Teise inimese telefonis: Tšekkihaldur → „Ühenda telefon”.</p>
    <video id="vid" style="width:100%;border-radius:12px;background:#000;aspect-ratio:1;object-fit:cover"></video>
    <p class="warn" id="camerr" hidden></p>
    <div class="row"><label class="btn ghost" style="position:relative">Pildista kood<input type="file" accept="image/*" capture="environment" id="qrfile" style="position:absolute;inset:0;opacity:0"></label></div>
    <label class="f">…või kleebi kood / link<input id="code" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <div class="row"><button class="ghost" id="back">Tagasi</button><button id="go">Liitu</button></div>`);
  const found = text => { const c = codeFrom(text); if (c) openInvite(c); else toast('See pole Tšekkihalduri kood'); };
  scanLive($('#vid'), found).then(s => { stopScan = s; if (view !== 'scan') s(); })
    .catch(() => { const e = $('#camerr'); if (e) { e.hidden = false; e.textContent = 'Kaamerat ei saanud avada – vajuta „Pildista kood” või kleebi kood.'; } const v = $('#vid'); if (v) v.hidden = true; });
  $('#qrfile').onchange = async e => { const f = e.target.files[0]; if (!f) return; const t = await scanFile(f).catch(() => null); t ? found(t) : toast('Koodi ei leitud pildilt'); };
  $('#go').onclick = () => found($('#code').value);
  $('#back').onclick = back;
}

async function openInvite(code) {
  pendingCode = null;
  go('loading');
  try {
    const s = await getDocFromServer(doc(db, 'households', code));
    if (!s.exists()) { toast('Kutse koodi ei leitud'); return go(hid ? 'home' : 'welcome'); }
    house = s.data();
    if (house.members?.[user.uid]) { hid = code; store.set(hid); return listen(); }
    hid = code;
    go('pick');
  } catch (e) {
    toast(e.code === 'unavailable' ? 'Internet puudub' : 'Ei saanud kutset avada');
    hid = store.get();
    go(hid ? 'home' : 'welcome');
  }
}

function renderPick() {
  slip(`<h1>Kes sa oled?</h1><p class="sub">Vali oma nimi, kui oled varem liitunud, või lisa end uuena.</p>
    <div style="display:grid;gap:10px">${people().map(([pid, p]) => `<button data-pid="${esc(pid)}" style="background:${colorOf(pid)};color:#fff;min-height:64px;font-size:22px">${esc(p.name)}</button>`).join('')}</div>
    <div class="dash"></div>
    <label class="f">Olen uus – mu eesnimi<input id="nm" maxlength="24" autocomplete="given-name"></label>
    <div class="row"><button class="ghost" id="back">Tagasi</button><button id="ok">Liitu</button></div>`);
  const join = async (pid, name) => {
    if (busy) return; busy = true;
    const upd = { [`members.${user.uid}`]: pid };
    if (name) upd[`people.${pid}`] = { name, added: Date.now() };
    try { await updateDoc(doc(db, 'households', hid), upd); store.set(hid); listen(); toast('Ühendatud ✓'); }
    catch (e) { toast('Ei õnnestunud: ' + (e.code || 'viga')); }
    busy = false;
  };
  app.querySelectorAll('[data-pid]').forEach(b => b.onclick = () => join(b.dataset.pid));
  $('#ok').onclick = () => { const n = $('#nm').value.trim(); if (!n) return toast('Kirjuta eesnimi'); join(randomId(10), n); };
  $('#back').onclick = () => { hid = store.get(); back(); };
}

function renderInvite() {
  const link = inviteLink();
  slip(`<div class="top"><h1 style="margin:0">Ühenda telefon</h1><button class="ghost small" id="done">Valmis</button></div>
    <p class="sub">Teine inimene: ava Tšekkihaldur → „Mul on kutse – skanni QR” ja suuna kaamera siia.</p>
    <div style="background:#fff;padding:10px;border-radius:12px;max-width:320px;margin:0 auto">${qrSvg(link)}</div>
    <div class="row"><button class="ghost" id="share">Jaga linki</button><button class="ghost" id="copy">Kopeeri</button></div>
    <p class="note">Sama koodiga saab ka uuesti ühendada, kui telefon vahetub või rakendus kustub. Ära näita koodi võõrastele – see on teie andmete võti.</p>`);
  $('#done').onclick = back;
  $('#share').onclick = () => navigator.share ? navigator.share({ title: 'Tšekkihaldur', text: 'Liitu meie tšekkidega', url: link }).catch(() => {}) : toast('Jagamine pole siin toetatud – kopeeri');
  $('#copy').onclick = () => navigator.clipboard?.writeText(link).then(() => toast('Kopeeritud')).catch(() => toast(link, 8000));
}

function renderLost() {
  slip(`<h1>Ühendus kadus</h1><p class="sub">See telefon pole enam teie ühiste tšekkidega seotud (näiteks kustutati rakenduse andmed). Andmed on alles – lase teisel inimesel näidata QR-koodi ja vali oma nimi.</p>
    <button id="scan">Skanni QR uuesti</button>`);
  $('#scan').onclick = () => go('scan');
}

/* ---------- home ---------- */
const MONTHS = ['jaanuar', 'veebruar', 'märts', 'aprill', 'mai', 'juuni', 'juuli', 'august', 'september', 'oktoober', 'november', 'detsember'];
const monthName = m => { const [y, mm] = m.split('-').map(Number); return `${MONTHS[mm - 1]} ${y}`; };
const shiftMonth = (m, k) => { let [y, mm] = m.split('-').map(Number); mm += k; while (mm < 1) { mm += 12; y--; } while (mm > 12) { mm -= 12; y++; } return `${y}-${String(mm).padStart(2, '0')}`; };
function monthTotals() {
  const m = month, t = {};
  for (const [pid] of people()) t[pid] = 0;
  for (const r of receipts) if ((r.date || '').slice(0, 7) === m && r.pid in t) t[r.pid] += num(r.total);
  return t;
}
function totalsHtml() {
  const t = monthTotals();
  const count = receipts.filter(r => (r.date || '').slice(0, 7) === month).length;
  return `<div class="mnav"><button class="ghost small" data-mon="-1" aria-label="Eelmine kuu">‹</button><b>${esc(monthName(month))}</b><button class="ghost small" data-mon="1" aria-label="Järgmine kuu" ${month >= today().slice(0, 7) ? 'disabled' : ''}>›</button></div>
    <p class="note" style="margin:2px 0 10px;text-align:center">${count} tšekki</p>
    <div class="sum">${people().map(([pid, p]) => `<span><i class="chip" style="background:${colorOf(pid)}"></i>${esc(p.name)}</span><span class="amt">${money(t[pid] || 0)} €</span>`).join('')}</div>`;
}
function bindMonths() {
  app.querySelectorAll('[data-mon]').forEach(b => b.onclick = () => { month = shiftMonth(month, +b.dataset.mon); render(); });
}
function renderHome() {
  slip(`<div class="bar-top"><button class="icon-btn" id="set" aria-label="Seaded">${GEAR}</button></div>
    <label class="cam">${CAM}<b>Pildista tšekk</b><input type="file" accept="image/*" capture="environment" id="file"></label>
    <div class="row"><button class="ghost" id="manual">Sisesta käsitsi</button><button class="ghost" id="gallery">Vali galeriist</button></div>
    <input type="file" accept="image/*" id="gfile" hidden>
    ${backupDue() ? `<div class="remind"><span>${esc(backupText())}</span><div class="row" style="margin-top:8px"><button class="ghost small" id="later">Hiljem</button><button class="small" id="dobackup">Tee varukoopia</button></div></div>` : ''}
    <div class="dash"></div>${totalsHtml()}
    <div class="row"><button class="ghost" id="all">Kõik tšekid (${receipts.length})</button><button class="ghost" id="stats">Statistika</button></div>
    ${people().length < 2 ? '<p class="note">Teine inimene pole veel liitunud – Seaded → Ühenda telefon.</p>' : ''}
    ${loaded ? '' : '<p class="note">Sünkroniseerin…</p>'}`);
  const pick = inp => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) readReceipt(f); };
  $('#file').onchange = e => pick(e.target);
  $('#gfile').onchange = e => pick(e.target);
  $('#gallery').onclick = () => $('#gfile').click();
  $('#manual').onclick = () => { draft = { store: '', date: today(), total: '', items: [], photo: null, note: '', pid: myPid() }; go('review'); };
  $('#all').onclick = () => { openId = null; go('list'); };
  $('#stats').onclick = () => go('stats');
  $('#set').onclick = () => go('settings');
  if ($('#dobackup')) {
    $('#dobackup').onclick = () => downloadBackup().then(() => render());
    $('#later').onclick = () => { local.set('backupSnooze', Date.now() + DAY); render(); };
  }
  bindMonths();
  // Fetch the reading engine in the background so the first photo is quick.
  if (navigator.connection?.saveData !== true) setTimeout(() => initOcr().catch(() => {}), 1500);
}

/* ---------- settings ---------- */
function renderSettings() {
  const pid = myPid(), me = house.people[pid] || {};
  const cur = colorOf(pid);
  slip(`<div class="top"><h1 style="margin:0">Seaded</h1><button class="ghost small" id="back">Tagasi</button></div>
    <label class="f">Sinu nimi<input id="nm" maxlength="24" value="${esc(me.name || '')}"></label>
    <div class="row"><button class="ghost" id="savename">Salvesta nimi</button></div>
    <h2>Sinu värv</h2>
    <div class="swatches">${PALETTE.map(c => `<button data-col="${c}" class="${c === cur ? 'on' : ''}" style="background:${c}" aria-label="Värv ${c}"></button>`).join('')}</div>
    <h2>Telefonid</h2>
    <div class="sum">${people().map(([id, p]) => `<span><i class="chip" style="background:${colorOf(id)}"></i>${esc(p.name)}${id === pid ? ' (sina)' : ''}</span><span></span>`).join('')}</div>
    <div class="row"><button id="inv">Ühenda telefon (QR)</button></div>
    <p class="note">QR-koodiga saab liituda teine inimene või tagasi ühendada telefon, mis kaotas ühenduse.</p>
    <div class="dash"></div>
    <h2>Varukoopia</h2>
    <p class="sub">${esc(backupText(true))} Fail sisaldab kõiki tšekke, ridu, summasid ja nimesid, aga mitte pilte.</p>
    <div class="row"><button id="backup">Laadi alla</button><label class="btn ghost" style="position:relative">Taasta failist<input type="file" accept=".json,application/json" id="restore" style="position:absolute;inset:0;opacity:0"></label></div>
    <div class="dash"></div>
    <h2 style="color:var(--red)">Kustuta kõik</h2>
    <p class="sub">Kustutab jäädavalt kõik tšekid, pildid, nimed ja telefonide vahelise ühenduse – mõlemalt telefonilt.</p>
    <button class="danger" id="wipe">Kustuta kõik andmed</button>`);
  $('#wipe').onclick = confirmWipe;
  $('#backup').onclick = () => downloadBackup().then(() => render());
  $('#restore').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) restoreBackup(f); };
  $('#back').onclick = back;
  $('#inv').onclick = () => go('invite');
  $('#savename').onclick = async () => {
    const n = $('#nm').value.trim();
    if (!n) return toast('Kirjuta nimi');
    try { await updateDoc(doc(db, 'households', hid), { [`people.${pid}.name`]: n }); toast('Nimi salvestatud'); } catch (e) { toast('Ei õnnestunud: ' + (e.code || 'viga')); }
  };
  app.querySelectorAll('[data-col]').forEach(b => b.onclick = () => {
    app.querySelectorAll('[data-col]').forEach(x => x.classList.toggle('on', x === b));
    updateDoc(doc(db, 'households', hid), { [`people.${pid}.color`]: b.dataset.col }).catch(e => toast('Ei õnnestunud: ' + (e.code || 'viga')));
  });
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
function jpegDataUrl(c) {
  let q = 0.6, url = c.toDataURL('image/jpeg', q);
  while (url.length > 700000 && q > 0.25) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
  return url;
}

async function readReceipt(file) {
  // Show the photo the moment it's taken, then do the heavy work.
  draft = { store: '', date: today(), total: '', items: [], photo: null, preview: URL.createObjectURL(file), note: '', pid: myPid() };
  go('reading');
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 50)));
  let bmp;
  try { bmp = await loadBitmap(file); } catch { toast('Pilti ei saanud avada'); draft = null; back(); return; }
  if (!draft) return;
  draft.photo = jpegDataUrl(canvasOf(bmp, 1100));
  const onProgress = p => {
    const st = $('#st'), bar = $('#bar');
    if (view !== 'reading' || !st) return;
    if (p < 1 && p > 0) { st.textContent = `Laen lugemismootorit… ${Math.round(p * 100)}% (ainult esimesel korral)`; bar.style.width = Math.round(p * 100) + '%'; }
    else { st.textContent = 'Loen tšekki…'; bar.style.width = '100%'; }
  };
  try {
    const lines = await readLines(canvasOf(bmp, 2000), onProgress);
    fillDraft(lines);
  } catch (e) {
    console.error(e);
    draft.note = 'Teksti lugemine ebaõnnestus (esimesel korral on vaja internetti). Sisesta andmed käsitsi.';
  }
  if (view === 'reading') go('review', 'replace');
}

function fillDraft(lines, fallbackDate = today()) {
  const p = parse(lines);
  const sum = p.items.reduce((s, it) => s + (it.price ?? 0), 0);
  const total = p.total ?? sum;
  draft.store = p.store; draft.date = p.date || fallbackDate;
  draft.items = p.items.map(it => ({ name: it.name, price: it.price == null ? '' : money(it.price), guess: it.guessed, qty: String(it.qty || 1) }));
  draft.total = total ? money(total) : '';
  const missing = p.items.filter(it => it.price == null).length, guessed = p.items.filter(it => it.guessed).length;
  draft.note = !lines.length ? 'Teksti ei leitud. Pildista uuesti või sisesta käsitsi.'
    : !p.items.length ? 'Ridu ei õnnestunud lugeda. Kontrolli summat ja lisa read käsitsi.'
    : [p.total == null ? 'Kogusummat ei leitud, kasutasin ridade summat.' : '',
       guessed ? `${guessed} rea hind oli loetamatu ja tuletati (sama toode / kogusumma järgi) – oranžid, kontrolli.` : '',
       missing ? `${missing} rea hinda ei õnnestunud kindlalt lugeda – lisa see käsitsi või jäta tühjaks.` : ''].filter(Boolean).join(' ');
}

function renderReading() {
  slip(`<div class="top"><span><i class="chip" style="background:${colorOf(myPid())}"></i><b>${esc(nameOfPid(myPid()))}</b></span></div>
    <div class="scanbox"><img alt="Tšeki pilt" src="${esc(draft.preview || draft.photo || '')}"></div>
    <div class="status"><span class="spin"></span><span id="st">Loen tšekki…</span></div><div class="bar"><i id="bar"></i></div>
    <div class="row"><button class="ghost" id="stop">Katkesta</button></div>`);
  $('#stop').onclick = () => { draft = null; back(); };
}

/* ---------- review ---------- */
function renderReview() {
  const d = draft;
  d.pid = d.pid || myPid();
  const img = d.photo || d.preview;
  slip(`<div class="top"><h2 style="margin:0">${d.editId ? 'Muuda tšekki' : 'Kontrolli'}</h2><button class="ghost small" id="cancel">Loobu</button></div>
    ${img ? `<img class="thumb" alt="Tšeki pilt" src="${esc(img)}">` : ''}
    <label class="f">Maksis</label><div class="payer">${people().map(([pid, p]) => `<button data-payer="${esc(pid)}" class="${pid === d.pid ? 'on' : 'ghost'}" style="${pid === d.pid ? `background:${colorOf(pid)}` : ''}">${esc(p.name)}</button>`).join('')}</div>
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
  app.querySelectorAll('[data-payer]').forEach(b => b.onclick = () => {
    d.pid = b.dataset.payer;
    app.querySelectorAll('[data-payer]').forEach(x => { const on = x.dataset.payer === d.pid; x.className = on ? 'on' : 'ghost'; x.style.background = on ? colorOf(x.dataset.payer) : ''; });
  });
  $('#store').oninput = e => d.store = e.target.value;
  $('#date').onchange = e => { if (e.target.value) { d.date = e.target.value; $('#dshow').textContent = showDate(d.date); } };
  $('#total').oninput = e => { d.total = e.target.value; checkSum(); };
  $('#addit').onclick = () => { d.items.push({ name: '', price: '', qty: '1' }); drawItems(); $('#items tr:last-child input')?.focus(); };
  $('#cancel').onclick = () => { draft = null; back(); };
  $('#save').onclick = saveReceipt;
}
function drawItems() {
  const tb = $('#items'), d = draft;
  tb.innerHTML = d.items.length ? d.items.map((it, i) => `<tr><td><input data-k="name" data-i="${i}" value="${esc(it.name)}" placeholder="Toode"></td><td class="q"><input data-k="qty" data-i="${i}" inputmode="numeric" value="${esc(it.qty || '1')}" aria-label="Kogus (tk)"></td><td class="p"><input data-k="price" data-i="${i}" inputmode="decimal" value="${esc(it.price)}" placeholder="?" class="${it.guess ? 'guess' : ''}"></td><td class="x"><button data-del="${i}" aria-label="Eemalda">×</button></td></tr>`).join('')
    : '<tr><td style="color:var(--mute)">Ridu pole. Piisab ka ainult kogusummast.</td></tr>';
  tb.querySelectorAll('input').forEach(inp => inp.oninput = () => {
    const it = d.items[+inp.dataset.i]; it[inp.dataset.k] = inp.value;
    if (inp.dataset.k === 'price' && it.guess) { it.guess = false; inp.classList.remove('guess'); }
    checkSum();
  });
  tb.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { d.items.splice(+b.dataset.del, 1); drawItems(); });
  checkSum();
}
function checkSum() {
  const el = $('#mis'); if (!el) return;
  const s = draft.items.reduce((a, it) => a + num(it.price), 0), diff = Math.abs(s - num(draft.total));
  el.hidden = !(draft.items.length && diff > 0.009);
  const empty = draft.items.filter(it => String(it.price).trim() === '').length;
  el.textContent = `Read kokku ${money(s)} €, kogusummast erinevus ${money(diff)} €.` + (empty ? ` ${empty} rida on ilma hinnata.` : ' Võrdle pildiga.');
}
function saveReceipt() {
  const d = draft, total = Math.round(num(d.total) * 100) / 100;
  const items = d.items.filter(it => String(it.name).trim() || num(it.price))
    .map(it => ({ name: String(it.name).trim(), price: String(it.price).trim() === '' ? null : Math.round(num(it.price) * 100) / 100, qty: Math.min(99, Math.max(1, parseInt(it.qty, 10) || 1)) }));
  if (!total && !items.length) { toast('Sisesta vähemalt kogusumma'); return; }
  const ref = d.editId ? doc(db, 'households', hid, 'receipts', d.editId) : doc(collection(db, 'households', hid, 'receipts'));
  const b = writeBatch(db);
  const rec = { pid: d.pid || myPid(), by: d.by || user.uid, store: d.store.trim(), date: d.date || today(), total, items, hasPhoto: !!d.photo, createdAt: d.createdAt || Date.now(), qtyChecked: true };
  if (d.editId) { rec.editedAt = Date.now(); rec.editedBy = user.uid; }
  b.set(ref, rec);
  if (d.photo && d.photoChanged !== false) b.set(doc(db, 'households', hid, 'photos', ref.id), { data: d.photo });
  // Saved on the phone right away; reaches the other phone as soon as there is internet.
  b.commit().catch(e => toast('Salvestamine ebaõnnestus: ' + (e.code || 'viga')));
  draft = null;
  toast(`${d.editId ? 'Muudetud' : 'Salvestatud'} ✓ ${money(total)} €`);
  month = (d.date || today()).slice(0, 7);
  back();
}

/* ---------- list + detail ---------- */
function renderList() {
  const r = openId && receipts.find(x => x.id === openId);
  if (r) return renderDetail(r);
  slip(`<div class="top"><h1 style="margin:0">Tšekid</h1><button class="ghost small" id="back">Tagasi</button></div>
    ${totalsHtml()}<div class="dash"></div>
    <div>${receipts.length ? receipts.map(x => `<button class="it" data-id="${esc(x.id)}"><span><i class="chip" style="background:${colorOf(x.pid)}"></i>${esc(x.store || 'Tšekk')}</span><span class="amt">${money(num(x.total))} €</span><small>${esc(showDate(x.date))} · ${esc(nameOfPid(x.pid))} · ${(x.items || []).length} rida</small></button>`).join('')
      : '<p class="sub">Tšekke veel pole.</p>'}</div>`);
  bindMonths();
  $('#back').onclick = back;
  app.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { openId = b.dataset.id; go('list', 'push'); });
}
function renderDetail(r) {
  slip(`<div class="top"><span><i class="chip" style="background:${colorOf(r.pid)}"></i><b>${esc(nameOfPid(r.pid))}</b> maksis</span><span style="display:flex;gap:8px">${r.hasPhoto ? '<button class="ghost small" id="rescan" aria-label="Loe pildilt uuesti">↻ Loe uuesti</button>' : ''}<button class="ghost small" id="back">Tagasi</button></span></div>
    <h1>${esc(r.store || 'Tšekk')}</h1><p class="sub mono">${esc(showDate(r.date))}</p>
    ${r.hasPhoto ? '<img class="thumb" id="ph" alt="Tšeki pilt" hidden>' : ''}
    <table><tbody>${(r.items || []).map(it => `<tr><td>${(it.qty || 1) > 1 ? `<b>${it.qty}×</b> ` : ''}${esc(it.name)}</td><td class="amt">${it.price == null ? '–' : money(num(it.price))}</td></tr>`).join('')}</tbody></table>
    <div class="tot"><span>KOKKU</span><span class="amt">${money(num(r.total))} €</span></div>
    <div class="row"><button id="edit">Muuda</button><button class="danger" id="del">Kustuta</button></div>`);
  $('#back').onclick = back;
  if (r.hasPhoto) $('#rescan').onclick = () => rescan(r);
  $('#edit').onclick = async () => {
    let photo = null;
    if (r.hasPhoto) { try { const s = await getDoc(doc(db, 'households', hid, 'photos', r.id)); photo = s.exists() ? String(s.data().data || '') : null; } catch {} }
    draft = {
      editId: r.id, pid: r.pid, by: r.by, createdAt: r.createdAt, store: r.store || '', date: r.date || today(),
      total: money(num(r.total)), items: (r.items || []).map(it => ({ name: it.name, price: it.price == null ? '' : money(num(it.price)), qty: String(it.qty || 1) })),
      photo: photo && photo.startsWith('data:image/') ? photo : null, photoChanged: false, note: '',
    };
    go('review');
  };
  if (r.hasPhoto) getDoc(doc(db, 'households', hid, 'photos', r.id)).then(s => {
    const src = s.exists() ? String(s.data().data || '') : '';
    const img = $('#ph');
    if (img && openId === r.id && src.startsWith('data:image/')) { img.src = src; img.hidden = false; }
  }).catch(() => {});
  $('#del').onclick = () => confirmBox('Kustutada see tšekk?', () => {
    const b = writeBatch(db);
    b.delete(doc(db, 'households', hid, 'receipts', r.id)); b.delete(doc(db, 'households', hid, 'photos', r.id));
    b.commit().catch(e => toast('Kustutamine ebaõnnestus: ' + (e.code || 'viga')));
    toast('Kustutatud'); back();
  });
}


/* ---------- milk ---------- */
// "Piim", "PIIM 2.5% FARMI 1L", "Eesti piim FARM MILK", "täispiim", "kohvipiim" – but not "Juust … FARM MILK" or "piimašokolaad".
const isMilk = name => /piim(?![a-zõäöüšž])/i.test(String(name || '')) && !/juust|jäätis|šokol|sokol|kohvikoor/i.test(String(name || ''));
const MILK_STEP = 20;   // packs
function milkStats(rs = receipts) {
  let packs = 0, sum = 0;
  for (const r of rs) for (const it of r.items || []) if (isMilk(it.name)) { packs += Math.max(1, +it.qty || 1); if (it.price != null) sum += num(it.price); }
  return { packs, sum: Math.round(sum * 100) / 100 };
}
const MILK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 2h8v3l2 3v14H6V8l2-3z"/><path d="M6 8h12"/><path d="M9 13h6v5H9z"/></svg>';

/** Every 20 packs of milk, both phones celebrate once (each phone remembers which milestones it has shown). */
function checkMilk() {
  const level = Math.floor(milkStats().packs / MILK_STEP);
  let seen = -1;
  try { seen = localStorage.getItem('milkPacks-' + hid); seen = seen == null ? -1 : +seen; } catch {}
  try { localStorage.setItem('milkPacks-' + hid, String(level)); } catch {}
  if (seen >= 0 && level > seen && level > 0) milkParty(level * MILK_STEP);
}

function milkParty(amount) {
  const box = document.createElement('div');
  box.className = 'milkparty';
  const drops = Array.from({ length: 36 }, () => {
    const x = Math.random() * 100, d = 1.6 + Math.random() * 1.6, delay = Math.random() * 0.9, sz = 10 + Math.random() * 16;
    return `<i style="left:${x}%;width:${sz}px;height:${sz * 1.3}px;animation-duration:${d}s;animation-delay:${delay}s"></i>`;
  }).join('');
  box.innerHTML = drops;
  document.body.append(box);
  const close = () => box.remove();
  box.onclick = close;
  setTimeout(close, 4200);
}

let backfill = null;   // { done, total } while running
const needsQty = r => !r.qtyChecked && (r.items || []).some(it => isMilk(it.name));
async function backfillMilkQty() {
  if (backfill) return;
  const todo = receipts.filter(needsQty);
  if (!todo.length) return;
  backfill = { done: 0, total: todo.length };
  const prog = () => { const el = $('#milkprog'); if (el) el.textContent = `Loen vanadelt tšekkidelt piimapakke… ${backfill.done}/${backfill.total}`; };
  prog();
  for (const r of todo) {
    const items = (r.items || []).map(it => ({ ...it, qty: it.qty || 1 }));
    if (r.hasPhoto) {
      try {
        const ps = await getDoc(doc(db, 'households', hid, 'photos', r.id));
        const src = ps.exists() ? String(ps.data().data || '') : '';
        if (src.startsWith('data:image/')) {
          const img = new Image(); img.src = src; await img.decode();
          const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
          c.getContext('2d').drawImage(img, 0, 0);
          const found = parse(await readLines(c)).items.filter(x => isMilk(x.name) && x.price != null);
          for (const it of items) {
            if (!isMilk(it.name) || it.price == null) continue;
            const k = found.findIndex(x => Math.abs(x.price - num(it.price)) < 0.011);
            if (k >= 0) { it.qty = found[k].qty || 1; found.splice(k, 1); }
          }
        }
      } catch (e) { console.warn('backfill', r.id, e); }
    }
    try { await updateDoc(doc(db, 'households', hid, 'receipts', r.id), { items, qtyChecked: true }); } catch (e) { console.warn(e); }
    backfill.done++; prog();
  }
  backfill = null;
  // quantities found in old receipts are history, not a new milestone: take the new level silently
  try { localStorage.setItem('milkPacks-' + hid, String(Math.floor(milkStats().packs / MILK_STEP))); } catch {}
  if (view === 'stats') render();
}

/* ---------- statistics ---------- */
let statsPeriod = 'm1';
const PERIODS = [['m1', 'See kuu'], ['m3', '3 kuud'], ['y', 'Aasta'], ['all', 'Kokku']];
const MON_SHORT = ['jaan', 'veebr', 'märts', 'apr', 'mai', 'juuni', 'juuli', 'aug', 'sept', 'okt', 'nov', 'dets'];
const eur = n => `${money(n)} €`;

function periodRange(p) {
  const cur = today().slice(0, 7);
  if (p === 'm1') return { from: cur + '-01', months: [cur] };
  const back = p === 'm3' ? 2 : p === 'y' ? 11 : null;
  if (back != null) { const months = []; for (let k = back; k >= 0; k--) months.push(shiftMonth(cur, -k)); return { from: months[0] + '-01', months }; }
  const first = receipts.reduce((m, r) => (r.date && r.date.slice(0, 7) < m ? r.date.slice(0, 7) : m), cur);
  const months = []; for (let m = first; m <= cur; m = shiftMonth(m, 1)) months.push(m);
  return { from: '0000', months: months.slice(-24) };
}

function renderStats() {
  const { from, months } = periodRange(statsPeriod);
  const to = today();
  const rs = receipts.filter(r => r.date && r.date >= from && r.date <= to);
  const ppl = people();
  const total = rs.reduce((a, r) => a + num(r.total), 0);
  const per = Object.fromEntries(ppl.map(([pid]) => [pid, { sum: 0, n: 0 }]));
  for (const r of rs) { if (per[r.pid]) { per[r.pid].sum += num(r.total); per[r.pid].n++; } }

  // bars over time: days for one month, months otherwise
  let buckets;
  if (statsPeriod === 'm1') {
    const [y, m] = months[0].split('-').map(Number), days = new Date(y, m, 0).getDate();
    buckets = Array.from({ length: days }, (_, i) => ({ key: `${months[0]}-${String(i + 1).padStart(2, '0')}`, label: i % 5 === 0 || i === days - 1 ? String(i + 1) : '' }));
  } else buckets = months.map(m => ({ key: m, label: MON_SHORT[+m.slice(5) - 1] }));
  const keyLen = statsPeriod === 'm1' ? 10 : 7;
  for (const b of buckets) { b.by = {}; b.sum = 0; }
  const bIndex = Object.fromEntries(buckets.map((b, i) => [b.key, i]));
  for (const r of rs) { const b = buckets[bIndex[r.date.slice(0, keyLen)]]; if (b) { b.by[r.pid] = (b.by[r.pid] || 0) + num(r.total); b.sum += num(r.total); } }
  const maxB = Math.max(1, ...buckets.map(b => b.sum));

  // shops and products
  const shops = {}, prods = {};
  for (const r of rs) {
    const k = (r.store || 'Tundmatu').trim() || 'Tundmatu';
    (shops[k] = shops[k] || { n: 0, sum: 0 }).n++; shops[k].sum += num(r.total);
    for (const it of r.items || []) {
      const name = String(it.name || '').trim(); if (!name || num(it.price) <= 0) continue;
      const key = name.toLowerCase();
      (prods[key] = prods[key] || { name, n: 0, sum: 0 }).n++; prods[key].sum += num(it.price);
    }
  }
  const topShops = Object.entries(shops).sort((a, b) => b[1].sum - a[1].sum).slice(0, 8);
  const topProds = Object.values(prods).sort((a, b) => b.sum - a.sum).slice(0, 10);

  const periodLabel = statsPeriod === 'm1' ? monthName(months[0]) : statsPeriod === 'all' ? 'kogu aeg' : `${monthName(months[0])} – ${monthName(months[months.length - 1])}`;
  slip(`<div class="top"><h1 style="margin:0">Statistika</h1><button class="ghost small" id="back">Tagasi</button></div>
    <div class="tabs">${PERIODS.map(([k, l]) => `<button data-per="${k}" class="${k === statsPeriod ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="note" style="text-align:center;margin:8px 0 0;text-transform:capitalize">${esc(periodLabel)}</p>

    <div class="kpis">
      <div><span>Kokku</span><b class="amt">${eur(total)}</b></div>
      <div><span>Tšekke</span><b>${rs.length}</b></div>
      <div><span>Keskmine tšekk</span><b class="amt">${eur(rs.length ? total / rs.length : 0)}</b></div>
    </div>

    <h2>Kes maksis</h2>
    ${ppl.map(([pid, p]) => { const v = per[pid], pct = total ? v.sum / total * 100 : 0; return `
      <div class="share"><div class="share-h"><span><i class="chip" style="background:${colorOf(pid)}"></i>${esc(p.name)}</span><span class="amt">${eur(v.sum)} · ${Math.round(pct)}%</span></div>
      <div class="track"><i style="width:${pct.toFixed(1)}%;background:${colorOf(pid)}"></i></div><small>${v.n} tšekki</small></div>`; }).join('')}

    <h2>${statsPeriod === 'm1' ? 'Päevade kaupa' : 'Kuude kaupa'}</h2>
    <div class="chart" style="--n:${buckets.length}">
      ${buckets.map(b => `<div class="col" title="${esc(b.key)}: ${eur(b.sum)}"><div class="stack" style="height:${(b.sum / maxB * 100).toFixed(1)}%">${ppl.map(([pid]) => b.by[pid] ? `<i style="flex:${b.by[pid]};background:${colorOf(pid)}"></i>` : '').join('')}</div><span>${esc(b.label)}</span></div>`).join('')}
    </div>
    <p class="note" style="margin-top:4px">Kõrgeim: ${eur(maxB === 1 && !total ? 0 : maxB)}</p>

    ${(() => {
      const all = milkStats(), per = milkStats(rs);
      const left = MILK_STEP - (all.packs % MILK_STEP);
      const pct = (all.packs % MILK_STEP) / MILK_STEP * 100;
      const waiting = receipts.filter(needsQty).length;
      return `<h2>Piim</h2><div class="milkbox">
        <div class="milkhead">${MILK_SVG}<div><b>${per.packs} pakki</b><span>${eur(per.sum)} · ${esc(statsPeriod === 'all' ? 'kogu aeg' : 'see periood')}</span></div></div>
        <div class="track"><i style="width:${pct.toFixed(1)}%;background:#f1f1ee"></i></div>
        <small>Kokku kogu aeg ${all.packs} pakki (${eur(all.sum)}) · järgmise ${MILK_STEP} pakini veel ${left}</small>
        <p class="note" id="milkprog" style="margin:6px 0 0">${backfill ? `Loen vanadelt tšekkidelt piimapakke… ${backfill.done}/${backfill.total}` : waiting ? `${waiting} vana tšeki pakiarv on veel lugemata…` : ''}</p></div>`;
    })()}

    <h2>Poed</h2>
    ${topShops.length ? `<table class="tbl"><thead><tr><th>Pood</th><th>Korda</th><th>Summa</th></tr></thead><tbody>${topShops.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.n}</td><td class="amt">${eur(v.sum)}</td></tr>`).join('')}</tbody></table>` : '<p class="sub">Andmeid pole.</p>'}

    <h2>Enim raha läks</h2>
    ${topProds.length ? `<table class="tbl"><thead><tr><th>Toode</th><th>Korda</th><th>Summa</th></tr></thead><tbody>${topProds.map(v => `<tr><td>${esc(v.name)}</td><td class="n">${v.n}</td><td class="amt">${eur(v.sum)}</td></tr>`).join('')}</tbody></table>` : '<p class="sub">Ridadega tšekke pole.</p>'}`);
  $('#back').onclick = back;
  app.querySelectorAll('[data-per]').forEach(b => b.onclick = () => { statsPeriod = b.dataset.per; render(); });
  if (receipts.some(needsQty)) setTimeout(() => backfillMilkQty(), 300);
}


/* ---------- backup (receipts without photos) ---------- */
const DAY = 86400000;
const local = {
  get(k) { try { return +localStorage.getItem(k) || 0; } catch { return 0; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch {} },
};
function backupDue() {
  if (!receipts.length) return false;
  const now = Date.now();
  if (!local.get('firstSeen')) local.set('firstSeen', now);
  if (local.get('backupSnooze') > now) return false;
  return now - (local.get('lastBackup') || local.get('firstSeen')) >= 3 * DAY;
}
function backupText(long) {
  const t = local.get('lastBackup');
  if (!t) return long ? 'Varukoopiat pole sellest telefonist veel tehtud.' : 'Sa pole veel varukoopiat teinud. Tee see, et tšekid oleksid ka oma failis alles.';
  const days = Math.floor((Date.now() - t) / DAY);
  const when = days === 0 ? 'täna' : days === 1 ? 'eile' : `${days} päeva tagasi`;
  return long ? `Viimane varukoopia: ${when} (${new Date(t).toLocaleDateString('et-EE')}).` : `Viimane varukoopia tehti ${when}. Aeg teha uus.`;
}

async function downloadBackup() {
  const data = {
    app: 'tsekkihaldur', version: 1, exported: new Date().toISOString(),
    people: Object.fromEntries(people().map(([pid, p]) => [pid, { name: p.name, color: p.color || null }])),
    receipts: receipts.map(r => ({ id: r.id, pid: r.pid, payer: nameOfPid(r.pid), store: r.store || '', date: r.date || '', total: num(r.total), items: (r.items || []).map(it => ({ name: it.name, price: it.price ?? null, qty: it.qty || 1 })), createdAt: r.createdAt || null })),
  };
  const name = `tsekkihaldur-varukoopia-${today()}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  let ok = false;
  // iPhone home-screen apps can't download directly: use the share sheet ("Save to Files").
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); ok = true; } catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!ok) {
    const url = URL.createObjectURL(file), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  local.set('lastBackup', Date.now()); local.set('backupSnooze', 0);
  toast(`Varukoopia: ${receipts.length} tšekki`);
}

async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('See pole Tšekkihalduri varukoopia'); }
  if (!data || data.app !== 'tsekkihaldur' || !Array.isArray(data.receipts)) return toast('See pole Tšekkihalduri varukoopia');
  const have = new Set(receipts.map(r => r.id));
  const fresh = data.receipts.filter(r => r && typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.id) && !have.has(r.id));
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="slip"><h2 style="margin-top:0">Taasta varukoopia</h2>
    <p>Failis on ${data.receipts.length} tšekki${data.exported ? ` (${esc(new Date(data.exported).toLocaleDateString('et-EE'))})` : ''}.</p>
    <p><b>${fresh.length}</b> neist lisatakse, ${data.receipts.length - fresh.length} on juba olemas ja jäävad puutumata. Pilte varukoopias pole.</p>
    <div class="row"><button class="ghost" data-n>Loobu</button><button data-y ${fresh.length ? '' : 'disabled'}>Taasta</button></div></div>`;
  document.body.append(m);
  m.querySelector('[data-n]').onclick = () => m.remove();
  m.querySelector('[data-y]').onclick = async () => {
    m.querySelector('[data-y]').disabled = true; m.querySelector('[data-y]').textContent = 'Taastan…';
    try {
      // match people: same id → same name → add as a new name
      const pidMap = {}, newPeople = {};
      const byName = Object.fromEntries(people().map(([pid, p]) => [p.name.toLowerCase(), pid]));
      for (const [pid, p] of Object.entries(data.people || {})) {
        if (house.people[pid]) pidMap[pid] = pid;
        else if (byName[String(p.name || '').toLowerCase()]) pidMap[pid] = byName[String(p.name).toLowerCase()];
        else if (/^[A-Za-z0-9]{4,20}$/.test(pid) && p.name) { pidMap[pid] = pid; newPeople[`people.${pid}`] = { name: String(p.name).slice(0, 24), added: Date.now() }; }
      }
      if (Object.keys(newPeople).length) await updateDoc(doc(db, 'households', hid), newPeople);
      let b = writeBatch(db), n = 0;
      for (const r of fresh) {
        const pid = pidMap[r.pid] || myPid();
        b.set(doc(db, 'households', hid, 'receipts', r.id), {
          pid, by: user.uid, store: String(r.store || '').slice(0, 60), date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : today(),
          total: Math.round(num(r.total) * 100) / 100,
          items: (Array.isArray(r.items) ? r.items : []).slice(0, 200).map(it => ({ name: String(it?.name || '').slice(0, 80), price: it?.price == null ? null : Math.round(num(it.price) * 100) / 100, qty: Math.min(99, Math.max(1, parseInt(it?.qty, 10) || 1)) })),
          qtyChecked: (r.items || []).some(it => it && it.qty != null), hasPhoto: false, createdAt: +r.createdAt || Date.now(), restoredAt: Date.now(),
        });
        if (++n === 400) { await b.commit(); b = writeBatch(db); n = 0; }
      }
      if (n) await b.commit();
      m.remove(); toast(`Taastatud ${fresh.length} tšekki ✓`);
    } catch (e) { m.remove(); toast('Taastamine ebaõnnestus: ' + (e.code || e.message || 'viga'), 5000); }
  };
}

function confirmWipe() {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="slip"><h2 style="margin-top:0;color:var(--red)">⚠ Hoiatus</h2>
    <p>See kustutab <b>jäädavalt</b>:</p>
    <ul style="margin:0 0 10px;padding-left:20px;line-height:1.7"><li>kõik ${receipts.length} tšekki ja nende pildid</li><li>kõigi nimed ja värvid</li><li>ühenduse teise telefoniga – ka tema rakendus läheb tühjaks</li></ul>
    <p>Seda ei saa tagasi võtta. Kinnitamiseks kirjuta <b>KUSTUTA</b>.</p>
    <input id="wipeword" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="KUSTUTA">
    <div class="row"><button class="ghost" data-n>Loobu</button><button class="danger" data-y disabled>Kustuta kõik</button></div></div>`;
  document.body.append(m);
  const yes = m.querySelector('[data-y]'), inp = m.querySelector('#wipeword');
  inp.oninput = () => { yes.disabled = inp.value.trim().toUpperCase() !== 'KUSTUTA'; };
  m.querySelector('[data-n]').onclick = () => m.remove();
  yes.onclick = async () => { yes.disabled = true; yes.textContent = 'Kustutan…'; await wipeAll(); };
}

async function wipeAll() {
  try {
    // 1. every receipt and photo (as a member we're allowed to)
    for (const name of ['receipts', 'photos']) {
      const snap = await getDocs(collection(db, 'households', hid, name));
      let b = writeBatch(db), n = 0;
      for (const d of snap.docs) { b.delete(d.ref); if (++n === 400) { await b.commit(); b = writeBatch(db); n = 0; } }
      if (n) await b.commit();
    }
    stopListening();
    // 2. the household itself: names + who is connected
    try { await deleteDoc(doc(db, 'households', hid)); }
    catch { await setDoc(doc(db, 'households', hid), { deleted: true, members: {}, people: {}, created: 0 }); }
  } catch (e) {
    toast('Kustutamine ebaõnnestus: ' + (e.code || 'viga') + '. Kontrolli internetti ja proovi uuesti.', 6000);
    document.querySelector('.modal')?.remove();
    return;
  }
  // 3. this phone: forget the code, the cached data and the anonymous account
  store.clear();
  try { await auth.currentUser?.delete(); } catch {}
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch {}
  location.replace(location.pathname);
}

/** Read a saved receipt's photo again with the current reader and open the result for checking (same receipt, same payer). */
async function rescan(r) {
  let photo = null;
  try { const s = await getDoc(doc(db, 'households', hid, 'photos', r.id)); photo = s.exists() ? String(s.data().data || '') : null; } catch {}
  if (!photo || !photo.startsWith('data:image/')) return toast('Pilti ei leitud');
  draft = { editId: r.id, pid: r.pid, by: r.by, createdAt: r.createdAt, store: '', date: r.date || today(), total: '', items: [], photo, preview: photo, photoChanged: false, note: '' };
  go('reading');
  const onProgress = p => {
    const st = $('#st'), bar = $('#bar');
    if (view !== 'reading' || !st) return;
    if (p < 1 && p > 0) { st.textContent = `Laen lugemismootorit… ${Math.round(p * 100)}%`; bar.style.width = Math.round(p * 100) + '%'; }
    else { st.textContent = 'Loen tšekki…'; bar.style.width = '100%'; }
  };
  try {
    const img = new Image(); img.src = photo; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    fillDraft(await readLines(c, onProgress), r.date || today());
  } catch (e) { console.error(e); draft.note = 'Uuesti lugemine ebaõnnestus.'; }
  if (view === 'reading') go('review', 'replace');
}

function confirmBox(text, yes) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div class="slip"><h2 style="margin-top:0">${esc(text)}</h2><div class="row"><button class="ghost" data-n>Jäta alles</button><button class="danger" data-y>Kustuta</button></div></div>`;
  document.body.append(m);
  m.querySelector('[data-n]').onclick = () => m.remove();
  m.querySelector('[data-y]').onclick = () => { m.remove(); yes(); };
}

start();
