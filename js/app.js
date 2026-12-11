// =====================================================================
//  app.js — N.S. Fruits: screens, navigation and interaction.
//  Accounting lives in calc.js, data in store.js, the memo bill in bill.js.
// =====================================================================
import * as C from './calc.js';
import { SupabaseStore, LocalStore, friendlyError } from './store.js';
import { drawMemoBill, canvasBlob, prepareBillAssets } from './bill.js';
import CONFIG from './config.js';
import { hasLatin, suggestHindi, fruitHindi, personHindi } from './hindi.js';

// ---------------------------------------------------------------------
// State & small helpers
// ---------------------------------------------------------------------
const S = {
  store: null,
  data: { ledgers: [], items: [], vouchers: [], settings: {}, members: [] },
  ledgersById: new Map(),
  itemsById: new Map(),
  user: null,
  memberName: '',
  readOnly: false,
  online: navigator.onLine,
  dirty: false,
  lastDate: null,
  prevHash: '#/home',
  ignoreHash: false,
  cleanup: [],
  chartRange: 7,
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => C.isoDate();
const money = (n) => '₹' + C.inr(n);
const go = (path) => { location.hash = '#' + path; };
const LS = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full / private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const haptic = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* not supported */ } };
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/** Writes are allowed in demo mode, or in Supabase mode when online and not showing cached data. */
const canWrite = () => !S.readOnly && (S.store?.kind === 'demo' || S.online);

/** Enable/disable save buttons when the connection changes, without losing what is typed. */
function syncWriteButtons() {
  $$('[data-act="accept"], [data-act="save"], [data-act="delete"], [data-act="import"]').forEach((b) => { b.disabled = !canWrite(); });
}

function setData(d) {
  S.data = { ledgers: d.ledgers || [], items: d.items || [], vouchers: d.vouchers || [], settings: d.settings || {}, members: d.members || [] };
  S.ledgersById = C.indexById(S.data.ledgers);
  S.itemsById = C.indexById(S.data.items);
}

/** Dr/Cr label like Tally: customers owe us = Dr, we owe suppliers = Cr. */
function balText(ledger, bal) {
  if (!ledger || Math.abs(bal) < 0.01) return '0';
  const pos = bal > 0;
  const side = ledger.grp === 'creditor' ? (pos ? 'Cr' : 'Dr') : (pos ? 'Dr' : 'Cr');
  return `${C.inr(Math.abs(bal))} ${side}`;
}

/** Plain-language balance: "बाकी ₹13,700", "Advance ₹500", "Payable ₹41,500". */
function balWords(ledger, bal) {
  if (!ledger || Math.abs(bal) < 0.01) return 'Settled';
  if (ledger.grp === 'creditor') return bal > 0 ? `Payable ${money(bal)}` : `Advance ${money(-bal)}`;
  if (ledger.grp === 'expense') return `Spent ${money(bal)}`;
  return bal > 0 ? `बाकी ${money(bal)}` : `Advance ${money(-bal)}`;
}

const activeLedgers = (grps) => S.data.ledgers.filter((l) => l.is_active !== false && (!grps || grps.includes(l.grp)))
  .sort((a, b) => a.name.localeCompare(b.name, 'hi'));
const activeItems = () => S.data.items.filter((i) => i.is_active !== false).sort((a, b) => a.name.localeCompare(b.name, 'hi'));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dateObj = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
/** '2026-12-11' → 'Today', 'Yesterday' or 'Fri, 11 Dec'. */
function niceDate(iso, { year = false } = {}) {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === C.addDays(t, -1)) return 'Yesterday';
  const d = dateObj(iso);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${year || d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
const daysText = (d) => (d === 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`);

// ---------------------------------------------------------------------
// Icons (inline SVG, no external files)
// ---------------------------------------------------------------------
const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18 14.6a6.5 6.5 0 0 1 3.5 5.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  wa: '<path d="M20.5 11.6a8.6 8.6 0 0 1-12.7 7.5L3 20.4l1.4-4.6a8.6 8.6 0 1 1 16.1-4.2z"/><path d="M9 8.6c.1 3.4 3 6.3 6.4 6.4l1.1-1.5-2-1.1-1 .9a4.4 4.4 0 0 1-2.8-2.8l.9-1-1.1-2z"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/>',
  download: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  receive: '<path d="M12 4v11m-5-5 5 5 5-5"/><path d="M4 20h16"/>',
  pay: '<path d="M12 20V9m-5 5 5-5 5 5"/><path d="M4 4h16"/>',
  truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
  waste: '<path d="M6 7h12l-1 13H7z"/><path d="M9 4h6M4 7h16"/><path d="m10 11 4 5m0-5-4 5"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  box: '<path d="m3 7.5 9-4.5 9 4.5-9 4.5z"/><path d="M3 7.5V17l9 4.5 9-4.5V7.5M12 12v9.5"/>',
  chart: '<path d="M4 20V11M10 20V5M16 20v-7M21 20H3"/>',
  wallet: '<path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11"/><circle cx="16.5" cy="13.5" r="1.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  upload: '<path d="M12 20V9m-5 5 5-5 5 5M5 4h14"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  note: '<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};
const icon = (n, size = 22) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

const AV_COLORS = ['#1f7a4d', '#b7791f', '#2563eb', '#9333ea', '#c2410c', '#0f766e', '#be185d', '#4d7c0f'];
let segmenter = null;
try { segmenter = new Intl.Segmenter('hi', { granularity: 'grapheme' }); } catch { segmenter = null; }
/** Round coloured initial for a name (first letter, Hindi or English). */
function avatar(name, cls = '') {
  const n = String(name || '?').trim() || '?';
  const first = segmenter ? segmenter.segment(n)[Symbol.iterator]().next().value?.segment || '?' : n[0];
  let h = 0;
  for (const c of n) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return `<span class="av ${cls}" style="background:${AV_COLORS[h % AV_COLORS.length]}">${esc(first)}</span>`;
}

// ---------------------------------------------------------------------
// Shell: header (logo in the corner), banner, main, bottom tabs, action bar
// ---------------------------------------------------------------------
const ROOT_TABS = ['home', 'udhaar', 'bills', 'more'];

function shell() {
  document.body.innerHTML = `
    <header class="hdr">
      <button class="hdr-back" data-act="back" aria-label="Back">${icon('back', 24)}</button>
      <img class="hdr-logo" src="icons/grapes.png" alt="N.S. Fruits logo">
      <div class="hdr-title"><b id="title">N.S. Fruits</b><small id="subtitle"></small></div>
      <div class="hdr-actions" id="hdrActions"></div>
      <span id="syncDot" class="sync-dot" title="Sync status"></span>
    </header>
    <div id="banner" class="banner" hidden></div>
    <main id="main" tabindex="-1"></main>
    <nav id="actionbar" class="actionbar" hidden></nav>
    <nav id="tabbar" class="tabbar" aria-label="Main">
      <a class="tb" data-tab="home" href="#/home">${icon('home')}<span>Home</span></a>
      <a class="tb" data-tab="udhaar" href="#/udhaar">${icon('users')}<span>Udhaar</span></a>
      <a class="tb tb-fab" data-tab="sale" href="#/sale" aria-label="New sale"><span class="fab">${icon('plus', 28)}</span><span>Sale</span></a>
      <a class="tb" data-tab="bills" href="#/bills">${icon('bill')}<span>Bills</span></a>
      <a class="tb" data-tab="more" href="#/more">${icon('menu')}<span>More</span></a>
    </nav>
    ${sidebarHtml()}
    <div id="sheetRoot"></div>
    <div id="toast" class="toast" hidden></div>`;
  document.body.addEventListener('click', onGlobalClick);
  $('#sideLogout')?.addEventListener('click', logout);
  $('#sideInstall')?.addEventListener('click', installApp);
  syncInstallButton();
  $('#hdrActions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-hact]');
    if (b && S.headerHandler) S.headerHandler(b.dataset.hact);
  });
}

// ---------------------------------------------------------------------
// Desktop sidebar (shown on screens 1024px and wider; phones keep the bottom tabs)
// ---------------------------------------------------------------------
const SIDE_NAV = [
  ['', [
    ['home', '#/home', 'home', 'Home', ''],
    ['udhaar', '#/udhaar', 'users', 'Udhaar', ''],
    ['bills', '#/bills', 'bill', 'Bills', ''],
  ]],
  ['Entries', [
    ['sale', '#/sale', 'plus', 'New sale', 'F8'],
    ['receipt', '#/receipt', 'receive', 'Receive money', 'F6'],
    ['purchase', '#/purchase', 'truck', 'Purchase', 'F9'],
    ['payment', '#/payment', 'pay', 'Payment', 'F5'],
    ['wastage', '#/wastage', 'waste', 'Wastage', 'F7'],
  ]],
  ['Reports', [
    ['daybook', '#/daybook', 'book', 'Day Book', ''],
    ['stock', '#/stock', 'box', 'Stock', ''],
    ['cashbook', '#/cashbook', 'wallet', 'Cash / GPay / Bank', ''],
    ['pl', '#/pl', 'chart', 'Profit & Loss', ''],
    ['ledger', '#/ledger', 'list', 'Ledger statement', ''],
    ['payables', '#/udhaar?grp=creditor', 'truck', 'Payables', ''],
  ]],
  ['Masters & data', [
    ['masters', '#/masters', 'users', 'Customers & suppliers', ''],
    ['fruits', '#/masters?tab=items', 'tag', 'Fruits', ''],
    ['import', '#/import', 'upload', 'Import customers', ''],
    ['backup', '#/backup', 'download', 'Export / Backup', ''],
    ['settings', '#/settings', 'settings', 'Settings', ''],
  ]],
];

function sidebarHtml() {
  const who = S.memberName || (S.store?.kind === 'demo' ? 'Demo mode' : '');
  return `<aside class="side" aria-label="Main menu">
    <a class="side-brand" href="#/home"><img src="icons/grapes.png" alt=""><span><b>N.S. Fruits</b><small>Nagpada, Mumbai</small></span></a>
    <button class="side-goto" data-goto>${icon('search', 18)}<span>Go to…</span><kbd>Alt G</kbd></button>
    <nav class="side-nav">
      ${SIDE_NAV.map(([head, links]) => `${head ? `<div class="sn-head">${head}</div>` : ''}${links.map(([key, href, ic, label, key2]) => `<a class="sn${key === 'sale' ? ' sn-sale' : ''}" data-nav="${key}" href="${href}">${icon(ic, 19)}<span>${label}</span>${key2 ? `<kbd>${key2}</kbd>` : ''}</a>`).join('')}`).join('')}
    </nav>
    <div class="side-foot">
      <button class="sf-btn" id="sideInstall" hidden>${icon('download', 18)}<span>Install on this computer</span></button>
      <button class="sf-btn" data-shortcuts>${icon('list', 18)}<span>Keyboard shortcuts</span><kbd>?</kbd></button>
      <div class="sf-user">${avatar(who || 'N', 'sm')}<span><b>${esc(who || 'N.S. Fruits')}</b><small id="sideSync">Connecting…</small></span>
        ${S.store?.kind === 'supabase' ? `<button class="icon-btn sm" id="sideLogout" title="Logout" aria-label="Logout">${icon('logout', 18)}</button>` : ''}</div>
    </div>
  </aside>`;
}

/** Which sidebar link is active for the current screen. */
function navKey(parts, q) {
  const p = parts[0] || 'home';
  if (p === 'udhaar' || p === 'outstanding') return q.grp === 'creditor' ? 'payables' : 'udhaar';
  if (p === 'masters') return q.tab === 'items' ? 'fruits' : 'masters';
  if (p === 'item-form') return 'fruits';
  if (p === 'ledger-form') return 'masters';
  if (p === 'bill') return 'bills';
  if (p === 'party') { const l = S.ledgersById?.get(parts[1]); return l?.grp === 'debtor' ? 'udhaar' : l?.grp === 'creditor' ? 'payables' : 'masters'; }
  if (p === 'voucher') { const v = S.data?.vouchers.find((x) => x.id === parts[2]); return v ? ({ sales: 'sale' }[v.vtype] || v.vtype) : 'daybook'; }
  return p;
}

async function logout() {
  if (await confirmBox('Logout', 'Logout from this device?', 'Logout')) { await S.store.signOut(); location.hash = ''; location.reload(); }
}

// "Install on this computer": Chrome and Edge offer the app as a desktop window.
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; syncInstallButton(); });
window.addEventListener('appinstalled', () => { installEvent = null; syncInstallButton(); toast('Installed. Open N.S. Fruits from your Start menu or Dock.'); });
function syncInstallButton() { const b = $('#sideInstall'); if (b) b.hidden = !installEvent; }
async function installApp() {
  if (!installEvent) return;
  installEvent.prompt();
  try { await installEvent.userChoice; } catch { /* closed */ }
  installEvent = null;
  syncInstallButton();
}

/** Sets the header title. Root tabs show the logo in the corner; inner pages show a back arrow. */
function setTitle(text, sub = '') {
  const tab = parseHash().parts[0] || 'home';
  const root = ROOT_TABS.includes(tab);
  document.body.classList.toggle('is-root', root);
  $('#title').textContent = text;
  $('#subtitle').textContent = sub && sub.length > 2 ? sub : '';
  document.title = text === 'N.S. Fruits' ? 'N.S. Fruits' : `${text} · N.S. Fruits`;
  $$('.tb').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const { parts, q } = parseHash();
  const key = navKey(parts, q);
  $$('.sn').forEach((a) => a.classList.toggle('on', a.dataset.nav === key));
}

/** Icon buttons on the right of the header. */
function setHeaderActions(actions = [], handler = null) {
  $('#hdrActions').innerHTML = actions.map((a) => `<button class="icon-btn hdr-btn" data-hact="${a.act}" aria-label="${esc(a.label)}" title="${esc(a.label)}">${icon(a.icon)}</button>`).join('');
  S.headerHandler = handler;
}

/** Bottom action bar (replaces the tab bar on entry screens). */
function setActions(buttons) {
  const bar = $('#actionbar');
  if (!buttons || !buttons.length) { bar.hidden = true; bar.innerHTML = ''; document.body.classList.remove('has-bar'); return; }
  bar.hidden = false;
  document.body.classList.add('has-bar');
  bar.innerHTML = buttons.map((b) => `<button class="ab ${b.cls || ''}" data-act="${b.act}" ${b.disabled ? 'disabled' : ''}>${b.html}</button>`).join('');
}
function setBarHtml(html) {
  const bar = $('#actionbar');
  bar.hidden = false;
  document.body.classList.add('has-bar');
  bar.innerHTML = html;
}
function bindBar(handler) {
  const bar = $('#actionbar');
  const fn = (e) => { const act = e.target.closest('[data-act]')?.dataset.act; if (act) handler(act); };
  bar.addEventListener('click', fn);
  S.cleanup.push(() => bar.removeEventListener('click', fn));
}

let toastTimer = null;
function toast(msg, { action = null, ms = 3200, error = false } = {}) {
  const t = $('#toast');
  if (!t) return;
  t.className = 'toast' + (error ? ' error' : '');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-act="toastAction">${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  t.onclick = (e) => { if (e.target.dataset.act === 'toastAction') { action.run(); t.hidden = true; } };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => { t.hidden = true; }, 200); }, action ? Math.max(ms, 6000) : ms);
  if (error) haptic(30);
}

function setBanner() {
  const b = $('#banner');
  const dot = $('#syncDot');
  if (!b) return;
  let msg = '';
  if (S.store?.kind === 'demo') msg = 'Demo mode — data stays on this device only.';
  if (S.store?.kind === 'supabase' && (!S.online || S.readOnly)) msg = 'Offline — showing the last saved data. Saving is paused until internet is back.';
  b.hidden = !msg;
  b.textContent = msg;
  b.className = 'banner' + (S.store?.kind === 'demo' ? ' demo' : ' offline');
  if (dot) dot.className = 'sync-dot ' + (S.store?.kind === 'demo' ? 'demo' : S.online && !S.readOnly ? 'on' : 'off');
  const side = $('#sideSync');
  if (side) {
    side.textContent = S.store?.kind === 'demo' ? 'Data on this device only' : S.online && !S.readOnly ? 'Live sync on' : 'Offline · read only';
    side.className = S.store?.kind === 'demo' ? '' : S.online && !S.readOnly ? 'ok' : 'off';
  }
}

// ---------------------------------------------------------------------
// Bottom sheets, dialogs and the number pad
// ---------------------------------------------------------------------
/** Slide-up sheet. Resolves with the value passed to close(), or null when dismissed. */
function sheet({ title = '', body = '', cls = '', full = false, onMount, onClose }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = `<div class="sheet-bg"></div>
      <div class="sheet ${full ? 'full' : ''} ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="sheet-grab"></div>
        ${title ? `<div class="sheet-head"><b>${esc(title)}</b><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>` : ''}
        <div class="sheet-body">${body}</div>
      </div>`;
    $('#sheetRoot').appendChild(wrap);
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
    let done = false;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(null); } };
    function close(val = null) {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      onClose?.();
      wrap.classList.remove('open');
      setTimeout(() => wrap.remove(), 230);
      resolve(val);
    }
    document.addEventListener('keydown', onKey, true);
    $('.sheet-bg', wrap).onclick = () => close(null);
    $('[data-close]', wrap)?.addEventListener('click', () => close(null));
    onMount?.($('.sheet', wrap), close);
  });
}

/** Dialog with buttons; a button's handler may return false to keep it open. */
function modal({ title, body, buttons = [{ label: 'OK', value: true, cls: 'primary' }], onMount }) {
  return sheet({
    title,
    body: `<div class="modal-body">${body}</div><div class="modal-foot">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`,
    onMount: (el, close) => {
      $('.modal-foot', el).onclick = (e) => {
        const i = e.target.closest('[data-i]')?.dataset.i;
        if (i === undefined) return;
        const b = buttons[Number(i)];
        if (b.handler) Promise.resolve(b.handler(el)).then((ok) => { if (ok !== false) close(b.value); });
        else close(b.value);
      };
      onMount?.(el, close);
      setTimeout(() => $('input,select,textarea', el)?.focus(), 250);
    },
  });
}

const confirmBox = (title, text, okLabel = 'Yes', danger = false) => modal({
  title,
  body: `<p>${esc(text)}</p>`,
  buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, cls: danger ? 'danger solid' : 'primary' }],
});

/**
 * Number pad bound to a value. Used inline (receipt screen) and inside a sheet (qty / rate).
 * The first key press replaces the old value, like a calculator.
 */
function mountKeypad(host, { value = '', decimal = true, onChange, onDone, doneLabel = 'Done' }) {
  let s = value === null || value === undefined || Number(value) === 0 ? '' : String(value);
  let fresh = true;
  host.innerHTML = `<div class="kp-grid">${['1', '2', '3', '4', '5', '6', '7', '8', '9', decimal ? '.' : '00', '0', '⌫']
    .map((k) => `<button type="button" class="kp-key ${k === '⌫' ? 'kp-back' : ''}" data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k === '⌫' ? icon('back', 22) : k}</button>`).join('')}</div>
    ${onDone ? `<button type="button" class="btn primary block kp-done">${esc(doneLabel)}</button>` : ''}`;
  const emit = () => onChange?.(s, fresh);
  const press = (k) => {
    haptic(6);
    if (k === '⌫') { s = fresh ? '' : s.slice(0, -1); }
    else if (k === '.') { if (fresh) s = ''; if (!s.includes('.')) s = (s || '0') + '.'; }
    else if (k === '00') { if (fresh) s = ''; if (s && s.replace('.', '').length < 8) s += '00'; }
    else {
      if (fresh) s = '';
      if (s === '0') s = '';
      if (s.includes('.') && s.split('.')[1].length >= 3) { fresh = false; return emit(); }
      if (s.replace('.', '').length >= 9) { fresh = false; return emit(); }
      s += k;
    }
    fresh = false;
    emit();
  };
  host.querySelector('.kp-grid').addEventListener('click', (e) => { const k = e.target.closest('[data-k]')?.dataset.k; if (k) press(k); });
  host.querySelector('.kp-done')?.addEventListener('click', () => onDone?.(s));
  const onKey = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === '.' && decimal) press('.');
    else if (e.key === 'Backspace') press('⌫');
    else if (e.key === 'Enter' && onDone) onDone(s);
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  emit();
  return { detach: () => document.removeEventListener('keydown', onKey), get: () => s, set: (v) => { s = v ? String(v) : ''; fresh = true; emit(); } };
}

/** Number pad in a sheet. Resolves with the number, or null when cancelled. */
function keypad({ title, value = '', hint = '', decimal = true, prefix = '', suffix = '' }) {
  let pad = null;
  return sheet({
    title,
    cls: 'kp-sheet',
    body: `<div class="kp-display"><span class="kp-pre">${esc(prefix)}</span><span class="kp-val" id="kpVal"></span><span class="kp-suf">${esc(suffix)}</span></div>
      ${hint ? `<div class="kp-hint">${esc(hint)}</div>` : ''}<div id="kpHost"></div>`,
    onMount: (el, close) => {
      pad = mountKeypad($('#kpHost', el), {
        value,
        decimal,
        onChange: (s, fresh) => {
          const v = $('#kpVal', el);
          v.textContent = s === '' ? '0' : (s.endsWith('.') ? C.inr(Math.floor(Number(s))) + '.' : formatTyped(s));
          v.classList.toggle('fresh', fresh && s !== '');
          v.classList.toggle('empty', s === '');
        },
        onDone: (s) => close(s === '' ? null : Number(s)),
      });
    },
    onClose: () => pad?.detach(),
  });
}
const titleCase = (t) => String(t || '').trim().toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());

/**
 * Hindi-name helper for a name field: when English is typed, it shows Hindi suggestions
 * (first one picked automatically) and keeps the English in the "English name" field.
 * resolve() returns { name: Hindi, name_en: English } for saving.
 */
function hindiAssist(root, nameSel, enSel, { fruit = false } = {}) {
  const nameEl = $(nameSel, root);
  const enEl = $(enSel, root);
  const host = document.createElement('div');
  host.className = 'hi-sugg';
  host.hidden = true;
  nameEl.insertAdjacentElement('afterend', host);
  let chosen = null;
  let autoEn = !enEl.value.trim();
  const run = debounce(async () => {
    const t = nameEl.value.trim();
    if (!hasLatin(t)) { host.hidden = true; chosen = null; return; }
    if (autoEn) enEl.value = titleCase(t);
    host.hidden = false;
    host.innerHTML = `<small>Will be saved in Hindi as</small><div class="chips"><span class="chip on">${esc(fruit ? fruitHindi(t) : personHindi(t))}</span></div>`;
    const list = await suggestHindi(t, { fruit });
    if (nameEl.value.trim() !== t || !list.length) return;
    if (!chosen || !list.includes(chosen)) chosen = list[0];
    host.innerHTML = `<small>Will be saved in Hindi as — tap to change</small><div class="chips">${list.map((x) => `<button type="button" class="chip ${x === chosen ? 'on' : ''}" data-h="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  }, 280);
  host.addEventListener('click', (e) => {
    const h = e.target.closest('[data-h]')?.dataset.h;
    if (!h) return;
    chosen = h;
    $$('[data-h]', host).forEach((b) => b.classList.toggle('on', b.dataset.h === h));
    haptic();
  });
  nameEl.addEventListener('input', () => { chosen = null; run(); });
  enEl.addEventListener('input', () => { autoEn = !enEl.value.trim(); });
  run();
  return {
    resolve() {
      const t = nameEl.value.trim();
      const en = enEl.value.trim();
      if (!hasLatin(t)) return { name: t, name_en: en };
      return { name: chosen || (fruit ? fruitHindi(t) : personHindi(t)), name_en: en || titleCase(t) };
    },
  };
}

/** Shows a number being typed with Indian grouping but keeps typed decimals: "12345.5" → "12,345.5". */
function formatTyped(s) {
  const [a, b] = s.split('.');
  const whole = C.inr(Number(a || 0));
  return b === undefined ? whole : `${whole}.${b}`;
}


// ---------------------------------------------------------------------
// Searchable dropdown (used by ledger statement picker)
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// Searchable dropdown (party / item selector), like Tally's "List of Ledger Accounts"
// ---------------------------------------------------------------------
function mountCombo(host, cfg) {
  host.classList.add('combo');
  host.innerHTML = `<input type="text" autocomplete="off" spellcheck="false" placeholder="${esc(cfg.placeholder || 'Type to search')}" aria-label="${esc(cfg.placeholder || '')}"><div class="combo-list" hidden></div>`;
  const input = $('input', host);
  const list = $('.combo-list', host);
  let selected = cfg.selectedId || null;
  let active = 0;
  let shown = [];

  const labelOf = (id) => cfg.options().find((o) => o.id === id)?.label || '';
  input.value = selected ? labelOf(selected) : '';

  function render() {
    const q = input.value.trim().toLowerCase();
    const opts = cfg.options();
    const exactPick = selected && labelOf(selected).toLowerCase() === q;
    shown = (q && !exactPick ? opts.filter((o) => o.search.includes(q)) : opts).slice(0, 60);
    const canCreate = cfg.onCreate && q && !opts.some((o) => o.label.toLowerCase() === q);
    active = Math.min(active, Math.max(0, shown.length - 1 + (canCreate ? 1 : 0)));
    list.innerHTML = shown.map((o, i) => `<div class="combo-opt ${i === active ? 'active' : ''}" data-id="${esc(o.id)}"><span>${esc(o.label)}</span><small>${esc(o.sub || '')}</small></div>`).join('')
      + (canCreate ? `<div class="combo-opt create ${active === shown.length ? 'active' : ''}" data-create="1">+ ${esc(cfg.createLabel(input.value.trim()))}</div>` : '')
      + (!shown.length && !canCreate ? '<div class="combo-empty">No match</div>' : '');
    list.hidden = false;
  }
  async function pick(el) {
    if (!el) return;
    if (el.dataset.create) {
      list.hidden = true;
      const id = await cfg.onCreate(input.value.trim());
      if (id) { selected = id; input.value = labelOf(id); cfg.onSelect(id); }
      return;
    }
    selected = el.dataset.id;
    input.value = labelOf(selected);
    list.hidden = true;
    cfg.onSelect(selected);
  }
  input.addEventListener('focus', () => { input.select(); render(); });
  input.addEventListener('input', () => { active = 0; render(); });
  input.addEventListener('keydown', (e) => {
    const opts = $$('.combo-opt', list);
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, opts.length - 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(opts[active]); }
    else if (e.key === 'Escape' && !list.hidden) { list.hidden = true; e.stopPropagation(); }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => pick(e.target.closest('.combo-opt')));
  input.addEventListener('blur', () => {
    setTimeout(() => {
      list.hidden = true;
      // Typed text that does not match the chosen option clears the choice.
      if (selected && input.value.trim() !== labelOf(selected)) {
        const exact = cfg.options().find((o) => o.label.toLowerCase() === input.value.trim().toLowerCase());
        selected = exact ? exact.id : null;
        input.value = exact ? exact.label : input.value;
        cfg.onSelect(selected);
      } else if (!selected && input.value.trim()) {
        const exact = cfg.options().find((o) => o.label.toLowerCase() === input.value.trim().toLowerCase());
        if (exact) { selected = exact.id; input.value = exact.label; cfg.onSelect(selected); }
      }
    }, 150);
  });
  return { get value() { return selected; }, set(id) { selected = id; input.value = id ? labelOf(id) : ''; }, focus() { input.focus(); }, input };
}

const ledgerOptions = (grps) => () => {
  const bal = C.allBalances(S.data);
  return activeLedgers(grps).map((l) => ({
    id: l.id,
    label: l.name,
    sub: [l.name_en, { debtor: 'Customer', creditor: 'Supplier', expense: 'Expense' }[l.grp], balText(l, bal.get(l.id)?.balance || 0)].filter(Boolean).join(' · '),
    search: `${l.name} ${l.name_en || ''} ${l.phone || ''}`.toLowerCase(),
  }));
};
const itemOptions = () => activeItems().map((i) => ({ id: i.id, label: i.name, sub: `${i.name_en || ''} · ${i.default_unit}`, search: `${i.name} ${i.name_en || ''}`.toLowerCase() }));

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------
function parseHash() {
  const raw = (location.hash || '#/home').slice(1);
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  const q = Object.fromEntries(new URLSearchParams(qs || ''));
  return { parts, q, raw };
}

const ROUTES = {
  home: renderHome,
  udhaar: renderUdhaar,
  outstanding: renderUdhaar,
  bills: renderBills,
  more: renderMore,
  sale: (p, q) => renderPOS('sales', p, q),
  purchase: (p, q) => renderPOS('purchase', p, q),
  wastage: (p, q) => renderPOS('wastage', p, q),
  receipt: (p, q) => renderMoney('receipt', p, q),
  payment: (p, q) => renderMoney('payment', p, q),
  voucher: renderVoucherRoute,
  party: renderParty,
  bill: renderBill,
  ledger: renderLedger,
  masters: renderMasters,
  'ledger-form': (p, q) => renderLedgerForm(p[1], q),
  'item-form': (p) => renderItemForm(p[1]),
  daybook: renderDayBook,
  stock: renderStock,
  cashbook: renderCashBook,
  pl: renderPL,
  import: renderImport,
  backup: renderBackup,
  settings: renderSettings,
};

async function onHashChange() {
  if (S.dirty) {
    const ok = await confirmBox('Discard entry?', 'This entry is not saved yet. Leave without saving?', 'Discard', true);
    if (!ok) { history.replaceState(null, '', S.prevHash); return; }
  }
  route();
}

function route() {
  S.dirty = false;
  S.cleanup.forEach((f) => { try { f(); } catch { /* ignore */ } });
  S.cleanup = [];
  const { parts, q } = parseHash();
  const fn = ROUTES[parts[0]] || renderHome;
  setActions(null);
  setHeaderActions([]);
  const main = $('#main');
  main.className = '';
  main.innerHTML = '';
  document.body.dataset.page = parts[0] || 'home';
  try {
    fn(parts, q);
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card error">Something went wrong: ${esc(e.message)}</div>`;
  }
  const tab = parts[0] || 'home';
  document.body.classList.toggle('show-tabs', ROOT_TABS.includes(tab) && $('#actionbar').hidden);
  void main.offsetWidth;
  main.classList.add('enter');
  S.prevHash = location.hash || '#/home';
  setBanner();
  window.scrollTo(0, 0);
}

function goBack() {
  const { parts } = parseHash();
  if (!parts.length || parts[0] === 'home') return;
  if (history.length > 1 && S.prevHash && S.prevHash !== location.hash) history.back();
  else go('/home');
}

function onGlobalClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'back') goBack();
  const nav = e.target.closest('[data-go]')?.dataset.go;
  if (nav) go(nav);
  if (e.target.closest('[data-convert-names]')) convertNamesSheet();
  if (e.target.closest('[data-goto]')) goToSheet();
  if (e.target.closest('[data-shortcuts]')) shortcutsSheet();
}

// Keyboard shortcuts for use on a PC (Tally style)
const FKEYS = { F8: '/sale', F6: '/receipt', F9: '/purchase', F5: '/payment', F7: '/wastage' };
function onKeyDown(e) {
  if ($('.sheet-wrap')) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (FKEYS[e.key]) { e.preventDefault(); go(FKEYS[e.key]); return; }
  if (e.altKey && !e.ctrlKey && e.code === 'KeyG') { e.preventDefault(); goToSheet(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); goToSheet(); return; }
  if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === '?') { e.preventDefault(); shortcutsSheet(); return; }
    if (e.key === '/') {
      const box = $('#main input[type="search"]');
      if (box) { e.preventDefault(); box.focus(); box.select(); }
      return;
    }
  }
  if ((e.ctrlKey || e.altKey) && e.key.toLowerCase() === 'a') {
    const b = $('[data-act="accept"], [data-act="save"]');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
    return;
  }
  if (e.key === 'Escape' && inField) { document.activeElement.blur(); return; }
  if (e.key === 'Escape') { e.preventDefault(); goBack(); }
}

/** Tally-style "Go To" (Alt+G or Ctrl+K): jump to any customer, supplier or screen by typing. */
function goToSheet() {
  if ($('.sheet-wrap')) return;
  const pages = SIDE_NAV.flatMap(([, links]) => links).map(([, href, ic, label, key]) => ({ kind: 'page', href, ic, label, sub: key ? `Shortcut ${key}` : 'Screen', search: label.toLowerCase() }));
  const bal = C.allBalances(S.data);
  const parties = activeLedgers().map((l) => ({
    kind: 'party', href: '#/party/' + l.id, ledger: l,
    label: l.name, sub: [l.name_en, l.phone, GROUP_WORD[l.grp]].filter(Boolean).join(' · '),
    amt: bal.get(l.id)?.balance || 0,
    search: `${l.name} ${l.name_en || ''} ${l.phone || ''}`.toLowerCase(),
  }));
  return sheet({
    title: 'Go to',
    cls: 'goto-sheet',
    body: `<div class="search-box big">${icon('search', 18)}<input type="search" id="gtSearch" placeholder="Customer, supplier or screen…" autocomplete="off"></div>
      <div class="list-card gt-list" id="gtList" role="listbox"></div>
      <p class="muted small gt-hint">↑ ↓ to move · Enter to open · Esc to close</p>`,
    onMount: (el, close) => {
      const input = $('#gtSearch', el);
      let rows = [];
      let at = 0;
      const draw = () => {
        const s = input.value.trim().toLowerCase();
        const words = s.split(/\s+/).filter(Boolean);
        const hit = (r) => words.every((w) => r.search.includes(w));
        rows = s ? [...parties.filter(hit), ...pages.filter(hit)].slice(0, 40) : [...pages.slice(0, 8), ...parties.sort((a, b) => b.amt - a.amt).slice(0, 8)];
        at = Math.min(at, Math.max(0, rows.length - 1));
        $('#gtList', el).innerHTML = rows.length ? rows.map((r, i) => `<a class="p-row gt-row ${i === at ? 'active' : ''}" href="${r.href}" data-i="${i}" role="option">
          ${r.kind === 'party' ? avatar(r.label) : `<span class="m-ic">${icon(r.ic, 20)}</span>`}
          <span class="p-main"><b>${esc(r.label)}</b><small>${esc(r.sub)}</small></span>
          ${r.kind === 'party' && r.amt ? `<span class="p-amt ${r.amt > 0 && r.ledger.grp === 'debtor' ? 'red' : ''}">${esc(balWords(r.ledger, r.amt))}</span>` : ''}</a>`).join('')
          : '<div class="empty">Nothing found.</div>';
      };
      const move = (d) => {
        if (!rows.length) return;
        at = (at + d + rows.length) % rows.length;
        $$('.gt-row', el).forEach((r, i) => r.classList.toggle('active', i === at));
        $$('.gt-row', el)[at]?.scrollIntoView({ block: 'nearest' });
      };
      input.addEventListener('input', () => { at = 0; draw(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        if (e.key === 'Enter' && rows[at]) { e.preventDefault(); close(); location.hash = rows[at].href; }
      });
      $('#gtList', el).addEventListener('click', () => close());
      draw();
      setTimeout(() => input.focus(), 60);
    },
  });
}

function shortcutsSheet() {
  if ($('.sheet-wrap')) return;
  const rows = [
    ['F8', 'New sale'], ['F6', 'Receive money (jama)'], ['F9', 'Purchase'], ['F5', 'Payment'], ['F7', 'Wastage'],
    ['Alt G  or  Ctrl K', 'Go to a customer or screen'], ['/', 'Search on this screen'],
    ['Ctrl A  or  Alt A', 'Save the entry'], ['Enter', 'In fruit search: add the first fruit'],
    ['0–9 . ⌫', 'Type on the number pad'], ['Esc', 'Close / go back'], ['?', 'This list'],
  ];
  return sheet({
    title: 'Keyboard shortcuts',
    body: `<div class="kb-list">${rows.map(([k, d]) => `<div class="kb-row"><span>${k.split('  or  ').map((x) => x.split(' ').map((y) => `<kbd>${esc(y)}</kbd>`).join(' ')).join(' <small>or</small> ')}</span><span>${esc(d)}</span></div>`).join('')}</div>`,
  });
}

// ---------------------------------------------------------------------
// Period picker (from / to with quick chips) — used by reports
// ---------------------------------------------------------------------
function periodHtml(from, to) {
  return `<div class="period">
    <label>From <input type="date" id="pFrom" value="${esc(from)}"></label>
    <label>To <input type="date" id="pTo" value="${esc(to)}"></label>
    <div class="chips">
      <button class="chip" data-period="today">Today</button>
      <button class="chip" data-period="week">7 days</button>
      <button class="chip" data-period="month">This month</button>
      <button class="chip" data-period="fy">This year</button>
    </div>
  </div>`;
}
function bindPeriod(onChange) {
  const apply = () => { const f = $('#pFrom').value; const t = $('#pTo').value; if (f && t) onChange(f <= t ? f : t, f <= t ? t : f); };
  $('#pFrom').addEventListener('change', apply);
  $('#pTo').addEventListener('change', apply);
  $$('[data-period]').forEach((b) => b.addEventListener('click', () => {
    const t = today();
    const p = b.dataset.period;
    const from = p === 'today' ? t : p === 'week' ? C.addDays(t, -6) : p === 'month' ? t.slice(0, 8) + '01' : C.fyRange(t).from;
    onChange(from, t);
  }));
}
const withQuery = (path, q) => path + '?' + new URLSearchParams(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== ''))).toString();
// replaceState never fires 'hashchange', so no flag is needed here.
const replaceQuery = (path, q) => { history.replaceState(null, '', '#' + withQuery(path, q)); S.prevHash = location.hash; };

// ---------------------------------------------------------------------
// HOME — dashboard
// ---------------------------------------------------------------------
function renderHome() {
  setTitle('N.S. Fruits');
  const t = today();
  const sum = C.todaySummary(S.data, t);
  const monthFrom = t.slice(0, 8) + '01';
  const monthSales = C.salesByDay(S.data, monthFrom, t).reduce((s, r) => s + r.sales, 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const top = C.outstanding(S.data, 'debtor', t).rows.slice(0, 5);
  const fruits = C.fruitSales(S.data, monthFrom, t).slice(0, 6);
  const maxFruit = Math.max(1, ...fruits.map((f) => f.amount));
  const recent = C.sortVouchers(S.data.vouchers).reverse().slice(0, 6);
  const empty = !S.data.vouchers.length;

  $('#main').innerHTML = `
  <section class="hello">
    <div><small>${greet}${S.memberName ? ', ' + esc(S.memberName) : ''}</small><h1>${esc(new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }))}</h1></div>
  </section>
  <section class="kpis">
    <a class="kpi" href="#${withQuery('/daybook', { from: t, to: t })}"><label>Today's sales</label><b>${money(sum.sales)}</b><small>${sum.count} ${sum.count === 1 ? 'entry' : 'entries'} today</small></a>
    <a class="kpi" href="#${withQuery('/cashbook', { mode: 'cash', from: t, to: t })}"><label>Received today</label><b>${money(sum.cashIn)}</b><small>Cash · GPay · Bank</small></a>
    <a class="kpi red" href="#/udhaar"><label>Total udhaar</label><b>${money(sum.udhaar)}</b><small>${sum.udhaarParties} customers</small></a>
    <a class="kpi" href="#${withQuery('/daybook', { from: monthFrom, to: t })}"><label>This month</label><b>${money(monthSales)}</b><small>sales</small></a>
  </section>
  ${englishNamesCard()}
  ${empty ? `<section class="card hero-empty">
    <div class="he-icon">${icon('plus', 30)}</div>
    <b>Start with your first sale</b>
    <p>Add customers and fruits on the way. Old udhaar can be loaded from <a href="#/import">Import Customers</a>.</p>
    <button class="btn primary" data-go="/sale">New sale</button></section>` : ''}
  <div class="dgrid home-grid"><div class="dcol">
  <section class="card chart-card">
    <div class="card-head"><div><b>Sales</b><small id="chartInfo"></small></div>
      <div class="seg sm" id="rangeSeg"><button data-range="7" class="${S.chartRange === 7 ? 'on' : ''}">7D</button><button data-range="30" class="${S.chartRange === 30 ? 'on' : ''}">30D</button></div></div>
    <div class="chart" id="salesChart" role="img" aria-label="Sales chart"></div>
    <div class="legend"><span><i class="lgd sales"></i>Sales</span><span><i class="lgd recv"></i>Received</span></div>
  </section>
  <section class="card fruit-card o4">
    <div class="card-head"><b>Fruit-wise sales</b><small>This month</small></div>
    ${fruits.length ? fruits.map((f) => `<div class="hbar"><div class="hb-top"><span>${esc(f.item.name)} <small>${Object.entries(f.qty).map(([u, q]) => `${C.qtyStr(q)} ${u}`).join(', ')}</small></span><b>${money(f.amount)}</b></div>
        <div class="hb-track"><i style="width:${Math.max(3, (f.amount / maxFruit) * 100).toFixed(1)}%"></i></div></div>`).join('') : '<div class="empty-sm">No sales this month yet.</div>'}
  </section>
  </div><div class="dcol">
  <section class="quick o2">
    ${[['receipt', 'receive', 'Receive'], ['purchase', 'truck', 'Purchase'], ['payment', 'pay', 'Payment'], ['wastage', 'waste', 'Wastage'], ['daybook', 'book', 'Day Book']]
    .map(([r, ic, l]) => `<a class="q-act" href="#/${r}"><span class="q-ic ${r}">${icon(ic)}</span><span>${l}</span></a>`).join('')}
  </section>
  <section class="card o3">
    <div class="card-head"><b>Top udhaar</b><a href="#/udhaar" class="link">See all ${icon('chevron', 16)}</a></div>
    ${top.length ? top.map((r) => `<a class="p-row" href="#/party/${r.ledger.id}">${avatar(r.ledger.name)}
        <span class="p-main"><b>${esc(r.ledger.name)}</b><small class="${r.days > 30 ? 'warn' : ''}">${r.lastPaid ? 'Last jama ' + daysText(r.days) : r.lastBill ? 'No jama since ' + niceDate(r.lastBill) : 'Opening balance'}</small></span>
        <span class="p-amt red">${money(r.balance)}</span></a>`).join('') : '<div class="empty-sm">No udhaar right now.</div>'}
  </section>
  <section class="card o5">
    <div class="card-head"><b>Recent entries</b><a href="#/daybook" class="link">Day Book ${icon('chevron', 16)}</a></div>
    ${recent.length ? recent.map(entryRow).join('') : '<div class="empty-sm">Entries will show here.</div>'}
  </section>
  </div></div>`;

  const drawChart = () => {
    const el = $('#salesChart');
    if (!el) return;
    const rows = C.salesByDay(S.data, C.addDays(t, -(S.chartRange - 1)), t);
    drawBarChart(el, rows);
    const total = rows.reduce((s, r) => s + r.sales, 0);
    $('#chartInfo').textContent = `Last ${S.chartRange} days · ${money(total)}`;
  };
  drawChart();
  $('#rangeSeg').addEventListener('click', (e) => {
    const r = Number(e.target.closest('[data-range]')?.dataset.range);
    if (!r) return;
    S.chartRange = r;
    $$('#rangeSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.range) === r));
    drawChart();
  });
  const ro = new ResizeObserver(debounce(drawChart, 120));
  ro.observe($('#salesChart'));
  S.cleanup.push(() => ro.disconnect());
}

const VT_ICON = { sales: 'bill', receipt: 'receive', purchase: 'truck', payment: 'pay', wastage: 'waste' };
const VT_SHORT = { sales: 'Sale', receipt: 'Jama', purchase: 'Purchase', payment: 'Payment', wastage: 'Wastage' };
/** One voucher as a tappable row (icon, party, detail, amount). */
function entryRow(v) {
  const party = v.ledger_id ? S.ledgersById.get(v.ledger_id)?.name || '?' : 'Stock';
  const detail = v.lines?.length ? C.itemsSummary(v, S.itemsById) : (C.MODE_LABEL[v.mode] || '');
  const paid = v.vtype === 'sales' || v.vtype === 'purchase' ? (Number(v.settled) > 0 ? `Paid ${C.inr(v.settled)} ${C.MODE_LABEL[v.mode]}` : 'Udhaar') : '';
  const sign = v.vtype === 'receipt' ? 'in' : v.vtype === 'payment' ? 'out' : '';
  return `<a class="e-row" href="#/voucher/edit/${v.id}"><span class="e-ic ${v.vtype}">${icon(VT_ICON[v.vtype], 18)}</span>
    <span class="e-main"><b>${esc(party)}</b><small>${VT_SHORT[v.vtype]} #${v.vno ?? ''} · ${esc(niceDate(v.vdate))}${detail ? ' · ' + esc(detail) : ''}${paid ? ' · ' + esc(paid) : ''}</small></span>
    <span class="e-amt ${sign}">${v.vtype === 'wastage' ? '' : (sign === 'in' ? '+' : '') + money(v.amount)}</span></a>`;
}

/** Bar chart drawn at the element's real pixel size (sales bars + received dots). */
function drawBarChart(el, rows) {
  const W = Math.max(260, el.clientWidth);
  const H = 170;
  const padL = 6; const padR = 6; const padT = 12; const padB = 24;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.sales, r.received)));
  const n = rows.length;
  const slot = (W - padL - padR) / n;
  const bw = Math.max(4, Math.min(34, slot * 0.62));
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const every = n <= 7 ? 1 : Math.ceil(n / 6);
  let bars = ''; let dots = ''; let labels = ''; let hits = '';
  rows.forEach((r, i) => {
    const cx = padL + slot * i + slot / 2;
    const top = y(r.sales);
    const h = Math.max(r.sales > 0 ? 2 : 0, H - padB - top);
    bars += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${(H - padB - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(6, bw / 3).toFixed(1)}" class="bar ${r.date === today() ? 'today' : ''}" data-i="${i}"/>`;
    if (r.received > 0) dots += `<circle cx="${cx.toFixed(1)}" cy="${y(r.received).toFixed(1)}" r="3.6" class="dot"/>`;
    if (i % every === 0 || i === n - 1) {
      const d = dateObj(r.date);
      const lab = n <= 7 ? DAYS[d.getDay()] : `${d.getDate()}`;
      labels += `<text x="${cx.toFixed(1)}" y="${H - 7}" class="xl">${lab}</text>`;
    }
    hits += `<rect x="${(padL + slot * i).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}" fill="transparent" data-i="${i}"/>`;
  });
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <line x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}" class="axis"/>
    ${bars}${dots}${labels}${hits}</svg>`;
  el.querySelector('svg').addEventListener('click', (e) => {
    const i = e.target.dataset.i;
    if (i === undefined) return;
    const r = rows[Number(i)];
    $$('.bar', el).forEach((b) => b.classList.toggle('sel', b.dataset.i === i));
    const info = $('#chartInfo');
    if (info) info.textContent = `${niceDate(r.date)} · Sales ${money(r.sales)} · Received ${money(r.received)}`;
    haptic(5);
  });
}

/** Small line chart of a balance over time. */
function sparkline(points, w = 300, h = 56) {
  if (points.length < 2) return '';
  const vals = points.map((p) => p.balance);
  const min = Math.min(0, ...vals); const max = Math.max(1, ...vals);
  const x = (i) => (i / (points.length - 1)) * (w - 8) + 4;
  const y = (v) => h - 6 - ((v - min) / (max - min || 1)) * (h - 12);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${d} L${x(points.length - 1).toFixed(1)},${h} L4,${h} Z" class="sp-fill"/><path d="${d}" class="sp-line"/>
    <circle cx="${x(points.length - 1).toFixed(1)}" cy="${y(vals[vals.length - 1]).toFixed(1)}" r="3.5" class="sp-dot"/></svg>`;
}

// ---------------------------------------------------------------------
// Convert names typed in English to Hindi (bills always show Hindi)
// ---------------------------------------------------------------------
const englishNames = () => [
  ...S.data.items.filter((i) => hasLatin(i.name)).map((rec) => ({ kind: 'item', rec })),
  ...S.data.ledgers.filter((l) => hasLatin(l.name)).map((rec) => ({ kind: 'ledger', rec })),
];

function englishNamesCard() {
  const n = englishNames().length;
  if (!n) return '';
  return `<section class="card hi-card"><div class="hi-ic">अ</div><div class="hi-main"><b>${n} ${n === 1 ? 'name is' : 'names are'} in English</b>
    <small>Bills show names in Hindi. Convert them once so the app shows Hindi too.</small></div>
    <button class="btn sm primary" data-convert-names>Convert</button></section>`;
}

async function convertNamesSheet() {
  const rows = englishNames();
  if (!rows.length) { toast('All names are already in Hindi'); return; }
  const done = await sheet({
    title: 'Save names in Hindi',
    body: `<p class="muted">The first spelling is picked. Tap another if it is better. English names stay saved for search.</p>
      <div id="cvList" class="cv-list"></div>
      <button class="btn primary block" id="cvSave" ${canWrite() ? '' : 'disabled'}>Save all in Hindi</button>`,
    onMount: async (el, close) => {
      const choice = new Map();
      rows.forEach((r, i) => choice.set(i, r.kind === 'item' ? fruitHindi(r.rec.name) : personHindi(r.rec.name)));
      const draw = () => {
        $('#cvList', el).innerHTML = rows.map((r, i) => `<div class="cv-row">
          <div class="cv-old"><b>${esc(r.rec.name)}</b><small>${r.kind === 'item' ? 'Fruit' : GROUP_WORD[r.rec.grp]}</small></div>
          <div class="chips" data-i="${i}">${(r.sugg && r.sugg.length ? r.sugg : [choice.get(i)]).map((x) => `<button type="button" class="chip ${x === choice.get(i) ? 'on' : ''}" data-h="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`).join('');
      };
      draw();
      $('#cvList', el).addEventListener('click', (e) => {
        const b = e.target.closest('[data-h]');
        if (!b) return;
        choice.set(Number(b.parentElement.dataset.i), b.dataset.h);
        haptic();
        draw();
      });
      await Promise.all(rows.map(async (r, i) => {
        r.sugg = await suggestHindi(r.rec.name, { fruit: r.kind === 'item' });
        if (r.sugg.length) choice.set(i, r.sugg[0]);
      }));
      if (el.isConnected) draw();
      $('#cvSave', el).onclick = async () => {
        const btn = $('#cvSave', el);
        btn.disabled = true; btn.textContent = 'Saving…';
        let n = 0;
        for (const [i, r] of rows.entries()) {
          const upd = { ...r.rec, name: choice.get(i), name_en: r.rec.name_en || titleCase(r.rec.name) };
          try {
            const saved = r.kind === 'item' ? await S.store.saveItem(upd) : await S.store.saveLedger(upd);
            const list = r.kind === 'item' ? S.data.items : S.data.ledgers;
            list[list.findIndex((x) => x.id === saved.id)] = saved;
            n++;
          } catch (err) { toast(`${r.rec.name}: ${friendlyError(err)}`, { error: true }); }
        }
        setData(S.data);
        toast(`${n} ${n === 1 ? 'name' : 'names'} saved in Hindi`);
        close(true);
      };
    },
  });
  if (done) route();
}

// ---------------------------------------------------------------------
// UDHAAR — who owes how much
// ---------------------------------------------------------------------
function waLink(ledger, amount) {
  const phone = (ledger.phone || '').replace(/\D/g, '');
  if (phone.length < 10) return null;
  const full = phone.length === 10 ? '91' + phone : phone;
  const tpl = S.data.settings.wa_template || 'नमस्ते {name}, N.S. Fruits में आपका बाकी ₹{amount} है ({date} तक)। कृपया जल्द जमा करें। धन्यवाद।';
  const text = tpl.replaceAll('{name}', ledger.name).replaceAll('{amount}', C.inr(amount)).replaceAll('{date}', C.billDate(today()));
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

function renderUdhaar(parts, q) {
  const grp = q.grp === 'creditor' ? 'creditor' : 'debtor';
  setTitle(grp === 'debtor' ? 'Udhaar' : 'Payables');
  const t = today();
  const o = C.outstanding(S.data, grp, t);
  const late = o.rows.filter((r) => r.balance > 0 && r.days !== null && r.days > 30).length;
  let sort = q.sort || 'amount';
  $('#main').innerHTML = `
    <div class="seg wide" id="grpSeg"><button data-g="debtor" class="${grp === 'debtor' ? 'on' : ''}">Customers owe</button><button data-g="creditor" class="${grp === 'creditor' ? 'on' : ''}">We owe</button></div>
    <section class="u-hero ${grp}">
      <label>${grp === 'debtor' ? 'Total udhaar to collect' : 'Total to pay suppliers'}</label>
      <b>${money(o.total)}</b>
      <small>${o.rows.length} ${grp === 'debtor' ? 'customers' : 'suppliers'}${grp === 'debtor' && late ? ` · <span class="warn-pill">${late} not paid in 30+ days</span>` : ''}</small>
    </section>
    <div class="search-box">${icon('search', 18)}<input type="search" id="uSearch" placeholder="Search name or phone" value="${esc(q.s || '')}"></div>
    <div class="chips sortchips" id="uSort">
      <button class="chip ${sort === 'amount' ? 'on' : ''}" data-s="amount">Highest</button>
      <button class="chip ${sort === 'days' ? 'on' : ''}" data-s="days">Oldest jama</button>
      <button class="chip ${sort === 'name' ? 'on' : ''}" data-s="name">A–Z</button>
    </div>
    <section class="card list-card" id="uList"></section>`;
  $('#grpSeg').onclick = (e) => { const g = e.target.closest('[data-g]')?.dataset.g; if (g && g !== grp) go(withQuery('/udhaar', { grp: g })); };
  const drawList = () => {
    const s = $('#uSearch').value.trim().toLowerCase();
    let rows = o.rows.filter((r) => !s || `${r.ledger.name} ${r.ledger.name_en || ''} ${r.ledger.phone || ''}`.toLowerCase().includes(s));
    if (sort === 'days') rows = [...rows].sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
    if (sort === 'name') rows = [...rows].sort((a, b) => a.ledger.name.localeCompare(b.ledger.name, 'hi'));
    $('#uList').innerHTML = rows.length ? rows.map((r) => {
      const wa = grp === 'debtor' && r.balance > 0 ? waLink(r.ledger, r.balance) : null;
      const sub = r.lastPaid ? `Last ${grp === 'debtor' ? 'jama' : 'payment'} ${daysText(r.days)}` : r.lastBill ? `Nothing paid since ${niceDate(r.lastBill)}` : 'Opening balance';
      return `<div class="p-row">
        <a class="p-link" href="#/party/${r.ledger.id}">${avatar(r.ledger.name)}
          <span class="p-main"><b>${esc(r.ledger.name)}</b><small class="${r.days !== null && r.days > 30 ? 'warn' : ''}">${esc(sub)}</small></span>
          <span class="p-amt ${grp === 'debtor' ? 'red' : 'amber'}">${money(Math.abs(r.balance))}${r.balance < 0 ? '<small>advance</small>' : ''}</span></a>
        <span class="p-acts">
          ${wa ? `<a class="icon-btn wa" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="WhatsApp reminder">${icon('wa', 20)}</a>` : ''}
          <a class="icon-btn" href="#${withQuery('/' + (grp === 'debtor' ? 'receipt' : 'payment'), { party: r.ledger.id })}" aria-label="${grp === 'debtor' ? 'Receive money' : 'Pay'}">${icon(grp === 'debtor' ? 'receive' : 'pay', 20)}</a>
        </span></div>`;
    }).join('') : `<div class="empty">${o.rows.length ? 'No match.' : grp === 'debtor' ? 'No udhaar. Everyone has paid 🎉' : 'Nothing to pay.'}</div>`;
  };
  drawList();
  $('#uSearch').addEventListener('input', debounce(() => { replaceQuery('/udhaar', { grp, s: $('#uSearch').value, sort }); drawList(); }, 150));
  $('#uSort').onclick = (e) => {
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (!s) return;
    sort = s;
    $$('#uSort .chip').forEach((c) => c.classList.toggle('on', c.dataset.s === s));
    replaceQuery('/udhaar', { grp, s: $('#uSearch').value, sort });
    drawList();
  };
}

// ---------------------------------------------------------------------
// CUSTOMER / SUPPLIER PROFILE
// ---------------------------------------------------------------------
function renderParty(parts) {
  const l = S.ledgersById.get(parts[1]);
  if (!l) { setTitle('Not found'); $('#main').innerHTML = '<div class="card">This customer was deleted or is not loaded yet.</div>'; return; }
  setTitle(l.name, l.name_en || '');
  setHeaderActions([{ icon: 'edit', act: 'edit', label: 'Edit details' }, { icon: 'trash', act: 'remove', label: `Remove ${GROUP_WORD[l.grp]}` }], async (a) => {
    if (a === 'edit') go('/ledger-form/' + l.id);
    if (a === 'remove' && (await removeLedger(l))) go(l.grp === 'creditor' ? '/udhaar?grp=creditor' : l.grp === 'debtor' ? '/udhaar' : '/masters');
  });
  const t = today();
  const monthFrom = t.slice(0, 8) + '01';
  const bal = C.ledgerBalance(S.data, l.id);
  const tl = C.partyTimeline(S.data, l.id);
  const b = C.allBalances(S.data).get(l.id) || {};
  let mSales = 0; let mPaid = 0;
  for (const v of S.data.vouchers) {
    if (v.ledger_id !== l.id || v.vdate < monthFrom) continue;
    if (v.vtype === 'sales' || v.vtype === 'purchase') { mSales += Number(v.amount); mPaid += Number(v.settled); }
    if (v.vtype === 'receipt' || v.vtype === 'payment') mPaid += Number(v.amount);
  }
  const isD = l.grp === 'debtor';
  const isC = l.grp === 'creditor';
  const phone = (l.phone || '').replace(/\D/g, '');
  const wa = isD && bal > 0 ? waLink(l, bal) : (phone.length >= 10 ? `https://wa.me/${phone.length === 10 ? '91' + phone : phone}` : null);
  const acts = isD
    ? [['sale', 'plus', 'Sale', withQuery('/sale', { party: l.id })], ['receive', 'receive', 'Receive', withQuery('/receipt', { party: l.id })], ['bill', 'bill', 'Bill', '/bill/' + l.id]]
    : isC
      ? [['purchase', 'truck', 'Purchase', withQuery('/purchase', { party: l.id })], ['pay', 'pay', 'Pay', withQuery('/payment', { party: l.id })], ['stmt', 'list', 'Statement', '/ledger/' + l.id]]
      : [['pay', 'pay', 'Pay', withQuery('/payment', { party: l.id })], ['stmt', 'list', 'Statement', '/ledger/' + l.id]];
  $('#main').innerHTML = `
    <div class="dgrid pf-grid"><div class="dcol pf-left">
    <section class="profile ${l.grp}">
      <div class="pf-top">${avatar(l.name, 'lg')}<div><b>${esc(l.name)}</b><small>${esc([l.name_en, l.phone, { debtor: 'Customer', creditor: 'Supplier', expense: 'Expense' }[l.grp]].filter(Boolean).join(' · '))}</small></div></div>
      <div class="pf-bal"><label>${isD ? (bal >= 0 ? 'बाकी (udhaar)' : 'Advance') : isC ? (bal >= 0 ? 'You owe' : 'Advance given') : 'Total spent'}</label><b>${money(Math.abs(bal))}</b></div>
      ${sparkline(tl.points.slice(-30))}
    </section>
    <section class="pf-acts">
      ${acts.map(([k, ic, lab, href]) => `<a class="pf-act" href="#${href}"><span>${icon(ic)}</span>${lab}</a>`).join('')}
      ${wa ? `<a class="pf-act wa" href="${esc(wa)}" target="_blank" rel="noopener"><span>${icon('wa')}</span>WhatsApp</a>` : ''}
      ${phone.length >= 10 ? `<a class="pf-act" href="tel:${esc(phone)}"><span>${icon('phone')}</span>Call</a>` : ''}
    </section>
    ${l.grp !== 'expense' ? `<section class="stats3">
      <div><label>${isD ? 'Sold' : 'Bought'} this month</label><b>${money(mSales)}</b></div>
      <div><label>${isD ? 'Received' : 'Paid'} this month</label><b>${money(mPaid)}</b></div>
      <div><label>Last ${isD ? 'jama' : 'payment'}</label><b>${(isD ? b.lastReceipt : b.lastPayment) ? esc(niceDate(isD ? b.lastReceipt : b.lastPayment)) : '—'}</b></div>
    </section>` : ''}
    <a class="btn ghost block o9" href="#/ledger/${l.id}">${icon('list', 18)} Full statement (Dr / Cr)</a>
    </div><div class="dcol pf-right">
    <div class="sec-title pf-tl-head">History</div>
    <section class="timeline">
      ${tl.days.length ? tl.days.map((d) => `<div class="tl-day"><span>${esc(niceDate(d.date, { year: true }))}</span><small>Balance ${money(d.balance)}</small></div>
        ${[...d.vouchers].reverse().map((v) => tlItem(v, l)).join('')}`).join('') : ''}
      ${Math.abs(tl.opening) >= 0.01 ? `<div class="tl-day"><span>Opening balance</span><small>${money(tl.opening)}</small></div>` : ''}
      ${!tl.days.length && Math.abs(tl.opening) < 0.01 ? '<div class="empty">No entries yet.</div>' : ''}
    </section>
    </div></div>`;
  $('.timeline').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-del]')?.dataset.del;
    if (!id) return;
    e.preventDefault();
    const v = S.data.vouchers.find((x) => x.id === id);
    if (v) await deleteEntry(v);
  });
}

function tlItem(v, ledger) {
  const e = C.entryOf(v);
  const s = C.ledgerSign(ledger);
  const effect = C.r2(s * (e.dr - e.cr));
  let title = `${VT_SHORT[v.vtype]} #${v.vno ?? ''}`;
  let detail = '';
  if (v.lines?.length) detail = v.lines.map((x) => `${C.qtyStr(x.qty)} ${x.unit} ${S.itemsById.get(x.item_id)?.name || '?'} × ${C.inr(x.rate)}`).join(' · ');
  if (v.vtype === 'sales' || v.vtype === 'purchase') {
    detail += Number(v.settled) > 0 ? ` · paid ${money(v.settled)} ${C.MODE_LABEL[v.mode]}` : ' · udhaar';
  } else if (v.vtype === 'receipt' || v.vtype === 'payment') {
    detail = C.MODE_LABEL[v.mode] + (Number(v.discount) > 0 ? ` · छूट ${money(v.discount)}` : '');
  }
  if (v.narration) detail += ` · ${v.narration}`;
  return `<div class="tl-row"><a class="tl-item ${v.vtype}" href="#/voucher/edit/${v.id}"><span class="e-ic ${v.vtype}">${icon(VT_ICON[v.vtype], 18)}</span>
    <span class="e-main"><b>${esc(title)}${v.vtype === 'sales' || v.vtype === 'purchase' ? ' · ' + money(v.amount) : ''}</b><small>${esc(detail)}</small></span>
    ${effect === 0 && (v.vtype === 'sales' || v.vtype === 'purchase') ? `<span class="e-amt paid">${icon('check', 14)}Paid</span>` : `<span class="e-amt ${effect < 0 ? 'in' : 'up'}">${effect > 0 ? '+' : effect < 0 ? '−' : ''}${money(Math.abs(effect))}</span>`}</a>
    <button class="icon-btn sm tl-del" data-del="${v.id}" aria-label="Delete ${esc(title)}" title="Delete ${esc(title)}">${icon('trash', 17)}</button></div>`;
}

// ---------------------------------------------------------------------
// BILLS tab — pick a customer
// ---------------------------------------------------------------------
function renderBills(parts, q) {
  setTitle('Bills');
  const bal = C.allBalances(S.data);
  const recent = C.recentParties(S.data, ['sales', 'receipt'], 6);
  $('#main').innerHTML = `
    <p class="lead">Pick a customer to make a memo bill and share it on WhatsApp.</p>
    <div class="search-box">${icon('search', 18)}<input type="search" id="bSearch" placeholder="Search customer" value="${esc(q.s || '')}"></div>
    ${recent.length ? `<div class="sec-title">Recent</div><div class="chip-scroll">${recent.map((l) => `<a class="p-chip" href="#/bill/${l.id}">${avatar(l.name, 'sm')}<span>${esc(l.name)}</span></a>`).join('')}</div>` : ''}
    <div class="sec-title">All customers</div>
    <section class="card list-card" id="bList"></section>`;
  const draw = () => {
    const s = $('#bSearch').value.trim().toLowerCase();
    const list = activeLedgers(['debtor'])
      .filter((l) => !s || `${l.name} ${l.name_en || ''} ${l.phone || ''}`.toLowerCase().includes(s))
      .sort((a, b) => (bal.get(b.id)?.balance || 0) - (bal.get(a.id)?.balance || 0));
    $('#bList').innerHTML = list.length ? list.map((l) => {
      const v = bal.get(l.id)?.balance || 0;
      return `<a class="p-row" href="#/bill/${l.id}">${avatar(l.name)}<span class="p-main"><b>${esc(l.name)}</b><small>${esc(l.name_en || '')}</small></span>
        <span class="p-amt ${v > 0 ? 'red' : ''}">${v ? money(Math.abs(v)) : 'Settled'}</span>${icon('chevron', 18)}</a>`;
    }).join('') : '<div class="empty">No customers yet. They are added when you make a sale.</div>';
  };
  draw();
  $('#bSearch').addEventListener('input', debounce(draw, 150));
}

// ---------------------------------------------------------------------
// MORE tab
// ---------------------------------------------------------------------
function renderMore() {
  setTitle('More');
  const row = (href, ic, label, sub, cls = '') => `<a class="m-row" href="${href}"><span class="m-ic ${cls}">${icon(ic, 20)}</span><span class="m-main"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>${icon('chevron', 18)}</a>`;
  const t = today();
  $('#main').innerHTML = `
    <div class="sec-title">Entries</div>
    <section class="card list-card">
      ${row('#/receipt', 'receive', 'Receive money', 'Jama from a customer (F6)', 'receipt')}
      ${row('#/purchase', 'truck', 'Purchase', 'Load from farm / supplier (F9)', 'purchase')}
      ${row('#/payment', 'pay', 'Payment', 'Pay a supplier, hamali, tempo… (F5)', 'payment')}
      ${row('#/wastage', 'waste', 'Wastage', 'Spoilt fruit (F7)', 'wastage')}
      ${row('#' + withQuery('/daybook', { from: t, to: t }), 'book', 'Day Book', 'Every entry of a day')}
    </section>
    <div class="sec-title">Reports</div>
    <section class="card list-card">
      ${row('#/stock', 'box', 'Stock', 'Crates and kg in hand')}
      ${row('#/cashbook', 'wallet', 'Cash / GPay / Bank', 'Money in and out')}
      ${row('#/pl', 'chart', 'Profit & Loss', 'Trading and net profit')}
      ${row('#/ledger', 'list', 'Ledger statement', 'Dr / Cr for any account')}
      ${row('#' + withQuery('/udhaar', { grp: 'creditor' }), 'truck', 'Payables', 'What we owe suppliers')}
    </section>
    <div class="sec-title">Masters</div>
    <section class="card list-card">
      ${row('#/masters', 'users', 'Customers, suppliers & expenses', 'Add, edit, opening balances')}
      ${row('#' + withQuery('/masters', { tab: 'items' }), 'tag', 'Fruits', 'Items, units, opening stock')}
    </section>
    <div class="sec-title">Data</div>
    <section class="card list-card">
      ${row('#/import', 'upload', 'Import customers', 'Paste the udhaar register from a sheet')}
      ${row('#/backup', 'download', 'Export / Backup', 'JSON and Excel (CSV)')}
      ${row('#/settings', 'settings', 'Settings', 'Opening cash, WhatsApp message')}
    </section>
    ${S.store?.kind === 'supabase' ? `<button class="btn ghost block danger-text" id="logoutBtn">${icon('logout', 18)} Logout${S.memberName ? ' (' + esc(S.memberName) + ')' : ''}</button>` : ''}
    <p class="muted center small">N.S. Fruits · v2.2</p>`;
  $('#logoutBtn')?.addEventListener('click', logout);
}


// ---------------------------------------------------------------------
// Removing things added by mistake: entries, fruits, customers
// ---------------------------------------------------------------------
const entryWhat = (v) => `${VT_SHORT[v.vtype]} #${v.vno ?? ''}`;
const usesItem = (v, itemId) => (v.lines || []).some((l) => l.item_id === itemId);
function refreshAfterRemove() { if (!S.dirty) route(); }

/** Deletes one entry after a clear confirmation; offers Undo (saved again as a new entry). */
async function deleteEntry(v, { refresh = true } = {}) {
  if (!canWrite()) { toast('No internet — nothing can be deleted right now', { error: true }); return false; }
  const ledger = v.ledger_id ? S.ledgersById.get(v.ledger_id) : null;
  const what = entryWhat(v);
  const details = [ledger?.name, v.vtype === 'wastage' ? '' : money(v.amount), niceDate(v.vdate, { year: true })].filter(Boolean).join(' · ');
  const ok = await confirmBox(`Delete ${what}?`, `${details}. Balance${v.lines?.length ? ' and stock' : ''} will be corrected automatically.`, 'Delete', true);
  if (!ok) return false;
  try { await S.store.deleteVoucher(v.id); } catch (err) { toast(friendlyError(err), { error: true, ms: 6000 }); return false; }
  S.data.vouchers = S.data.vouchers.filter((x) => x.id !== v.id);
  setData(S.data);
  S.dirty = false;
  haptic(20);
  toast(`${what} deleted`, {
    ms: 8000,
    action: {
      label: 'Undo',
      run: async () => {
        try {
          const back = await S.store.saveVoucher({ ...v, id: undefined, lines: (v.lines || []).map((l) => ({ item_id: l.item_id, qty: l.qty, unit: l.unit, rate: l.rate })) });
          S.data.vouchers.push(back); setData(S.data);
          toast(`Restored as ${entryWhat(back)}`);
          refreshAfterRemove();
        } catch (err) { toast(friendlyError(err), { error: true }); }
      },
    },
  });
  if (refresh) refreshAfterRemove();
  return true;
}

/** Removes a fruit. Unused → deleted for good. Used in entries → hidden from lists (old bills stay correct), with the entries listed so they can be fixed. */
async function removeItem(it) {
  if (!canWrite()) { toast('No internet — nothing can be removed right now', { error: true }); return false; }
  const used = C.sortVouchers(S.data.vouchers.filter((v) => usesItem(v, it.id))).reverse();
  if (!used.length) {
    if (!(await confirmBox(`Delete ${it.name}?`, `${it.name} is not used in any entry, so it will be deleted completely.`, 'Delete', true))) return false;
    try { await S.store.deleteItem(it.id); } catch (err) { toast(friendlyError(err), { error: true, ms: 6000 }); return false; }
    S.data.items = S.data.items.filter((x) => x.id !== it.id);
    setData(S.data);
    toast(`${it.name} deleted`);
    return true;
  }
  const choice = await sheet({
    title: `Remove ${it.name}`,
    body: `<p class="lead">${esc(it.name)} is in <b>${used.length}</b> ${used.length === 1 ? 'entry' : 'entries'}, so its history is kept. You can hide it, or open an entry below to change or delete it first.</p>
      <button class="btn danger solid block" data-c="hide">${icon('x', 18)} Hide ${esc(it.name)} from the sale screen and lists</button>
      <div class="sec-title">Entries with ${esc(it.name)}</div>
      <div class="card list-card rm-list">${used.slice(0, 30).map((v) => `<a class="row-link" href="#/voucher/edit/${v.id}" data-c="open">
        <span>${vchBadge(v)}<b>${esc(S.ledgersById.get(v.ledger_id)?.name || 'Wastage')}</b><small>${esc(niceDate(v.vdate, { year: true }))}</small></span>
        <span class="amt">${v.vtype === 'wastage' ? '' : money(v.amount)}</span></a>`).join('')}</div>
      ${used.length > 30 ? `<p class="muted small">Showing the latest 30 of ${used.length}.</p>` : ''}
      <button class="btn block" data-c="cancel">Cancel</button>`,
    onMount: (el, close) => el.addEventListener('click', (e) => { const c = e.target.closest('[data-c]')?.dataset.c; if (c) close(c); }),
  });
  if (choice !== 'hide') return false;
  try {
    const saved = await S.store.saveItem({ ...it, is_active: false });
    S.data.items[S.data.items.findIndex((x) => x.id === it.id)] = saved;
    setData(S.data);
  } catch (err) { toast(friendlyError(err), { error: true }); return false; }
  toast(`${it.name} hidden. Show it again from Fruits.`);
  return true;
}

/** Removes a customer / supplier. Unused → deleted. With entries → hide, or delete together with all their entries. */
async function removeLedger(l) {
  if (!canWrite()) { toast('No internet — nothing can be removed right now', { error: true }); return false; }
  const used = S.data.vouchers.filter((v) => v.ledger_id === l.id);
  const word = GROUP_WORD[l.grp];
  if (!used.length) {
    const bal = C.ledgerBalance(S.data, l.id);
    if (!(await confirmBox(`Delete ${l.name}?`, `This ${word} has no entries${Math.abs(bal) >= 0.01 ? ` (only an opening balance of ${money(bal)})` : ''}, so it will be deleted completely.`, 'Delete', true))) return false;
    try { await S.store.deleteLedger(l.id); } catch (err) { toast(friendlyError(err), { error: true, ms: 6000 }); return false; }
    S.data.ledgers = S.data.ledgers.filter((x) => x.id !== l.id);
    setData(S.data);
    toast(`${l.name} deleted`);
    return true;
  }
  const sum = (types) => used.filter((v) => types.includes(v.vtype)).reduce((a, v) => a + Number(v.amount), 0);
  const choice = await sheet({
    title: `Remove ${l.name}`,
    body: `<p class="lead">${esc(l.name)} has <b>${used.length}</b> ${used.length === 1 ? 'entry' : 'entries'}${l.grp === 'debtor' ? ` (sales ${money(sum(['sales']))}, jama ${money(sum(['receipt']))})` : ''}.</p>
      <button class="btn block" data-c="hide">${icon('x', 18)} Hide from lists <small class="muted">— keeps the entries</small></button>
      <button class="btn danger solid block" data-c="all">${icon('trash', 18)} Delete ${esc(l.name)} and ${used.length === 1 ? 'its entry' : `all ${used.length} entries`}</button>
      <p class="muted small">Use “delete all” only if this ${word} was added by mistake. To remove one wrong entry, open it from the ${word}'s page and tap Delete.</p>
      <button class="btn block" data-c="cancel">Cancel</button>`,
    onMount: (el, close) => el.addEventListener('click', (e) => { const c = e.target.closest('[data-c]')?.dataset.c; if (c) close(c); }),
  });
  if (choice === 'hide') {
    try {
      const saved = await S.store.saveLedger({ ...l, is_active: false });
      S.data.ledgers[S.data.ledgers.findIndex((x) => x.id === l.id)] = saved;
      setData(S.data);
    } catch (err) { toast(friendlyError(err), { error: true }); return false; }
    toast(`${l.name} hidden. Show again from Customers & suppliers.`);
    return true;
  }
  if (choice !== 'all') return false;
  if (!(await confirmBox('This cannot be undone', `Delete ${l.name} and ${used.length} ${used.length === 1 ? 'entry' : 'entries'} for good? Stock and reports will change.`, `Delete all ${used.length + 1}`, true))) return false;
  try { await S.store.deleteLedgerWithEntries(l.id); } catch (err) { toast(friendlyError(err), { error: true, ms: 6000 }); return false; }
  S.data.vouchers = S.data.vouchers.filter((v) => v.ledger_id !== l.id);
  S.data.ledgers = S.data.ledgers.filter((x) => x.id !== l.id);
  setData(S.data);
  toast(`${l.name} and ${used.length} ${used.length === 1 ? 'entry' : 'entries'} deleted`);
  return true;
}

// ---------------------------------------------------------------------
// Pickers & quick creation (used by the sale and money screens)
// ---------------------------------------------------------------------
const GROUP_WORD = { debtor: 'customer', creditor: 'supplier', expense: 'expense' };

/** Full-screen customer/supplier picker with search and inline "create new". Resolves with a ledger id. */
function pickParty({ groups, title, createGrp }) {
  const bal = C.allBalances(S.data);
  return sheet({
    title,
    full: true,
    body: `<div class="search-box big">${icon('search', 18)}<input type="search" id="ppSearch" placeholder="Type name in Hindi or English" autocomplete="off"></div>
      <div id="ppNew"></div>
      <div class="list-card" id="ppList"></div>`,
    onMount: (el, close) => {
      const input = $('#ppSearch', el);
      const draw = () => {
        const s = input.value.trim().toLowerCase();
        const list = activeLedgers(groups).filter((l) => !s || `${l.name} ${l.name_en || ''} ${l.phone || ''}`.toLowerCase().includes(s));
        const exact = list.some((l) => l.name.toLowerCase() === s);
        $('#ppNew', el).innerHTML = s && !exact
          ? `<button class="p-row create" id="ppCreate"><span class="av add">${icon('plus', 20)}</span><span class="p-main"><b>Add “${esc(input.value.trim())}”</b><small>New ${GROUP_WORD[createGrp]}</small></span></button>`
          : `<button class="p-row create" id="ppCreate"><span class="av add">${icon('plus', 20)}</span><span class="p-main"><b>New ${GROUP_WORD[createGrp]}</b><small>Name, phone, old udhaar</small></span></button>`;
        $('#ppList', el).innerHTML = list.slice(0, 200).map((l) => {
          const v = bal.get(l.id)?.balance || 0;
          return `<button class="p-row" data-id="${l.id}">${avatar(l.name)}<span class="p-main"><b>${esc(l.name)}</b><small>${esc([l.name_en, l.phone].filter(Boolean).join(' · ') || GROUP_WORD[l.grp])}</small></span><span class="p-amt ${v > 0 && l.grp === 'debtor' ? 'red' : ''}">${v ? esc(balWords(l, v)) : ''}</span></button>`;
        }).join('') || (s ? '' : '<div class="empty">No entries yet. Add the first one above.</div>');
        $('#ppCreate', el).onclick = async () => {
          const id = await createLedgerSheet({ name: input.value.trim(), grp: createGrp, groups });
          if (id) close(id);
        };
      };
      $('#ppList', el).addEventListener('click', (e) => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) { haptic(); close(id); } });
      input.addEventListener('input', draw);
      draw();
      setTimeout(() => input.focus(), 280);
    },
  });
}

/** Sheet to create a customer / supplier / expense ledger. Resolves with the new id. */
function createLedgerSheet({ name = '', grp = 'debtor', groups = [grp] }) {
  return sheet({
    title: `New ${GROUP_WORD[grp]}`,
    body: `<form class="form" id="clForm" novalidate>
      ${groups.length > 1 ? `<div class="seg wide" id="clGrp">${groups.map((g) => `<button type="button" data-g="${g}" class="${g === grp ? 'on' : ''}">${GROUP_WORD[g][0].toUpperCase() + GROUP_WORD[g].slice(1)}</button>`).join('')}</div>` : ''}
      <div class="field"><label>Name * <small class="muted">(Hindi or English — saved in Hindi)</small></label><input id="clName" value="${esc(name)}" placeholder="e.g. शादाब or Shadab" required></div>
      <div class="field"><label>Name in English (for search)</label><input id="clEn" placeholder="e.g. Shadab"></div>
      <div class="field" id="clPhoneW"><label>Mobile (for WhatsApp)</label><input id="clPhone" type="tel" inputmode="tel" placeholder="10-digit mobile"></div>
      <div class="field" id="clOpenW"><label id="clOpenL">Old udhaar before this app (पिछला बाकी)</label><input id="clOpen" type="number" inputmode="decimal" placeholder="0"></div>
      <div class="form-errors" id="clErr" hidden></div>
      <button class="btn primary block" type="submit">Save</button></form>`,
    onMount: (el, close) => {
      let g = grp;
      const sync = () => {
        $('#clOpenW', el).hidden = g === 'expense';
        $('#clPhoneW', el).hidden = g === 'expense';
        $('#clOpenL', el).textContent = g === 'creditor' ? 'Old payable before this app' : 'Old udhaar before this app (पिछला बाकी)';
      };
      $('#clGrp', el)?.addEventListener('click', (e) => {
        const x = e.target.closest('[data-g]')?.dataset.g;
        if (!x) return;
        g = x;
        $$('#clGrp button', el).forEach((b) => b.classList.toggle('on', b.dataset.g === g));
        sync();
      });
      sync();
      const ha = hindiAssist(el, '#clName', '#clEn', { fruit: false });
      $('#clForm', el).onsubmit = async (e) => {
        e.preventDefault();
        const l = { ...ha.resolve(), grp: g, phone: $('#clPhone', el).value.trim(), opening_balance: g === 'expense' ? 0 : Number($('#clOpen', el).value) || 0 };
        const err = $('#clErr', el);
        if (!l.name) { err.hidden = false; err.textContent = 'Name is required'; return; }
        try {
          const saved = await S.store.saveLedger(l);
          S.data.ledgers.push(saved);
          setData(S.data);
          toast(`${saved.name} added`);
          close(saved.id);
        } catch (ex) { err.hidden = false; err.textContent = friendlyError(ex); }
      };
      setTimeout(() => (name ? $('#clEn', el) : $('#clName', el)).focus(), 280);
    },
  });
}

/** Sheet to create a fruit (stock item). Resolves with the new id. */
function createItemSheet(name = '') {
  return sheet({
    title: 'New fruit',
    body: `<form class="form" id="ciForm" novalidate>
      <div class="field"><label>Fruit name * <small class="muted">(Hindi or English — saved in Hindi)</small></label><input id="ciName" value="${esc(name)}" placeholder="e.g. सेब or Apple" required></div>
      <div class="field"><label>Name in English (for search)</label><input id="ciEn" placeholder="e.g. Apple"></div>
      <div class="field"><label>Usual unit</label><div class="seg wide" id="ciUnit">${C.UNITS.map((u, i) => `<button type="button" data-u="${u}" class="${i === 0 ? 'on' : ''}">${u}</button>`).join('')}</div></div>
      <div class="form-errors" id="ciErr" hidden></div>
      <button class="btn primary block" type="submit">Save</button></form>`,
    onMount: (el, close) => {
      let unit = 'crate';
      $('#ciUnit', el).onclick = (e) => {
        const u = e.target.closest('[data-u]')?.dataset.u;
        if (!u) return;
        unit = u;
        $$('#ciUnit button', el).forEach((b) => b.classList.toggle('on', b.dataset.u === u));
      };
      const ha = hindiAssist(el, '#ciName', '#ciEn', { fruit: true });
      $('#ciForm', el).onsubmit = async (e) => {
        e.preventDefault();
        const it = { ...ha.resolve(), default_unit: unit, kg_per_crate: null, opening: {} };
        const err = $('#ciErr', el);
        if (!it.name) { err.hidden = false; err.textContent = 'Name is required'; return; }
        try {
          const saved = await S.store.saveItem(it);
          S.data.items.push(saved);
          setData(S.data);
          toast(`${saved.name} added`);
          close(saved.id);
        } catch (ex) { err.hidden = false; err.textContent = friendlyError(ex); }
      };
      setTimeout(() => $('#ciName', el).focus(), 280);
    },
  });
}

/** Party card at the top of entry screens: chosen party, or recent chips + search. */
function partyBoxHtml(f, { groups, label, recentTypes }) {
  if (f.ledger_id) {
    const l = S.ledgersById.get(f.ledger_id);
    const b = C.ledgerBalance(S.data, f.ledger_id);
    return `<div class="party-sel">${avatar(l?.name)}<div class="ps-main"><b>${esc(l?.name || '?')}</b><small class="${b > 0 && l?.grp === 'debtor' ? 'red' : ''}">${esc(balWords(l, b))}</small></div>
      <button class="btn sm" id="partyChange">Change</button></div>`;
  }
  const recent = C.recentParties(S.data, recentTypes, 10).filter((l) => groups.includes(l.grp));
  const fill = recent.length < 6 ? activeLedgers(groups).filter((l) => !recent.includes(l)).slice(0, 8 - recent.length) : [];
  const chips = [...recent, ...fill];
  return `<button class="party-pick" id="partyPick">${icon('search', 20)}<span>${esc(label)}</span>${icon('chevron', 18)}</button>
    ${chips.length ? `<div class="chip-scroll">${chips.map((l) => `<button class="p-chip" data-pid="${l.id}">${avatar(l.name, 'sm')}<span>${esc(l.name)}</span></button>`).join('')}</div>` : ''}`;
}

function bindPartyBox(f, opts, onChange) {
  const box = $('#partyBox');
  const open = async () => {
    const id = await pickParty({ groups: opts.groups, title: opts.label, createGrp: opts.createGrp });
    if (id) { f.ledger_id = id; S.dirty = true; onChange(); }
  };
  box.onclick = (e) => {
    if (e.target.closest('#partyPick, #partyChange')) return open();
    const pid = e.target.closest('[data-pid]')?.dataset.pid;
    if (pid) { haptic(); f.ledger_id = pid; S.dirty = true; onChange(); }
  };
}

/** Date chip: shows "Today"; tapping opens the native date picker. */
function dateChipHtml(iso) {
  return `<label class="chip date-chip">${icon('calendar', 16)}<span id="dateText">${esc(niceDate(iso))}</span><input type="date" id="vDate" value="${esc(iso)}" aria-label="Date"></label>`;
}

/** Shares a memo bill PNG (WhatsApp etc.), or downloads it where sharing files is not supported. */
async function shareMemo(ledger, from, to) {
  const m = C.memoBill(S.data, ledger.id, from, to, today());
  const canvas = document.createElement('canvas');
  await drawMemoBill(canvas, m);
  const blob = await canvasBlob(canvas);
  const fileName = `${(ledger.name_en || 'customer').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_memo_${C.billDate(today()).replaceAll('/', '-')}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'N.S. Fruits memo', text: `${ledger.name} — बाकी ₹${C.inr(m.baki)}` }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('Bill image downloaded — attach it in WhatsApp');
}

/** Default memo period: from the day after the last jama (or the 1st of the month) to today. */
function defaultBillFrom(data, ledgerId, upto) {
  const b = C.allBalances(data).get(ledgerId);
  const t = today();
  let from = b?.lastReceipt ? C.addDays(b.lastReceipt, 1) : t.slice(0, 8) + '01';
  if (from > upto) from = upto;
  return from;
}

// ---------------------------------------------------------------------
// SALE / PURCHASE / WASTAGE — tap fruits, cart, pay, save
// ---------------------------------------------------------------------
function renderVoucherRoute(parts) {
  const v = S.data.vouchers.find((x) => x.id === parts[2]);
  if (parts[1] !== 'edit' || !v) { setTitle('Entry'); $('#main').innerHTML = '<div class="card">This entry was deleted or is not loaded yet.</div>'; return; }
  if (['sales', 'purchase', 'wastage'].includes(v.vtype)) renderPOS(v.vtype, ['', 'edit', v.id], {});
  else renderMoney(v.vtype, ['', 'edit', v.id], {});
}

const POS_TEXT = {
  sales: { title: 'New sale', edit: 'Edit sale', party: 'Select customer', groups: ['debtor'], createGrp: 'debtor', recent: ['sales', 'receipt'], fruits: 'Tap fruits to add', pay: 'Payment', paidVerb: 'Received' },
  purchase: { title: 'New purchase', edit: 'Edit purchase', party: 'Select supplier', groups: ['creditor'], createGrp: 'creditor', recent: ['purchase', 'payment'], fruits: 'Fruits in this load', pay: 'Paid to supplier', paidVerb: 'Paid' },
  wastage: { title: 'Wastage', edit: 'Edit wastage', fruits: 'Spoilt fruits' },
};

function renderPOS(kind, parts, q) {
  const T = POS_TEXT[kind];
  const isEdit = parts[1] === 'edit';
  const existing = isEdit ? S.data.vouchers.find((v) => v.id === parts[2]) : null;
  if (isEdit && !existing) { setTitle(T.edit); $('#main').innerHTML = '<div class="card">This entry was deleted or is not loaded yet.</div>'; return; }
  const f = existing ? structuredClone(existing) : {
    vtype: kind, vdate: q.date || S.lastDate || today(), ledger_id: q.party || null, lines: [], mode: 'credit', settled: 0, narration: '',
  };
  f.lines = (f.lines || []).map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit: l.unit, rate: Number(l.rate) || 0 }));
  let paidFull = !!existing && Number(existing.settled) > 0 && Number(existing.settled) === Number(existing.amount);
  const base = isEdit ? { ...S.data, vouchers: S.data.vouchers.filter((v) => v.id !== f.id) } : S.data;
  setTitle(isEdit ? `${T.edit} #${f.vno}` : T.title);
  if (isEdit) {
    setHeaderActions([{ icon: 'trash', act: 'delete', label: 'Delete this entry' }], async () => {
      if (await deleteEntry(existing, { refresh: false })) goBack();
    });
  }
  const total = () => C.linesTotal(f.lines.filter((l) => Number(l.qty) > 0));

  $('#main').className = 'pos-page';
  $('#main').innerHTML = `
    <div class="dgrid pos-grid"><div class="dcol pos-left">
    ${kind !== 'wastage' ? '<section class="card party-box" id="partyBox"></section>' : ''}
    <div class="meta-row">${dateChipHtml(f.vdate)}<button class="chip" id="noteBtn">${icon('note', 16)}<span>${f.narration ? 'Note ✓' : 'Add note'}</span></button></div>
    <div id="noteWrap" ${f.narration ? '' : 'hidden'}><textarea id="vNarr" rows="2" placeholder="Note (optional)">${esc(f.narration || '')}</textarea></div>
    <section class="sec">
      <div class="sec-head"><b>${T.fruits}</b><button class="chip sm-chip" id="tileEdit" title="Remove a fruit added by mistake">${icon('edit', 15)}<span>Edit</span></button><div class="mini-search">${icon('search', 16)}<input id="tileSearch" type="search" placeholder="Search" aria-label="Search fruits"></div></div>
      <div class="tiles" id="tiles"></div>
    </section>
    </div><div class="dcol pos-right">
    <div class="cart-empty" id="cartEmpty">${icon('plus', 26)}<b>Cart is empty</b><small>Click a fruit on the left to add it${kind === 'wastage' ? '' : '. Quantity and rate can be typed.'}</small></div>
    <section class="sec" id="cartSec"><div class="sec-head"><b>Cart</b><small id="cartCount"></small></div><div id="cart"></div></section>
    ${kind !== 'wastage' ? '<section class="card pay" id="paySec"></section>' : ''}
    ${kind === 'sales' ? `<section class="card preview" id="previewSec">
      <div class="card-head"><b>${icon('eye', 18)} Live bill preview</b><button class="chip" id="pvToggle">Hide</button></div>
      <div id="pvBody"><div class="pv-wrap"><canvas id="pvCanvas"></canvas><div class="pv-empty" id="pvEmpty">Choose a customer and add fruits to see the bill.</div></div></div></section>` : ''}
    <div class="form-errors" id="vErrors" hidden></div>
    ${isEdit ? `<button class="btn danger block del-entry" id="delEntry">${icon('trash', 18)} Delete this entry</button>` : ''}
    </div></div>`;
  $('#delEntry')?.addEventListener('click', async () => { if (await deleteEntry(existing, { refresh: false })) goBack(); });

  setBarHtml(`<div class="bar-total"><small id="barCount">No items</small><b id="barTotal">${kind === 'wastage' ? '' : '₹0'}</b></div>
    <button class="ab primary" data-act="save" ${canWrite() ? '' : 'disabled'}>${icon('check', 20)} ${isEdit ? 'Update' : 'Save'}</button>`);
  bindBar((a) => a === 'save' && save());

  // ---- party ----
  const drawParty = () => {
    if (kind === 'wastage') return;
    $('#partyBox').innerHTML = partyBoxHtml(f, { groups: T.groups, label: T.party, recentTypes: T.recent });
    $('#partyBox').classList.toggle('chosen', !!f.ledger_id);
  };
  if (kind !== 'wastage') {
    bindPartyBox(f, { groups: T.groups, label: T.party, createGrp: T.createGrp }, () => {
      drawParty(); fillRates(); drawCart(); drawPay(); preview();
    });
  }

  // ---- fruit tiles ----
  let stockMap = new Map();
  const computeStock = () => {
    stockMap = new Map();
    for (const r of C.stockSummary(base, null, f.vdate).rows) stockMap.set(r.item.id, r.units);
  };
  const stockText = (item) => {
    const units = stockMap.get(item.id) || [];
    const u = units.find((x) => x.unit === item.default_unit) || units.find((x) => x.closingQty);
    return u ? `${C.qtyStr(u.closingQty)} ${u.unit}` : `0 ${item.default_unit}`;
  };
  const drawTiles = () => {
    const s = ($('#tileSearch').value || '').trim().toLowerCase();
    const items = C.frequentItems(S.data, kind === 'wastage' ? 'sales' : kind).filter((i) => !s || `${i.name} ${i.name_en || ''}`.toLowerCase().includes(s));
    const inCart = new Map();
    f.lines.forEach((l) => inCart.set(l.item_id, (inCart.get(l.item_id) || 0) + Number(l.qty)));
    $('#tiles').classList.toggle('editing', tileEdit);
    $('#tileEdit').classList.toggle('on', tileEdit);
    $('#tileEdit span').textContent = tileEdit ? 'Done' : 'Edit';
    $('#tiles').innerHTML = (tileEdit ? '<div class="tile-note">Tap ✕ on a fruit to remove it. Tap Done when finished.</div>' : '') + items.map((i) => {
      const n = inCart.get(i.id);
      const st = stockText(i);
      return `<button class="tile ${n ? 'in' : ''}" data-id="${i.id}">${tileEdit ? `<span class="t-rm" data-rm="${i.id}" role="button" aria-label="Remove ${esc(i.name)}">${icon('x', 15)}</span>` : ''}<span class="t-name">${esc(i.name)}</span><span class="t-en">${esc(i.name_en || i.default_unit)}</span>
        <span class="t-stock ${st.startsWith('-') ? 'neg' : ''}">${esc(st)}</span>${n ? `<span class="t-badge">${C.qtyStr(n)}</span>` : ''}</button>`;
    }).join('') + (tileEdit ? '' : `<button class="tile add" id="tileNew">${icon('plus', 22)}<span class="t-name">${s ? 'Add “' + esc($('#tileSearch').value.trim()) + '”' : 'New fruit'}</span></button>`);
  };
  let tileEdit = false;
  $('#tileEdit').addEventListener('click', () => { tileEdit = !tileEdit; drawTiles(); });
  const removeTile = async (id) => {
    const it = S.itemsById.get(id);
    if (!it || !(await removeItem(it))) return;
    if (f.lines.some((l) => l.item_id === id)) { f.lines = f.lines.filter((l) => l.item_id !== id); S.dirty = true; drawCart(); drawPay(); preview(); }
    computeStock(); drawTiles();
  };
  // Right-click (desktop) or long-press (phone) on a fruit also offers removal.
  $('#tiles').addEventListener('contextmenu', (e) => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) { e.preventDefault(); removeTile(id); } });
  $('#tiles').addEventListener('click', async (e) => {
    if (e.target.closest('#tileNew')) {
      const id = await createItemSheet($('#tileSearch').value.trim());
      if (id) { $('#tileSearch').value = ''; computeStock(); addItem(id); }
      return;
    }
    const rm = e.target.closest('[data-rm]')?.dataset.rm;
    if (rm) { removeTile(rm); return; }
    const id = e.target.closest('[data-id]')?.dataset.id;
    if (id && tileEdit) { removeTile(id); return; }
    if (id) { addItem(id); const tEl = e.target.closest('.tile'); tEl.classList.remove('bump'); void tEl.offsetWidth; tEl.classList.add('bump'); }
  });
  $('#tileSearch').addEventListener('input', drawTiles);
  $('#tileSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = $('#tiles .tile[data-id]');
    if (first) { addItem(first.dataset.id); e.target.value = ''; drawTiles(); }
    else $('#tileNew')?.click();
  });

  const lastRateFor = (itemId, unit) => (kind === 'wastage' ? 0 : (f.ledger_id ? C.lastRate(S.data, itemId, unit, kind, f.ledger_id) : null) ?? C.lastRate(S.data, itemId, unit, kind));
  async function addItem(id) {
    haptic();
    const it = S.itemsById.get(id);
    if (!it) return;
    let line = f.lines.find((l) => l.item_id === id);
    let isNew = false;
    if (line) line.qty = C.r2(Number(line.qty) + 1);
    else {
      line = { item_id: id, qty: 1, unit: it.default_unit, rate: lastRateFor(id, it.default_unit) ?? 0 };
      f.lines.push(line);
      isNew = true;
    }
    S.dirty = true;
    drawTiles(); drawCart(isNew ? f.lines.length - 1 : null); drawPay(); preview();
    if (isNew && kind !== 'wastage' && !line.rate) {
      const r = await keypad({ title: `Rate for ${it.name}`, prefix: '₹', suffix: `/ ${line.unit}`, hint: 'No earlier rate found for this fruit' });
      if (r !== null) { line.rate = r; drawCart(); drawPay(); preview(); }
    }
  }
  function fillRates() {
    for (const l of f.lines) if (!Number(l.rate)) l.rate = lastRateFor(l.item_id, l.unit) ?? 0;
  }

  // ---- cart ----
  function drawCart(flashIndex = null) {
    const cart = $('#cart');
    $('#cartSec').hidden = !f.lines.length;
    $('#cartEmpty').hidden = !!f.lines.length;
    $('#cartCount').textContent = f.lines.length ? `${f.lines.length} ${f.lines.length === 1 ? 'fruit' : 'fruits'}` : '';
    cart.innerHTML = f.lines.map((l, i) => {
      const it = S.itemsById.get(l.item_id);
      const amt = C.r2(Number(l.qty) * Number(l.rate));
      return `<div class="cl ${i === flashIndex ? 'flash' : ''}" data-i="${i}">
        <div class="cl-top"><b>${esc(it?.name || '?')}</b><small>${esc(it?.name_en || '')}</small><button class="icon-btn sm cl-del" data-a="del" aria-label="Remove">${icon('x', 18)}</button></div>
        <div class="u-chips">${C.UNITS.map((u) => `<button class="u-chip ${u === l.unit ? 'on' : ''}" data-a="unit" data-u="${u}">${u}</button>`).join('')}</div>
        <div class="cl-bottom">
          <div class="stepper"><button data-a="minus" aria-label="Less">−</button><button class="st-val" data-a="qty">${C.qtyStr(l.qty)}</button><button data-a="plus" aria-label="More">+</button></div>
          ${kind !== 'wastage' ? `<span class="times">×</span><button class="rate-btn ${Number(l.rate) ? '' : 'need'}" data-a="rate">${Number(l.rate) ? '₹' + C.inr(l.rate) : 'Set rate'}</button>
          <b class="cl-amt">${money(amt)}</b>` : ''}
        </div></div>`;
    }).join('');
    const tot = total();
    $('#barTotal').textContent = kind === 'wastage' ? '' : money(tot);
    const qtyByUnit = {};
    f.lines.forEach((l) => { qtyByUnit[l.unit] = C.r2((qtyByUnit[l.unit] || 0) + Number(l.qty)); });
    $('#barCount').textContent = f.lines.length ? Object.entries(qtyByUnit).map(([u, n]) => `${C.qtyStr(n)} ${u}`).join(' · ') : 'No items';
  }
  $('#cart').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-a]');
    if (!btn) return;
    const i = Number(btn.closest('[data-i]').dataset.i);
    const l = f.lines[i];
    const it = S.itemsById.get(l.item_id);
    const a = btn.dataset.a;
    S.dirty = true;
    if (a === 'plus') { haptic(); l.qty = C.r2(Number(l.qty) + 1); }
    if (a === 'minus') {
      haptic();
      if (Number(l.qty) > 1) l.qty = C.r2(Number(l.qty) - 1);
      else { f.lines.splice(i, 1); }
    }
    if (a === 'del') { haptic(15); f.lines.splice(i, 1); }
    if (a === 'unit') { l.unit = btn.dataset.u; const r = lastRateFor(l.item_id, l.unit); if (r !== null) l.rate = r; }
    if (a === 'qty') { const v = await keypad({ title: `Quantity — ${it?.name || ''}`, value: l.qty, suffix: l.unit }); if (v !== null) { if (v > 0) l.qty = v; else f.lines.splice(i, 1); } }
    if (a === 'rate') {
      const last = lastRateFor(l.item_id, l.unit);
      const v = await keypad({ title: `Rate — ${it?.name || ''}`, value: l.rate, prefix: '₹', suffix: `/ ${l.unit}`, hint: last ? `Last rate: ₹${C.inr(last)}` : '' });
      if (v !== null) l.rate = v;
    }
    drawTiles(); drawCart(); drawPay(); preview();
  });

  // ---- payment ----
  function drawPay() {
    if (kind === 'wastage') return;
    $('#paySec').hidden = !f.lines.length;
    const tot = total();
    if (f.mode !== 'credit' && paidFull) f.settled = tot;
    if (Number(f.settled) > tot) f.settled = tot;
    const ledger = f.ledger_id ? S.ledgersById.get(f.ledger_id) : null;
    const cur = ledger ? C.ledgerBalance(base, ledger.id) : 0;
    const due = C.r2(tot - (f.mode === 'credit' ? 0 : Number(f.settled) || 0));
    const after = ledger ? C.r2(cur + due) : null;
    $('#paySec').innerHTML = `<div class="card-head"><b>${T.pay}</b></div>
      <div class="seg wide modes" id="modeSeg">${['credit', 'cash', 'gpay', 'bank'].map((m) => `<button data-m="${m}" class="${f.mode === m ? 'on' : ''}">${m === 'credit' ? 'Udhaar' : C.MODE_LABEL[m]}</button>`).join('')}</div>
      ${f.mode !== 'credit' ? `<div class="paid-row"><span>${T.paidVerb}</span><button class="amount-btn" id="paidAmt">${money(f.settled || 0)}</button>
        <button class="chip ${paidFull ? 'on' : ''}" id="paidFull">Full</button></div>` : ''}
      <div class="due-line">${due > 0 ? `<span>${kind === 'sales' ? 'Udhaar on this bill' : 'Payable on this bill'}</span><b class="red">${money(due)}</b>` : `<span>Fully paid</span><b class="green">${icon('check', 18)}</b>`}</div>
      ${ledger ? `<div class="due-line muted"><span>${ledger.name}'s new balance</span><b>${esc(balWords(ledger, after))}</b></div>` : ''}`;
  }
  $('#paySec')?.addEventListener('click', async (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m) {
      haptic();
      f.mode = m;
      if (m === 'credit') { f.settled = 0; paidFull = false; }
      else if (!Number(f.settled)) { paidFull = true; f.settled = total(); }
      S.dirty = true; drawPay(); preview();
      return;
    }
    if (e.target.closest('#paidFull')) { paidFull = true; f.settled = total(); drawPay(); preview(); return; }
    if (e.target.closest('#paidAmt')) {
      const v = await keypad({ title: `${T.paidVerb} now`, value: f.settled, prefix: '₹', hint: `Bill total ${money(total())}` });
      if (v !== null) { f.settled = Math.min(v, total()); paidFull = f.settled === total(); if (!f.settled) { f.mode = 'credit'; } S.dirty = true; drawPay(); preview(); }
    }
  });

  // ---- live memo bill preview ----
  let pvOpen = LS.get('nsf_pv_open', true);
  const pvToggle = $('#pvToggle');
  const setPv = () => { if (!pvToggle) return; $('#pvBody').hidden = !pvOpen; pvToggle.textContent = pvOpen ? 'Hide' : 'Show'; };
  pvToggle?.addEventListener('click', () => { pvOpen = !pvOpen; LS.set('nsf_pv_open', pvOpen); setPv(); preview(); });
  setPv();
  let pvTimer = null;
  function preview() {
    if (kind !== 'sales' || !pvOpen) return;
    clearTimeout(pvTimer);
    pvTimer = setTimeout(async () => {
      const lines = f.lines.filter((l) => Number(l.qty) > 0);
      const empty = !f.ledger_id || !lines.length;
      $('#pvEmpty').hidden = !empty;
      $('#pvCanvas').hidden = empty;
      if (empty) return;
      const draft = { id: '__draft', vtype: 'sales', vno: '', vdate: f.vdate, ledger_id: f.ledger_id, amount: total(), settled: f.mode === 'credit' ? 0 : Number(f.settled) || 0, discount: 0, mode: f.mode, created_at: new Date().toISOString(), lines };
      const data2 = { ...base, vouchers: [...base.vouchers, draft] };
      const t = today();
      const to = f.vdate > t ? f.vdate : t;
      const from = defaultBillFrom(base, f.ledger_id, f.vdate);
      await drawMemoBill($('#pvCanvas'), C.memoBill(data2, f.ledger_id, from, to, t));
    }, 220);
  }

  // ---- date & note ----
  $('#vDate').addEventListener('change', (e) => {
    if (!e.target.value) return;
    f.vdate = e.target.value; S.dirty = true;
    $('#dateText').textContent = niceDate(f.vdate);
    computeStock(); drawTiles(); preview();
  });
  $('#noteBtn').addEventListener('click', () => { $('#noteWrap').hidden = !$('#noteWrap').hidden; if (!$('#noteWrap').hidden) $('#vNarr').focus(); });
  $('#vNarr').addEventListener('input', (e) => { f.narration = e.target.value; S.dirty = true; });

  // ---- save ----
  let saving = false;
  async function save() {
    if (saving) return;
    if (!canWrite()) { toast('No internet — this entry cannot be saved right now', { error: true }); return; }
    const v = {
      id: f.id, vtype: kind, vdate: f.vdate, ledger_id: kind === 'wastage' ? null : f.ledger_id,
      settled: f.mode === 'credit' ? 0 : Number(f.settled) || 0, discount: 0, mode: f.mode, narration: f.narration,
      lines: f.lines.filter((l) => Number(l.qty) > 0).map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit: l.unit, rate: kind === 'wastage' ? 0 : Number(l.rate) || 0 })),
    };
    if (!v.settled) v.mode = 'credit';
    const errs = C.validateVoucher(v, S.data);
    if (kind !== 'wastage' && v.lines.some((l) => !l.rate)) errs.push('Set the rate for every fruit');
    const box = $('#vErrors');
    if (errs.length) {
      box.hidden = false;
      box.innerHTML = errs.map((x) => `<div>• ${esc(x)}</div>`).join('');
      toast(errs[0], { error: true });
      if (!f.ledger_id && kind !== 'wastage') $('#partyBox').classList.add('shake');
      setTimeout(() => $('#partyBox')?.classList.remove('shake'), 500);
      return;
    }
    box.hidden = true;
    saving = true;
    const btn = $('[data-act="save"]');
    btn.disabled = true; btn.classList.add('busy');
    try {
      const saved = await S.store.saveVoucher(v);
      const i = S.data.vouchers.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.data.vouchers[i] = saved; else S.data.vouchers.push(saved);
      setData(S.data);
      S.dirty = false;
      S.lastDate = saved.vdate;
      haptic(25);
      await savedSheet(saved, isEdit);
    } catch (err) {
      toast(friendlyError(err), { error: true, ms: 6000 });
    } finally {
      saving = false;
      if (btn.isConnected) { btn.disabled = !canWrite(); btn.classList.remove('busy'); }
    }
  }

  computeStock(); drawParty(); drawTiles(); drawCart(); drawPay(); preview();
}

/** "Saved" sheet with the next steps (share bill, new entry, done). */
async function savedSheet(saved, isEdit) {
  const ledger = saved.ledger_id ? S.ledgersById.get(saved.ledger_id) : null;
  const kindRoute = { sales: '/sale', purchase: '/purchase', wastage: '/wastage', receipt: '/receipt', payment: '/payment' }[saved.vtype];
  const canBill = ledger && ledger.grp === 'debtor';
  const bal = ledger ? C.ledgerBalance(S.data, ledger.id) : 0;
  const choice = await sheet({
    cls: 'done-sheet',
    body: `<div class="done-anim">${icon('check', 44)}</div>
      <h2>${VT_SHORT[saved.vtype]} #${saved.vno} ${isEdit ? 'updated' : 'saved'}</h2>
      <p>${ledger ? esc(ledger.name) + ' · ' : ''}${saved.vtype === 'wastage' ? 'Stock updated' : money(saved.amount)}</p>
      ${ledger ? `<p class="done-bal">${esc(balWords(ledger, bal))}</p>` : ''}
      <div class="done-btns">
        ${canBill ? `<button class="btn wa block" data-c="share">${icon('wa', 20)} Share bill on WhatsApp</button>` : ''}
        ${isEdit ? '' : `<button class="btn primary block" data-c="new">${icon('plus', 20)} New ${VT_SHORT[saved.vtype].toLowerCase()}</button>`}
        <button class="btn block" data-c="done">Done</button>
        <button class="btn ghost block danger-text" data-c="undo">${icon('trash', 18)} ${isEdit ? 'Delete this entry' : 'Mistake? Undo this entry'}</button>
      </div>`,
    onMount: (el, close) => { el.addEventListener('click', (e) => { const c = e.target.closest('[data-c]')?.dataset.c; if (c) close(c); }); },
  });
  if (choice === 'undo') {
    if (await deleteEntry(saved, { refresh: false })) {
      if (isEdit) goBack();
      else if (parseHash().parts[0] === kindRoute.slice(1)) route(); else go(kindRoute);
    } else if (!isEdit) go(ledger ? '/party/' + ledger.id : '/home');
    else goBack();
    return;
  }
  if (choice === 'share' && ledger) {
    const t = today();
    const to = saved.vdate > t ? saved.vdate : t;
    const base = { ...S.data, vouchers: S.data.vouchers.filter((v) => v.id !== saved.id) };
    await shareMemo(ledger, defaultBillFrom(base, ledger.id, saved.vdate), to);
    go(ledger ? '/party/' + ledger.id : '/home');
  } else if (choice === 'new') {
    if (parseHash().parts[0] === kindRoute.slice(1) && !isEdit) route(); else go(kindRoute);
  } else if (isEdit) {
    goBack();
  } else {
    go(ledger ? '/party/' + ledger.id : '/home');
  }
}

// ---------------------------------------------------------------------
// RECEIVE / PAY money — big amount and number pad
// ---------------------------------------------------------------------
const MONEY_TEXT = {
  receipt: { title: 'Receive money', edit: 'Edit receipt', party: 'Who paid?', groups: ['debtor', 'creditor'], createGrp: 'debtor', recent: ['sales', 'receipt'], label: 'Amount received', disc: 'छूट / discount given' },
  payment: { title: 'Payment', edit: 'Edit payment', party: 'Paid to?', groups: ['creditor', 'expense', 'debtor'], createGrp: 'creditor', recent: ['purchase', 'payment'], label: 'Amount paid', disc: 'Discount received' },
};

function renderMoney(kind, parts, q) {
  const T = MONEY_TEXT[kind];
  const isEdit = parts[1] === 'edit';
  const existing = isEdit ? S.data.vouchers.find((v) => v.id === parts[2]) : null;
  if (isEdit && !existing) { setTitle(T.edit); $('#main').innerHTML = '<div class="card">This entry was deleted or is not loaded yet.</div>'; return; }
  const f = existing ? structuredClone(existing) : { vtype: kind, vdate: q.date || S.lastDate || today(), ledger_id: q.party || null, amount: 0, discount: 0, mode: 'cash', narration: '' };
  const base = isEdit ? { ...S.data, vouchers: S.data.vouchers.filter((v) => v.id !== f.id) } : S.data;
  setTitle(isEdit ? `${T.edit} #${f.vno}` : T.title);
  if (isEdit) {
    setHeaderActions([{ icon: 'trash', act: 'delete', label: 'Delete this entry' }], async () => {
      if (await deleteEntry(existing, { refresh: false })) goBack();
    });
  }
  $('#main').className = 'money-page';
  $('#main').innerHTML = `
    <div class="dgrid money-grid"><div class="dcol">
    <section class="card party-box" id="partyBox"></section>
    <section class="card amount-card">
      <label>${T.label}</label>
      <div class="amt-display" id="amtDisp"></div>
      <div class="chips center" id="quickAmt"></div>
      <div class="seg wide modes" id="modeSeg">${['cash', 'gpay', 'bank'].map((m) => `<button data-m="${m}" class="${f.mode === m ? 'on' : ''}">${C.MODE_LABEL[m]}</button>`).join('')}</div>
      <div class="meta-row">${dateChipHtml(f.vdate)}<button class="chip" id="discBtn">${icon('tag', 16)}<span id="discText"></span></button><button class="chip" id="noteBtn">${icon('note', 16)}<span>${f.narration ? 'Note ✓' : 'Note'}</span></button></div>
      <div id="noteWrap" ${f.narration ? '' : 'hidden'}><textarea id="vNarr" rows="2" placeholder="Note (optional)">${esc(f.narration || '')}</textarea></div>
      <div class="after-line" id="afterLine"></div>
    </section>
    </div><div class="dcol">
    <section class="kp-inline" id="kpInline"></section>
    <div class="form-errors" id="vErrors" hidden></div>
    ${isEdit ? `<button class="btn danger block del-entry" id="delEntry">${icon('trash', 18)} Delete this ${VT_SHORT[kind].toLowerCase()} entry</button>` : ''}
    </div></div>`;
  $('#delEntry')?.addEventListener('click', async () => { if (await deleteEntry(existing, { refresh: false })) goBack(); });
  setBarHtml(`<div class="bar-total"><small>${kind === 'receipt' ? 'Receiving' : 'Paying'}</small><b id="barTotal">₹0</b></div>
    <button class="ab primary" data-act="save" ${canWrite() ? '' : 'disabled'}>${icon('check', 20)} ${isEdit ? 'Update' : 'Save'}</button>`);
  bindBar((a) => a === 'save' && save());

  const drawParty = () => {
    $('#partyBox').innerHTML = partyBoxHtml(f, { groups: T.groups, label: T.party, recentTypes: T.recent });
    $('#partyBox').classList.toggle('chosen', !!f.ledger_id);
    const l = f.ledger_id ? S.ledgersById.get(f.ledger_id) : null;
    const cur = l ? C.ledgerBalance(base, l.id) : 0;
    const want = l && ((kind === 'receipt' && l.grp === 'debtor') || (kind === 'payment' && l.grp === 'creditor')) && cur > 0 ? cur : 0;
    $('#quickAmt').innerHTML = want ? `<button class="chip" data-q="${want}">Full ${money(want)}</button>${want > 1000 ? `<button class="chip" data-q="${Math.round(want / 2)}">Half ${money(Math.round(want / 2))}</button>` : ''}` : '';
  };
  bindPartyBox(f, { groups: T.groups, label: T.party, createGrp: T.createGrp }, () => { drawParty(); drawAmount(); });

  const pad = mountKeypad($('#kpInline'), {
    value: f.amount,
    onChange: (s, fresh) => {
      f.amount = Number(s) || 0;
      if (s !== '' && !fresh) S.dirty = true;
      drawAmount(s, fresh);
    },
  });
  S.cleanup.push(() => pad.detach());
  function drawAmount(typed, fresh) {
    const s = typed !== undefined ? typed : (f.amount ? String(f.amount) : '');
    const d = $('#amtDisp');
    d.textContent = '₹' + (s === '' ? '0' : s.endsWith('.') ? C.inr(Math.floor(Number(s))) + '.' : formatTyped(s));
    d.classList.toggle('empty', s === '');
    d.classList.toggle('fresh', !!fresh && s !== '');
    $('#discText').textContent = Number(f.discount) ? `छूट ${money(f.discount)}` : (kind === 'receipt' ? 'छूट' : 'Discount');
    $('#barTotal').textContent = money(f.amount);
    const l = f.ledger_id ? S.ledgersById.get(f.ledger_id) : null;
    if (l) {
      const cur = C.ledgerBalance(base, l.id);
      const eff = (Number(f.amount) || 0) + (Number(f.discount) || 0);
      const after = C.r2(cur + C.ledgerSign(l) * (kind === 'receipt' ? -eff : eff));
      $('#afterLine').innerHTML = `<span>Now</span><b>${esc(balWords(l, cur))}</b><span class="arrow">→</span><span>After</span><b class="${after <= 0 ? 'green' : ''}">${esc(balWords(l, after))}</b>`;
    } else $('#afterLine').innerHTML = '';
  }
  $('#quickAmt').addEventListener('click', (e) => { const v = e.target.closest('[data-q]')?.dataset.q; if (v) { pad.set(v); S.dirty = true; haptic(); } });
  $('#modeSeg').addEventListener('click', (e) => { const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return; haptic(); f.mode = m; $$('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.m === m)); S.dirty = true; });
  $('#discBtn').addEventListener('click', async () => { const v = await keypad({ title: T.disc, value: f.discount, prefix: '₹' }); if (v !== null) { f.discount = v; S.dirty = true; drawAmount(); } });
  $('#vDate').addEventListener('change', (e) => { if (e.target.value) { f.vdate = e.target.value; $('#dateText').textContent = niceDate(f.vdate); S.dirty = true; } });
  $('#noteBtn').addEventListener('click', () => { $('#noteWrap').hidden = !$('#noteWrap').hidden; if (!$('#noteWrap').hidden) $('#vNarr').focus(); });
  $('#vNarr').addEventListener('input', (e) => { f.narration = e.target.value; S.dirty = true; });

  let saving = false;
  async function save() {
    if (saving) return;
    if (!canWrite()) { toast('No internet — this entry cannot be saved right now', { error: true }); return; }
    const v = { id: f.id, vtype: kind, vdate: f.vdate, ledger_id: f.ledger_id, amount: Number(f.amount) || 0, settled: 0, discount: Number(f.discount) || 0, mode: f.mode, narration: f.narration, lines: [] };
    const errs = C.validateVoucher(v, S.data);
    const box = $('#vErrors');
    if (errs.length) {
      box.hidden = false; box.innerHTML = errs.map((x) => `<div>• ${esc(x)}</div>`).join('');
      toast(errs[0], { error: true });
      return;
    }
    box.hidden = true;
    saving = true;
    const btn = $('[data-act="save"]');
    btn.disabled = true; btn.classList.add('busy');
    try {
      const saved = await S.store.saveVoucher(v);
      const i = S.data.vouchers.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.data.vouchers[i] = saved; else S.data.vouchers.push(saved);
      setData(S.data);
      S.dirty = false;
      S.lastDate = saved.vdate;
      haptic(25);
      await savedSheet(saved, isEdit);
    } catch (err) {
      toast(friendlyError(err), { error: true, ms: 6000 });
    } finally {
      saving = false;
      if (btn.isConnected) { btn.disabled = !canWrite(); btn.classList.remove('busy'); }
    }
  }
  drawParty();
  drawAmount();
}


// ---------------------------------------------------------------------
// MASTERS — Chart of Accounts, Ledger form, Stock Item form
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// MASTERS — Chart of Accounts, Ledger form, Stock Item form
// ---------------------------------------------------------------------
function renderMasters(parts, q) {
  setTitle('Chart of Accounts');
  const tab = q.tab || 'ledgers';
  const bal = C.allBalances(S.data);
  const search = (q.s || '').toLowerCase();
  const match = (x) => !search || `${x.name} ${x.name_en || ''} ${x.phone || ''}`.toLowerCase().includes(search);
  let body = '';
  if (tab === 'ledgers') {
    for (const grp of ['debtor', 'creditor', 'expense']) {
      const list = S.data.ledgers.filter((l) => l.grp === grp && match(l)).sort((a, b) => a.name.localeCompare(b.name, 'hi'));
      body += `<div class="grp-head">${C.GROUP_LABEL[grp]} <small>${list.length}</small>
        <a class="btn small" href="#${withQuery('/ledger-form/new', { grp })}">+ Create</a></div>`;
      body += list.length ? list.map((l) => `<a class="row-link ${l.is_active === false ? 'inactive' : ''}" href="#/ledger-form/${l.id}">
          <span><b>${esc(l.name)}</b><small>${esc(l.name_en || '')}${l.phone ? ' · ' + esc(l.phone) : ''}${l.is_active === false ? ' · hidden' : ''}</small></span>
          <span class="amt">${grp === 'expense' ? money(bal.get(l.id)?.balance || 0) : balText(l, bal.get(l.id)?.balance || 0)}</span></a>`).join('')
        : '<div class="empty">None yet</div>';
    }
  } else {
    const st = C.stockSummary(S.data, null, today());
    const list = S.data.items.filter(match).sort((a, b) => a.name.localeCompare(b.name, 'hi'));
    body += `<div class="grp-head">Stock Items <small>${list.length}</small><a class="btn small" href="#/item-form/new">+ Create</a></div>`;
    body += list.length ? list.map((i) => {
      const s = st.rows.find((r) => r.item.id === i.id);
      const qty = (s?.units || []).filter((u) => u.closingQty).map((u) => `${C.qtyStr(u.closingQty)} ${u.unit}`).join(', ') || '0';
      return `<a class="row-link ${i.is_active === false ? 'inactive' : ''}" href="#/item-form/${i.id}"><span><b>${esc(i.name)}</b><small>${esc(i.name_en || '')} · default ${i.default_unit}${i.is_active === false ? ' · hidden' : ''}</small></span><span class="amt">${esc(qty)}</span></a>`;
    }).join('') : '<div class="empty">None yet</div>';
  }
  $('#main').innerHTML = `<div class="tabs">
      <a class="tab ${tab === 'ledgers' ? 'on' : ''}" href="#${withQuery('/masters', { tab: 'ledgers' })}">Ledgers</a>
      <a class="tab ${tab === 'items' ? 'on' : ''}" href="#${withQuery('/masters', { tab: 'items' })}">Stock Items</a></div>
    ${englishNamesCard()}
    <input class="search" type="search" id="mSearch" placeholder="Search name or phone…" value="${esc(q.s || '')}">
    <div class="card list">${body}</div>`;
  const s = $('#mSearch');
  s.addEventListener('input', debounce(() => { replaceQuery('/masters', { tab, s: s.value }); const pos = s.selectionStart; renderMasters(parts, { tab, s: s.value }); const n = $('#mSearch'); n.focus(); n.setSelectionRange(pos, pos); }, 250));
}

function ledgerFieldsHtml(l, allowedGroups = ['debtor', 'creditor', 'expense']) {
  const openLabel = { debtor: 'Opening udhaar (पिछला बाकी) — what the customer owed before you started this app', creditor: 'Opening payable — what you owed the supplier before you started this app', expense: '' }[l.grp];
  return `<div class="field"><label>Name * <small class="muted">(Hindi or English — saved in Hindi)</small></label><input id="lName" value="${esc(l.name || '')}" placeholder="e.g. शादाब" required></div>
    <div class="field"><label>Name in English (for search)</label><input id="lNameEn" value="${esc(l.name_en || '')}" placeholder="e.g. Shadab"></div>
    <div class="field"><label>Under (Group)</label><select id="lGrp">${allowedGroups.map((g) => `<option value="${g}" ${g === l.grp ? 'selected' : ''}>${C.GROUP_LABEL[g]}</option>`).join('')}</select></div>
    <div class="field" id="lPhoneWrap"><label>Mobile (for WhatsApp)</label><input id="lPhone" type="tel" inputmode="tel" value="${esc(l.phone || '')}" placeholder="10-digit mobile"></div>
    <div class="field" id="lOpenWrap" ${l.grp === 'expense' ? 'hidden' : ''}><label id="lOpenLabel">${esc(openLabel)}</label><input id="lOpen" type="number" inputmode="decimal" step="0.01" value="${esc(l.opening_balance || '')}" placeholder="0"></div>
    <div class="field"><label>Address / Area</label><input id="lAddr" value="${esc(l.address || '')}" placeholder="Optional"></div>`;
}
function readLedgerFields(root) {
  return {
    name: $('#lName', root).value.trim(), name_en: $('#lNameEn', root).value.trim(), grp: $('#lGrp', root).value,
    phone: $('#lPhone', root).value.trim(), opening_balance: $('#lGrp', root).value === 'expense' ? 0 : Number($('#lOpen', root).value) || 0,
    address: $('#lAddr', root).value.trim(),
  };
}

function renderLedgerForm(id, q) {
  const isNew = !id || id === 'new';
  const l = isNew ? { name: '', grp: q.grp || 'debtor', opening_balance: 0, is_active: true } : S.ledgersById.get(id);
  if (!l) { $('#main').innerHTML = '<div class="card">Ledger not found.</div>'; return; }
  setTitle(`Ledger ${isNew ? 'Creation' : 'Alteration'}`);
  const usedCount = isNew ? 0 : S.data.vouchers.filter((v) => v.ledger_id === l.id).length;
  $('#main').innerHTML = `<form class="card form" id="lForm" novalidate>${ledgerFieldsHtml(l)}
    ${isNew ? '' : `<label class="check"><input type="checkbox" id="lActive" ${l.is_active !== false ? 'checked' : ''}> Show in lists (untick to hide)</label>
    <p class="muted">${usedCount} vouchers use this ledger. <a href="#/ledger/${l.id}">Open statement →</a></p>`}
  </form>`;
  const grpSel = $('#lGrp');
  grpSel.addEventListener('change', () => {
    const g = grpSel.value;
    $('#lOpenWrap').hidden = g === 'expense';
    $('#lOpenLabel').textContent = g === 'debtor' ? 'Opening udhaar (पिछला बाकी) — what the customer owed before you started this app' : 'Opening payable — what you owed the supplier before you started this app';
  });
  $('#lForm').addEventListener('input', () => { S.dirty = true; });
  const ha = hindiAssist(document, '#lName', '#lNameEn', { fruit: false });
  const acts = [{ act: 'cancel', html: 'Cancel' }];
  if (!isNew) acts.push({ act: 'delete', html: `${icon('trash', 18)} Remove`, cls: 'danger' });
  acts.push({ act: 'accept', html: 'Accept', cls: 'primary', disabled: !canWrite() });
  setActions(acts);
  bindBar(async (act) => {
    if (act === 'cancel') goBack();
    if (act === 'accept') {
      const data = { ...readLedgerFields(document), ...ha.resolve() };
      if (!data.name) return toast('Name is required', { error: true });
      try {
        const saved = await S.store.saveLedger({ ...l, ...data, is_active: isNew ? true : $('#lActive').checked });
        const i = S.data.ledgers.findIndex((x) => x.id === saved.id);
        if (i >= 0) S.data.ledgers[i] = saved; else S.data.ledgers.push(saved);
        setData(S.data); S.dirty = false;
        toast(`Ledger "${saved.name}" saved`);
        goBack();
      } catch (e) { toast(friendlyError(e), { error: true }); }
    }
    if (act === 'delete' && (await removeLedger(l))) { S.dirty = false; go('/masters'); }
  });
}

function itemFieldsHtml(it, withOpening = true) {
  const op = it.opening || {};
  return `<div class="field"><label>Name * <small class="muted">(Hindi or English — saved in Hindi)</small></label><input id="iName" value="${esc(it.name || '')}" placeholder="e.g. सेब" required></div>
    <div class="field"><label>Name in English (for search)</label><input id="iNameEn" value="${esc(it.name_en || '')}" placeholder="e.g. Apple"></div>
    <div class="field"><label>Usual unit</label><select id="iUnit">${C.UNITS.map((u) => `<option ${u === it.default_unit ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
    <div class="field"><label>Approx. kg in one crate (optional)</label><input id="iKgc" type="number" inputmode="decimal" step="0.01" value="${esc(it.kg_per_crate || '')}" placeholder="e.g. 20"></div>
    ${withOpening ? `<div class="field"><label>Opening stock (when you start the app)</label>
      <div class="opening-grid"><span></span><small>Qty</small><small>Value ₹</small>
      ${C.UNITS.map((u) => `<span>${u}</span><input type="number" inputmode="decimal" step="0.001" data-oq="${u}" value="${esc(op[u]?.qty || '')}" placeholder="0"><input type="number" inputmode="decimal" step="0.01" data-ov="${u}" value="${esc(op[u]?.value || '')}" placeholder="0">`).join('')}
      </div></div>` : ''}`;
}
function readItemFields(root) {
  const opening = {};
  $$('[data-oq]', root).forEach((inp) => {
    const u = inp.dataset.oq;
    const qty = Number(inp.value) || 0;
    const value = Number($(`[data-ov="${u}"]`, root).value) || 0;
    if (qty || value) opening[u] = { qty, value };
  });
  return {
    name: $('#iName', root).value.trim(), name_en: $('#iNameEn', root).value.trim(), default_unit: $('#iUnit', root).value,
    kg_per_crate: Number($('#iKgc', root).value) || null, opening,
  };
}

function renderItemForm(id) {
  const isNew = !id || id === 'new';
  const it = isNew ? { name: '', default_unit: 'crate', opening: {}, is_active: true } : S.itemsById.get(id);
  if (!it) { $('#main').innerHTML = '<div class="card">Item not found.</div>'; return; }
  setTitle(`Stock Item ${isNew ? 'Creation' : 'Alteration'}`);
  $('#main').innerHTML = `<form class="card form" id="iForm" novalidate>${itemFieldsHtml(it)}
    ${isNew ? '' : `<label class="check"><input type="checkbox" id="iActive" ${it.is_active !== false ? 'checked' : ''}> Show on the sale screen and lists (untick to hide)</label>`}</form>`;
  $('#iForm').addEventListener('input', () => { S.dirty = true; });
  const ha = hindiAssist(document, '#iName', '#iNameEn', { fruit: true });
  const acts = [{ act: 'cancel', html: 'Cancel' }];
  if (!isNew) acts.push({ act: 'delete', html: `${icon('trash', 18)} Remove`, cls: 'danger' });
  acts.push({ act: 'accept', html: 'Accept', cls: 'primary', disabled: !canWrite() });
  setActions(acts);
  bindBar(async (act) => {
    if (act === 'cancel') goBack();
    if (act === 'accept') {
      const data = { ...readItemFields(document), ...ha.resolve() };
      if (!data.name) return toast('Name is required', { error: true });
      try {
        const saved = await S.store.saveItem({ ...it, ...data, is_active: isNew ? true : $('#iActive').checked });
        const i = S.data.items.findIndex((x) => x.id === saved.id);
        if (i >= 0) S.data.items[i] = saved; else S.data.items.push(saved);
        setData(S.data); S.dirty = false;
        toast(`Item "${saved.name}" saved`);
        goBack();
      } catch (e) { toast(friendlyError(e), { error: true }); }
    }
    if (act === 'delete' && (await removeItem(it))) { S.dirty = false; go('/masters?tab=items'); }
  });
}


// ---------------------------------------------------------------------
// REPORTS
// ---------------------------------------------------------------------
function vchBadge(v) { return `<span class="badge ${v.vtype}">${C.VTYPE_LABEL[v.vtype].split(' ')[0]} ${v.vno ?? ''}</span>`; }

function renderDayBook(parts, q) {
  const from = q.from || today();
  const to = q.to || from;
  setTitle('Day Book', 'K');
  const db = C.dayBook(S.data, from, to);
  const single = from === to;
  $('#main').innerHTML = `
    ${single ? `<div class="daynav"><button class="btn" id="dPrev">◀</button><input type="date" id="dDate" value="${from}"><button class="btn" id="dNext">▶</button>
      <button class="btn ghost" id="dRange">Range</button></div>` : periodHtml(from, to)}
    <div class="card list">
      ${db.rows.length ? db.rows.map((r) => `<a class="row-link" href="#/voucher/edit/${r.voucher.id}">
        <span>${vchBadge(r.voucher)} <b>${esc(r.party)}</b>${single ? '' : ` <small class="d">${C.tallyDate(r.voucher.vdate)}</small>`}
          <small>${esc(r.detail)}${r.voucher.vtype === 'sales' || r.voucher.vtype === 'purchase' ? (r.voucher.settled ? ` · paid ${C.inr(r.voucher.settled)} ${C.MODE_LABEL[r.voucher.mode]}` : ' · Udhaar') : ''}</small></span>
        <span class="amt">${r.voucher.vtype === 'wastage' ? '—' : C.inr(r.amount)}</span></a>`).join('')
        : '<div class="empty">No entries for this period.</div>'}
    </div>
    <div class="card totals">${['sales', 'receipt', 'purchase', 'payment'].map((t) => `<div><label>${C.VTYPE_LABEL[t]}</label><b>${money(db.totals[t])}</b></div>`).join('')}</div>`;
  if (single) {
    const nav = (d) => go(withQuery('/daybook', { from: d, to: d }));
    $('#dPrev').onclick = () => nav(C.addDays(from, -1));
    $('#dNext').onclick = () => nav(C.addDays(from, 1));
    $('#dDate').onchange = (e) => e.target.value && nav(e.target.value);
    $('#dRange').onclick = () => go(withQuery('/daybook', { from: from.slice(0, 8) + '01', to }));
  } else bindPeriod((f, t) => go(withQuery('/daybook', { from: f, to: t })));
  setActions([{ act: 'new', html: '+ New sale', cls: 'primary' }]);
  bindBar((a) => a === 'new' && go('/sale'));
}



function renderLedger(parts, q) {
  const id = parts[1];
  if (!id) {
    setTitle('Select Ledger', 'L');
    $('#main').innerHTML = `<div class="card form"><div class="field"><label>Name of Ledger</label><div id="lPick"></div></div>
      <p class="muted">Pick a customer, supplier or expense to see its statement and make a memo bill.</p></div>`;
    const c = mountCombo($('#lPick'), { placeholder: 'Type name…', options: ledgerOptions(null), onSelect: (x) => x && go('/ledger/' + x) });
    setTimeout(() => c.focus(), 50);
    return;
  }
  const ledger = S.ledgersById.get(id);
  if (!ledger) { $('#main').innerHTML = '<div class="card">Ledger not found.</div>'; setTitle('Ledger'); return; }
  const t = today();
  const from = q.from || C.fyRange(t).from;
  const to = q.to || t;
  setTitle(`Ledger: ${ledger.name}`);
  const st = C.statement(S.data, id, from, to);
  const wa = ledger.grp === 'debtor' && st.closing > 0 ? waLink(ledger, C.ledgerBalance(S.data, id)) : null;
  $('#main').innerHTML = `
    <div class="card ledger-head"><div><b>${esc(ledger.name)}</b><small>${esc(ledger.name_en || '')} · ${C.GROUP_LABEL[ledger.grp]}${ledger.phone ? ' · ' + esc(ledger.phone) : ''}</small></div>
      <div class="lh-bal"><label>Closing</label><b>${balText(ledger, st.closing)}</b></div></div>
    ${periodHtml(from, to)}
    <div class="card stmt">
      <div class="stmt-row head"><span>Date</span><span>Particulars</span><span>Debit</span><span>Credit</span><span>Balance</span></div>
      <div class="stmt-row opening"><span>${C.tallyDate(from)}</span><span>Opening Balance</span><span></span><span></span><span>${balText(ledger, st.opening)}</span></div>
      ${st.rows.map((r) => `<a class="stmt-row" href="#/voucher/edit/${r.voucher.id}"><span>${C.tallyDate(r.date)}</span>
        <span>${vchBadge(r.voucher)} ${esc(r.particulars)}</span><span>${r.dr ? C.inr(r.dr) : ''}</span><span>${r.cr ? C.inr(r.cr) : ''}</span><span>${balText(ledger, r.balance)}</span></a>`).join('')}
      <div class="stmt-row total"><span></span><span>Total</span><span>${C.inr(st.totalDr)}</span><span>${C.inr(st.totalCr)}</span><span></span></div>
      <div class="stmt-row closing"><span>${C.tallyDate(to)}</span><span>Closing Balance</span><span></span><span></span><span>${balText(ledger, st.closing)}</span></div>
    </div>
    ${wa ? `<a class="btn wa block" href="${esc(wa)}" target="_blank" rel="noopener">Send udhaar reminder on WhatsApp</a>` : ''}`;
  bindPeriod((f, tt) => go(withQuery('/ledger/' + id, { from: f, to: tt })));
  const acts = [{ act: 'edit', html: 'Alter' }];
  if (ledger.grp === 'debtor') acts.push({ act: 'bill', html: 'Memo Bill', cls: 'primary' }, { act: 'receipt', html: 'Receipt' }, { act: 'sales', html: 'Sales' });
  if (ledger.grp === 'creditor') acts.push({ act: 'purchase', html: 'Purchase' }, { act: 'payment', html: 'Payment', cls: 'primary' });
  if (ledger.grp === 'expense') acts.push({ act: 'payment', html: 'Payment', cls: 'primary' });
  setActions(acts);
  bindBar((a) => {
    if (a === 'edit') go('/ledger-form/' + id);
    if (a === 'bill') go('/bill/' + id);
    if (['receipt', 'sales', 'purchase', 'payment'].includes(a)) go(withQuery(a === 'sales' ? '/sale' : '/' + a, { party: id }));
  });
}

function renderBill(parts, q) {
  const id = parts[1];
  const ledger = S.ledgersById.get(id);
  if (!ledger) { setTitle('Memo Bill'); $('#main').innerHTML = '<div class="card">Customer not found.</div>'; return; }
  setTitle('Memo bill', ledger.name);
  const t = today();
  const bal = C.allBalances(S.data).get(id);
  const sinceLast = bal?.lastReceipt ? C.addDays(bal.lastReceipt, 1) : null;
  const from = q.from || (sinceLast && sinceLast <= t ? sinceLast : t.slice(0, 8) + '01');
  const to = q.to || t;
  const m = C.memoBill(S.data, id, from, to, t);
  const hasJama = m.jama > 0 || m.chhoot > 0;
  const showJama = hasJama && q.jama !== '0';
  $('#main').innerHTML = `
    <div class="dgrid bill-grid"><div class="dcol">
    <div class="card form bill-opts">
      <div class="period"><label>Goods from <input type="date" id="pFrom" value="${from}"></label><label>To <input type="date" id="pTo" value="${to}"></label>
      <div class="chips">
        <button class="chip" data-b="today">Today</button>
        ${sinceLast ? '<button class="chip" data-b="since">Since last jama</button>' : ''}
        <button class="chip" data-b="month">This month</button>
        <button class="chip" data-b="week">7 days</button>
      </div></div>
      ${hasJama ? `<label class="switch-row"><span><b>Include जमा</b><small>${showJama ? 'Bill ends with जमा and बाकी' : 'Bill ends at Total'}</small></span>
        <input type="checkbox" id="jamaSw" ${showJama ? 'checked' : ''}><i class="switch"></i></label>` : '<p class="muted small">No जमा in these dates, so the bill ends at Total.</p>'}
      <div class="bill-sum">
        ${Math.abs(m.previous) >= 0.01 ? `<span>पिछला बाकी <b>${C.inr(m.previous)}</b></span>` : ''}<span>Goods <b>${C.inr(m.goods)}</b></span><span>Total <b>${C.inr(m.total)}</b></span>
        ${showJama ? `${m.jama ? `<span>जमा <b>${C.inr(m.jama)}</b></span>` : ''}${m.chhoot ? `<span>छूट <b>${C.inr(m.chhoot)}</b></span>` : ''}<span>बाकी <b>${C.inr(m.baki)}</b></span>` : ''}
      </div>
    </div>
    </div><div class="dcol">
    <div class="bill-wrap"><canvas id="billCanvas" aria-label="Memo bill preview"></canvas><div class="bill-loading">Drawing bill…</div></div>
    </div></div>`;
  const nav = (f, tt, j = q.jama) => go(withQuery('/bill/' + id, { from: f, to: tt, jama: j }));
  $('#pFrom').onchange = () => nav($('#pFrom').value, $('#pTo').value);
  $('#pTo').onchange = () => nav($('#pFrom').value, $('#pTo').value);
  $$('[data-b]').forEach((b) => b.onclick = () => {
    const k = b.dataset.b;
    nav(k === 'today' ? t : k === 'since' ? sinceLast : k === 'week' ? C.addDays(t, -6) : t.slice(0, 8) + '01', t);
  });
  $('#jamaSw')?.addEventListener('change', (e) => { haptic(); replaceQuery('/bill/' + id, { from, to, jama: e.target.checked ? '' : '0' }); route(); });
  const canvas = $('#billCanvas');
  drawMemoBill(canvas, m, { showJama }).then(() => { $('.bill-loading')?.remove(); });
  const fileName = `${(ledger.name_en || 'customer').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_memo_${C.billDate(t).replaceAll('/', '-')}.png`;
  setActions([{ act: 'download', html: 'Download' }, { act: 'share', html: 'Share (WhatsApp)', cls: 'primary' }]);
  bindBar(async (a) => {
    const blob = await canvasBlob(canvas);
    if (!blob) return toast('Could not create the image', { error: true });
    if (a === 'share') {
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'N.S. Fruits memo', text: showJama ? `${ledger.name} — बाकी ₹${C.inr(m.baki)}` : `${ledger.name} — Total ₹${C.inr(m.total)}` }); }
        catch (e) { if (e.name !== 'AbortError') toast('Sharing failed — use Download', { error: true }); }
        return;
      }
      toast('This browser cannot share files. Downloading instead.');
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = fileName; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
}

function renderStock(parts, q) {
  const t = today();
  const from = q.from || t.slice(0, 8) + '01';
  const to = q.to || t;
  setTitle('Stock Summary', 'S');
  const s = C.stockSummary(S.data, from, to);
  $('#main').innerHTML = `${periodHtml(from, to)}
    <div class="sumbar"><span>Closing stock value (avg. cost)</span><b>${money(s.closingValue)}</b></div>
    ${s.rows.length ? s.rows.map((r) => `<div class="card stock-card">
      <div class="sc-head"><b>${esc(r.item.name)}</b><small>${esc(r.item.name_en || '')}</small><span>${money(r.closingValue)}</span></div>
      ${r.units.length ? `<div class="sc-grid"><span></span><small>Opening</small><small>In</small><small>Out</small><small>Waste</small><small>Closing</small>
      ${r.units.map((u) => `<span class="u">${u.unit}</span><span>${C.qtyStr(u.openQty)}</span><span>${C.qtyStr(u.inQty)}</span><span>${C.qtyStr(u.outQty)}</span><span>${C.qtyStr(u.wasteQty)}</span><b class="${u.closingQty < 0 ? 'neg' : ''}">${C.qtyStr(u.closingQty)}</b>`).join('')}</div>` : '<div class="muted">No movement</div>'}
    </div>`).join('') : '<div class="card empty">No stock items yet. <a href="#/item-form/new">Create one</a></div>'}`;
  bindPeriod((f, tt) => go(withQuery('/stock', { from: f, to: tt })));
  setActions([{ act: 'wastage', html: 'Wastage (F7)' }, { act: 'purchase', html: 'Purchase (F9)', cls: 'primary' }]);
  bindBar((a) => go('/' + a));
}

function renderCashBook(parts, q) {
  const mode = ['cash', 'gpay', 'bank'].includes(q.mode) ? q.mode : 'cash';
  const t = today();
  const from = q.from || t.slice(0, 8) + '01';
  const to = q.to || t;
  setTitle(`${C.MODE_LABEL[mode]} Book`, 'B');
  const b = C.cashBook(S.data, mode, from, to);
  $('#main').innerHTML = `<div class="tabs">${['cash', 'gpay', 'bank'].map((m) => `<a class="tab ${m === mode ? 'on' : ''}" href="#${withQuery('/cashbook', { mode: m, from, to })}">${C.MODE_LABEL[m]}</a>`).join('')}</div>
    ${periodHtml(from, to)}
    <div class="card stmt cash">
      <div class="stmt-row head"><span>Date</span><span>Particulars</span><span>In</span><span>Out</span><span>Balance</span></div>
      <div class="stmt-row opening"><span>${C.tallyDate(from)}</span><span>Opening Balance</span><span></span><span></span><span>${C.inr(b.opening)}</span></div>
      ${b.rows.map((r) => `<a class="stmt-row" href="#/voucher/edit/${r.voucher.id}"><span>${C.tallyDate(r.date)}</span><span>${vchBadge(r.voucher)} ${esc(r.party)}</span><span>${r.inAmt ? C.inr(r.inAmt) : ''}</span><span>${r.outAmt ? C.inr(r.outAmt) : ''}</span><span>${C.inr(r.balance)}</span></a>`).join('')}
      <div class="stmt-row total"><span></span><span>Total</span><span>${C.inr(b.totalIn)}</span><span>${C.inr(b.totalOut)}</span><span></span></div>
      <div class="stmt-row closing"><span>${C.tallyDate(to)}</span><span>Closing Balance</span><span></span><span></span><span>${C.inr(b.closing)}</span></div>
    </div>
    <p class="muted">Opening ${C.MODE_LABEL[mode]} balance is set in Settings.</p>`;
  bindPeriod((f, tt) => go(withQuery('/cashbook', { mode, from: f, to: tt })));
}

function renderPL(parts, q) {
  const t = today();
  const from = q.from || C.fyRange(t).from;
  const to = q.to || t;
  setTitle('Profit & Loss A/c', 'P');
  const p = C.profitLoss(S.data, from, to);
  const line = (label, amt, cls = '') => `<div class="pl-line ${cls}"><span>${esc(label)}</span><b>${C.inr(amt)}</b></div>`;
  const leftTotal = C.r2(p.openingStock + p.purchases + Math.max(p.grossProfit, 0));
  const rightTotal = C.r2(p.sales + p.closingStock + Math.max(-p.grossProfit, 0));
  $('#main').innerHTML = `${periodHtml(from, to)}
    <div class="card pl"><h3>Trading Account</h3>
      <div class="pl-cols"><div><h4>Particulars (Dr)</h4>
        ${line('Opening Stock', p.openingStock)}${line('Purchase Accounts', p.purchases)}
        ${p.grossProfit >= 0 ? line('Gross Profit c/o', p.grossProfit, 'gp') : ''}
        ${line('Total', leftTotal, 'tot')}</div>
      <div><h4>Particulars (Cr)</h4>
        ${line('Sales Accounts', p.sales)}${line('Closing Stock', p.closingStock)}
        ${p.grossProfit < 0 ? line('Gross Loss c/o', -p.grossProfit, 'loss') : ''}
        ${line('Total', rightTotal, 'tot')}</div></div></div>
    <div class="card pl"><h3>Profit & Loss</h3>
      <div class="pl-cols"><div><h4>Expenses (Dr)</h4>
        ${p.grossProfit < 0 ? line('Gross Loss b/f', -p.grossProfit, 'loss') : ''}
        ${p.expenses.map((e) => line(e.ledger?.name || '?', e.amount)).join('') || '<div class="muted">No expenses</div>'}
        ${p.discountAllowed ? line('Discount allowed (छूट)', p.discountAllowed) : ''}
        ${p.netProfit >= 0 ? line('Net Profit', p.netProfit, 'gp') : ''}</div>
      <div><h4>Income (Cr)</h4>
        ${p.grossProfit >= 0 ? line('Gross Profit b/f', p.grossProfit, 'gp') : ''}
        ${p.discountReceived ? line('Discount received', p.discountReceived) : ''}
        ${p.netProfit < 0 ? line('Net Loss', -p.netProfit, 'loss') : ''}</div></div>
      <div class="sumbar ${p.netProfit < 0 ? 'neg' : ''}"><span>${p.netProfit >= 0 ? 'Net Profit' : 'Net Loss'}</span><b>${money(Math.abs(p.netProfit))}</b></div>
    </div>
    <p class="muted">Closing stock is valued at average purchase cost. Wastage reduces stock, so it lowers profit automatically.</p>`;
  bindPeriod((f, tt) => go(withQuery('/pl', { from: f, to: tt })));
}


// ---------------------------------------------------------------------
// UTILITIES — import customers, backup, settings
// ---------------------------------------------------------------------
function parseCsv(text) {
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\t') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c));
}

function renderImport() {
  setTitle('Import Customers / Suppliers', 'I');
  $('#main').innerHTML = `<div class="card form">
    <p>Copy your udhaar register into a sheet (Google Sheets / Excel) with these columns, then paste it below or pick the CSV file:</p>
    <pre class="code">name, name_en, phone, opening_balance, group
शादाब, Shadab, 9800000001, 4500, debtor
नासिक फार्म, Nashik Farm, , 15000, creditor</pre>
    <p class="muted">group is optional (debtor = customer, creditor = supplier). The first row can be a header. Names that already exist are skipped.</p>
    <div class="field"><input type="file" id="csvFile" accept=".csv,text/csv,text/plain"></div>
    <div class="field"><textarea id="csvText" rows="6" placeholder="…or paste rows here"></textarea></div>
    <div id="csvPreview"></div></div>`;
  let parsed = [];
  const preview = () => {
    const rows = parseCsv($('#csvText').value);
    if (rows.length && /name/i.test(rows[0][0] || '')) rows.shift();
    const existing = new Set(S.data.ledgers.map((l) => `${l.grp}|${l.name.trim().toLowerCase()}`));
    parsed = rows.map((r) => {
      const grp = /cred|supp/i.test(r[4] || '') ? 'creditor' : 'debtor';
      const name = (r[0] || '').trim();
      return { name, name_en: r[1] || '', phone: r[2] || '', opening_balance: Number(String(r[3] || '0').replace(/[,₹\s]/g, '')) || 0, grp, dup: existing.has(`${grp}|${name.toLowerCase()}`) };
    }).filter((r) => r.name);
    const ok = parsed.filter((r) => !r.dup);
    $('#csvPreview').innerHTML = parsed.length ? `<div class="sumbar"><span>${ok.length} new · ${parsed.length - ok.length} already exist</span><b>${money(ok.reduce((s, r) => s + r.opening_balance, 0))}</b></div>
      <div class="list">${parsed.slice(0, 200).map((r) => `<div class="row-link ${r.dup ? 'inactive' : ''}"><span><b>${esc(r.name)}</b><small>${esc(r.name_en)} · ${C.GROUP_LABEL[r.grp]}${r.dup ? ' · exists, skipped' : ''}</small></span><span class="amt">${C.inr(r.opening_balance)}</span></div>`).join('')}</div>` : '';
    setActions([{ act: 'import', html: `Import ${ok.length}`, cls: 'primary', disabled: !ok.length || !canWrite() }]);
  };
  $('#csvText').addEventListener('input', debounce(preview, 300));
  $('#csvFile').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) { $('#csvText').value = await f.text(); preview(); } });
  setActions([{ act: 'import', html: 'Import', cls: 'primary', disabled: true }]);
  bindBar(async (a) => {
    if (a !== 'import') return;
    const todo = parsed.filter((r) => !r.dup);
    let done = 0; const failed = [];
    for (const r of todo) {
      try { const saved = await S.store.saveLedger({ name: r.name, name_en: r.name_en, phone: r.phone, opening_balance: r.opening_balance, grp: r.grp }); S.data.ledgers.push(saved); done++; }
      catch (e) { failed.push(`${r.name}: ${friendlyError(e)}`); }
    }
    setData(S.data);
    toast(`Imported ${done} of ${todo.length}`);
    if (failed.length) await modal({ title: 'Some rows were not imported', body: `<div class="list">${failed.map((x) => `<div>${esc(x)}</div>`).join('')}</div>` });
    go('/masters');
  });
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };

function renderBackup() {
  setTitle('Export / Backup', 'E');
  const demo = S.store.kind === 'demo';
  $('#main').innerHTML = `<div class="card form">
      <h3>Export</h3>
      <p class="muted">Keep a copy every week (Google Drive / WhatsApp to yourself). Supabase also keeps your data in the cloud.</p>
      <button class="btn block" id="bJson">Full backup (.json)</button>
      <button class="btn block" id="bCsv">All entries for Excel (.csv)</button>
      <button class="btn block" id="bOut">Udhaar list for Excel (.csv)</button>
    </div>
    ${demo ? `<div class="card form"><h3>Demo data</h3>
      <button class="btn block" id="bSample">Load sample data (replaces demo data)</button>
      <label class="btn block">Restore a backup file<input type="file" id="bRestore" accept=".json,application/json" hidden></label>
      <button class="btn block danger" id="bClear">Clear all demo data</button></div>` : ''}`;
  const stamp = today();
  $('#bJson').onclick = () => download(`ns-fruits-backup-${stamp}.json`, JSON.stringify({ app: 'ns-fruits-hisaab', version: 1, exported_at: new Date().toISOString(), data: { ledgers: S.data.ledgers, items: S.data.items, vouchers: S.data.vouchers, settings: S.data.settings } }, null, 1), 'application/json');
  $('#bCsv').onclick = () => {
    const head = ['date', 'type', 'no', 'party', 'item', 'qty', 'unit', 'rate', 'line_amount', 'voucher_amount', 'paid_now', 'discount', 'mode', 'narration'];
    const out = [head.join(',')];
    for (const v of C.sortVouchers(S.data.vouchers)) {
      const party = S.ledgersById.get(v.ledger_id)?.name || '';
      const base = [v.vdate, v.vtype, v.vno, party];
      const tail = [v.amount, v.settled, v.discount, v.mode, v.narration || ''];
      if (v.lines?.length) v.lines.forEach((l) => out.push([...base, S.itemsById.get(l.item_id)?.name || '', l.qty, l.unit, l.rate, C.r2(l.qty * l.rate), ...tail].map(csvCell).join(',')));
      else out.push([...base, '', '', '', '', '', ...tail].map(csvCell).join(','));
    }
    download(`ns-fruits-entries-${stamp}.csv`, '﻿' + out.join('\n'), 'text/csv');
  };
  $('#bOut').onclick = () => {
    const o = C.outstanding(S.data, 'debtor');
    const out = ['name,name_en,phone,balance,last_jama,days'];
    o.rows.forEach((r) => out.push([r.ledger.name, r.ledger.name_en || '', r.ledger.phone || '', r.balance, r.lastPaid || '', r.days ?? ''].map(csvCell).join(',')));
    download(`ns-fruits-udhaar-${stamp}.csv`, '﻿' + out.join('\n'), 'text/csv');
  };
  if (demo) {
    $('#bSample').onclick = async () => { if (await confirmBox('Load sample data', 'This replaces the demo data on this phone.', 'Load')) { await S.store.loadSample(); await reload(); toast('Sample data loaded'); go('/home'); } };
    $('#bClear').onclick = async () => { if (await confirmBox('Clear demo data', 'Delete all demo data on this phone?', 'Clear', true)) { await S.store.clear(); await reload(); toast('Cleared'); go('/home'); } };
    $('#bRestore').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { await S.store.restore(JSON.parse(await f.text())); await reload(); toast('Backup restored'); go('/home'); }
      catch (err) { toast(friendlyError(err), { error: true }); }
    };
  }
}

function renderSettings() {
  setTitle('Settings', 'T');
  const s = S.data.settings || {};
  const cfg = LS.get('nsf_cfg');
  $('#main').innerHTML = `<form class="card form" id="sForm" novalidate>
      <h3>Opening money balances</h3>
      <p class="muted">How much was in the galla, GPay and bank on the day you started using this app.</p>
      <div class="grid3">
        <div class="field"><label>Cash</label><input type="number" inputmode="decimal" id="sCash" value="${esc(s.opening_cash || '')}" placeholder="0"></div>
        <div class="field"><label>GPay</label><input type="number" inputmode="decimal" id="sGpay" value="${esc(s.opening_gpay || '')}" placeholder="0"></div>
        <div class="field"><label>Bank</label><input type="number" inputmode="decimal" id="sBank" value="${esc(s.opening_bank || '')}" placeholder="0"></div>
      </div>
      <h3>WhatsApp reminder text</h3>
      <div class="field"><textarea id="sWa" rows="3">${esc(s.wa_template || 'नमस्ते {name}, N.S. Fruits में आपका बाकी ₹{amount} है ({date} तक)। कृपया जल्द जमा करें। धन्यवाद।')}</textarea>
      <small class="muted">{name}, {amount} and {date} are filled in automatically.</small></div>
    </form>
    <div class="card form"><h3>Connection</h3>
      <p>Mode: <b>${S.store.kind === 'demo' ? 'Demo (this phone only)' : 'Supabase (shared, live)'}</b></p>
      ${S.store.kind === 'supabase' ? `<p class="muted">${esc(CONFIG.SUPABASE_URL || cfg?.url || '')}</p>` : ''}
      ${!CONFIG.SUPABASE_URL ? `<button class="btn block" id="sConnect">${S.store.kind === 'demo' ? 'Connect to Supabase (real shop data)' : 'Change Supabase project'}</button>` : ''}
      ${S.store.kind === 'supabase' && !CONFIG.SUPABASE_URL ? '<button class="btn block" id="sDemo">Switch to demo mode</button>' : ''}
      <p class="muted">App version 2.0.0</p></div>`;
  $('#sForm').addEventListener('input', () => { S.dirty = true; });
  $('#sConnect')?.addEventListener('click', () => { LS.del('nsf_mode'); LS.del('nsf_cfg'); location.hash = ''; location.reload(); });
  $('#sDemo')?.addEventListener('click', () => { LS.set('nsf_mode', 'demo'); location.hash = ''; location.reload(); });
  setActions([{ act: 'accept', html: 'Accept', cls: 'primary', disabled: !canWrite() }]);
  bindBar(async (a) => {
    if (a !== 'accept') return;
    const next = { ...s, opening_cash: Number($('#sCash').value) || 0, opening_gpay: Number($('#sGpay').value) || 0, opening_bank: Number($('#sBank').value) || 0, wa_template: $('#sWa').value.trim() };
    try { await S.store.saveSettings(next); S.data.settings = next; S.dirty = false; toast('Settings saved'); goBack(); }
    catch (e) { toast(friendlyError(e), { error: true }); }
  });
}

// ---------------------------------------------------------------------
// Setup & login screens (before the main app)
// ---------------------------------------------------------------------
function renderSetup() {
  document.body.innerHTML = `<div class="auth"><div class="auth-card">
    <img src="icons/grapes.png" alt="" class="auth-logo"><h1>N.S. Fruits</h1>
    <p>Connect your free Supabase database so all 3 phones share the same hisaab.</p>
    <form id="setupForm" novalidate>
      <div class="field"><label>Supabase Project URL</label><input id="cUrl" type="url" placeholder="https://xxxx.supabase.co" required></div>
      <div class="field"><label>anon public key</label><input id="cKey" placeholder="eyJ…" required></div>
      <div class="form-errors" id="cErr" hidden></div>
      <button class="btn primary block" type="submit">Connect</button>
    </form>
    <div class="or">or</div>
    <button class="btn block" id="tryDemo">Try demo (data stays on this phone)</button>
    <p class="muted small">Setup steps are in the README file that came with the app.</p></div></div>`;
  $('#setupForm').onsubmit = (e) => {
    e.preventDefault();
    const url = $('#cUrl').value.trim().replace(/\/+$/, '');
    const key = $('#cKey').value.trim();
    if (!/^https:\/\/.+/.test(url) || key.length < 20) { const b = $('#cErr'); b.hidden = false; b.textContent = 'Enter the Project URL (starts with https://) and the anon key.'; return; }
    LS.set('nsf_cfg', { url, key });
    LS.del('nsf_mode');
    location.reload();
  };
  $('#tryDemo').onclick = () => { LS.set('nsf_mode', 'demo'); location.reload(); };
}

function renderLogin(errorMsg = '') {
  document.body.innerHTML = `<div class="auth"><div class="auth-card">
    <img src="icons/grapes.png" alt="" class="auth-logo"><h1>N.S. Fruits</h1>
    <form id="loginForm" novalidate>
      <div class="field"><label>Email</label><input id="eMail" type="email" autocomplete="username" required></div>
      <div class="field"><label>Password</label><input id="ePass" type="password" autocomplete="current-password" required></div>
      <div class="form-errors" id="eErr" ${errorMsg ? '' : 'hidden'}>${esc(errorMsg)}</div>
      <button class="btn primary block" type="submit" id="eBtn">Login</button>
    </form>
    ${!CONFIG.SUPABASE_URL ? '<button class="btn ghost block" id="eReset">Use a different Supabase project</button>' : ''}</div></div>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#eBtn');
    btn.disabled = true; btn.textContent = 'Logging in…';
    try { await S.store.signIn($('#eMail').value.trim(), $('#ePass').value); await startApp(); }
    catch (err) { const b = $('#eErr'); b.hidden = false; b.textContent = friendlyError(err); btn.disabled = false; btn.textContent = 'Login'; }
  };
  $('#eReset')?.addEventListener('click', () => { LS.del('nsf_cfg'); location.reload(); });
}

function renderNotMember() {
  document.body.innerHTML = `<div class="auth"><div class="auth-card"><h1>Not allowed yet</h1>
    <p>This login works, but it is not in the members list of the N.S. Fruits database.</p>
    <p class="muted">Amaan: add this user in Supabase → SQL Editor (see README, step 4).</p>
    <button class="btn block" id="nmOut">Logout</button></div></div>`;
  $('#nmOut').onclick = async () => { await S.store.signOut(); location.reload(); };
}


// ---------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------

async function reload() {
  try {
    const d = await S.store.loadAll();
    setData(d);
    S.readOnly = false;
    if (S.store.kind === 'supabase') LS.set('nsf_cache', { at: new Date().toISOString(), data: d });
  } catch (e) {
    const cache = S.store.kind === 'supabase' ? LS.get('nsf_cache') : null;
    if (cache?.data) { setData(cache.data); S.readOnly = true; toast(`Offline: showing data from ${new Date(cache.at).toLocaleString('en-IN')}`, { ms: 6000 }); }
    else throw e;
  }
  setBanner();
}

async function startApp() {
  const user = await S.store.currentUser();
  if (!user) { renderLogin(); return; }
  S.user = user;
  if (S.store.kind === 'supabase') {
    try {
      const m = await S.store.membership(user.id);
      if (!m) { renderNotMember(); return; }
      S.memberName = m.display_name;
      LS.set('nsf_member', m.display_name);
    } catch {
      S.memberName = LS.get('nsf_member', '');
    }
  }
  shell();
  $('#main').innerHTML = '<div class="loading">Loading hisaab…</div>';
  try { await reload(); } catch (e) {
    $('#main').innerHTML = `<div class="card error">Could not load data: ${esc(friendlyError(e))}<br><button class="btn" onclick="location.reload()">Try again</button></div>`;
    return;
  }
  const liveReload = debounce(async () => {
    if (S.dirty) { try { setData(await S.store.loadAll()); } catch { /* keep current */ } toast('Updated from another phone'); return; }
    try { await reload(); route(); } catch { /* offline */ }
  }, 800);
  S.store.subscribe(liveReload);
  window.addEventListener('hashchange', onHashChange);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('online', () => { S.online = true; setBanner(); syncWriteButtons(); if (S.store.kind === 'supabase') reload().then(() => { if (!S.dirty) route(); }).catch(() => {}); });
  window.addEventListener('offline', () => { S.online = false; setBanner(); syncWriteButtons(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.store.kind === 'supabase' && !S.dirty) reload().then(route).catch(() => {});
    if (document.visibilityState === 'visible') $('#topDate') && ($('#topDate').textContent = C.tallyDate(today()));
  });
  window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  prepareBillAssets();
  route();
}

async function boot() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  const cfg = CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY ? { url: CONFIG.SUPABASE_URL, key: CONFIG.SUPABASE_ANON_KEY } : LS.get('nsf_cfg');
  const mode = LS.get('nsf_mode');
  if (mode === 'demo' || (!cfg && mode === 'demo')) {
    S.store = new LocalStore();
  } else if (cfg) {
    S.store = new SupabaseStore(cfg.url, cfg.key);
  } else {
    renderSetup();
    return;
  }
  try {
    await S.store.init();
  } catch (e) {
    // Supabase library could not load (offline on first open): fall back to the cache.
    if (S.store.kind === 'supabase' && LS.get('nsf_cache')) {
      shell();
      setData(LS.get('nsf_cache').data);
      S.readOnly = true; S.online = false;
      const offline = () => Promise.reject(new Error('No internet connection'));
      S.store = {
        kind: 'supabase', subscribe() {}, signOut: async () => {}, loadAll: offline,
        saveVoucher: offline, deleteVoucher: offline, saveLedger: offline, deleteLedger: offline,
        saveItem: offline, deleteItem: offline, saveSettings: offline,
      };
      S.memberName = LS.get('nsf_member', '');
      window.addEventListener('hashchange', onHashChange);
      document.addEventListener('keydown', onKeyDown);
      window.addEventListener('online', () => location.reload());
      route();
      return;
    }
    document.body.innerHTML = `<div class="auth"><div class="auth-card"><h1>No internet</h1><p>Connect to the internet once to open the app.</p><button class="btn" onclick="location.reload()">Try again</button></div></div>`;
    return;
  }
  await startApp();
}

boot();