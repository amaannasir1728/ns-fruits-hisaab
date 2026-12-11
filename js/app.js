// =====================================================================
//  app.js — screens, navigation and user interaction (Tally-style UI).
// =====================================================================
import * as C from './calc.js';
import { SupabaseStore, LocalStore, friendlyError } from './store.js';
import { drawMemoBill, canvasBlob, prepareBillAssets } from './bill.js';
import CONFIG from './config.js';

// ---------------------------------------------------------------------
// State & tiny helpers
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

/** Writes are allowed in demo mode, or in Supabase mode when online and not showing cached data. */
const canWrite = () => !S.readOnly && (S.store?.kind === 'demo' || S.online);

/** Enable/disable save buttons when the connection changes, without losing what is typed. */
function syncWriteButtons() {
  $$('[data-act="accept"], [data-act="delete"], [data-act="import"]').forEach((b) => { b.disabled = !canWrite(); });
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

const activeLedgers = (grps) => S.data.ledgers.filter((l) => l.is_active !== false && (!grps || grps.includes(l.grp)))
  .sort((a, b) => a.name.localeCompare(b.name, 'hi'));
const activeItems = () => S.data.items.filter((i) => i.is_active !== false).sort((a, b) => a.name.localeCompare(b.name, 'hi'));

// ---------------------------------------------------------------------
// Shell: header, title bar, banner, action bar, toast, modal
// ---------------------------------------------------------------------
function shell() {
  document.body.innerHTML = `
    <header class="tp-top">
      <button class="tp-back" data-act="back" aria-label="Back">‹</button>
      <div class="tp-brand"><img src="icons/grapes.png" alt=""><div><b>${esc(CONFIG.COMPANY.name)}</b><span>Hisaab</span></div></div>
      <div class="tp-topright"><span id="syncDot" class="sync-dot" title="Sync status"></span><span id="topDate"></span></div>
    </header>
    <div class="tp-title"><span id="title"></span><span id="titleKey" class="tp-keyhint"></span></div>
    <div id="banner" class="banner" hidden></div>
    <main id="main" tabindex="-1"></main>
    <nav id="actionbar" class="actionbar" hidden></nav>
    <div id="modal" class="modal" hidden></div>
    <div id="toast" class="toast" hidden></div>`;
  $('#topDate').textContent = C.tallyDate(today());
  document.body.addEventListener('click', onGlobalClick);
}

function setTitle(text, key = '') {
  $('#title').textContent = text;
  $('#titleKey').textContent = key;
  document.title = `${text} · N.S. Fruits`;
  $('.tp-back').style.visibility = location.hash.startsWith('#/home') || location.hash === '' ? 'hidden' : 'visible';
}

function setActions(buttons) {
  const bar = $('#actionbar');
  if (!buttons || !buttons.length) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = buttons.map((b) => `<button class="ab ${b.cls || ''}" data-act="${b.act}" ${b.disabled ? 'disabled' : ''}>${b.html}</button>`).join('');
}

let toastTimer = null;
function toast(msg, { action = null, ms = 3500, error = false } = {}) {
  const t = $('#toast');
  t.className = 'toast' + (error ? ' error' : '');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button data-act="toastAction">${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  t.onclick = (e) => { if (e.target.dataset.act === 'toastAction') { action.run(); t.hidden = true; } };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? Math.max(ms, 6000) : ms);
}

function setBanner() {
  const b = $('#banner');
  const dot = $('#syncDot');
  if (!b) return;
  let msg = '';
  if (S.store?.kind === 'demo') msg = 'DEMO MODE — data stays on this phone only. Connect Supabase in Settings for the real shop.';
  if (S.store?.kind === 'supabase' && (!S.online || S.readOnly)) msg = 'OFFLINE — showing the last saved data. New entries are disabled until internet is back.';
  b.hidden = !msg;
  b.textContent = msg;
  b.className = 'banner' + (S.store?.kind === 'demo' ? ' demo' : ' offline');
  if (dot) dot.className = 'sync-dot ' + (S.store?.kind === 'demo' ? 'demo' : S.online && !S.readOnly ? 'on' : 'off');
}

/** Modal dialog. Returns a promise with the clicked button's value. */
function modal({ title, body, buttons = [{ label: 'OK', value: true, cls: 'primary' }], onMount }) {
  return new Promise((resolve) => {
    const m = $('#modal');
    m.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-head">${esc(title)}</div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>
      </div>`;
    m.hidden = false;
    const close = (val) => { m.hidden = true; m.innerHTML = ''; document.removeEventListener('keydown', onKey, true); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
    document.addEventListener('keydown', onKey, true);
    m.onclick = (e) => {
      if (e.target === m) return close(null);
      const i = e.target.closest('[data-i]')?.dataset.i;
      if (i === undefined) return;
      const b = buttons[Number(i)];
      if (b.handler) { Promise.resolve(b.handler(m)).then((ok) => { if (ok !== false) close(b.value); }); } else close(b.value);
    };
    if (onMount) onMount(m, close);
    setTimeout(() => $('input,select,textarea,button.primary', m)?.focus(), 30);
  });
}

const confirmBox = (title, text, okLabel = 'Yes', danger = false) => modal({
  title,
  body: `<p>${esc(text)}</p>`,
  buttons: [{ label: 'No', value: false }, { label: okLabel, value: true, cls: danger ? 'danger' : 'primary' }],
});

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
  create: renderCreateMenu,
  vouchers: renderVoucherMenu,
  voucher: renderVoucherRoute,
  masters: renderMasters,
  'ledger-form': (p, q) => renderLedgerForm(p[1], q),
  'item-form': (p) => renderItemForm(p[1]),
  daybook: renderDayBook,
  outstanding: renderOutstanding,
  ledger: renderLedger,
  bill: renderBill,
  stock: renderStock,
  cashbook: renderCashBook,
  pl: renderPL,
  import: renderImport,
  backup: renderBackup,
  settings: renderSettings,
};

async function onHashChange() {
  if (S.ignoreHash) { S.ignoreHash = false; return; }
  if (S.dirty) {
    const ok = await confirmBox('Discard entry?', 'You have not saved this entry. Leave without saving?', 'Discard', true);
    if (!ok) { S.ignoreHash = true; history.replaceState(null, '', S.prevHash); return; }
  }
  route();
}

function route() {
  S.dirty = false;
  S.cleanup.forEach((f) => f());
  S.cleanup = [];
  const { parts, q } = parseHash();
  const fn = ROUTES[parts[0]] || renderHome;
  setActions(null);
  const main = $('#main');
  main.className = '';
  main.innerHTML = '';
  try {
    fn(parts, q);
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="card error">Something went wrong: ${esc(e.message)}</div>`;
  }
  S.prevHash = location.hash || '#/home';
  setBanner();
  window.scrollTo(0, 0);
}

function goBack() {
  const { parts } = parseHash();
  if (!parts.length || parts[0] === 'home') return;
  if (history.length > 1 && S.prevHash !== '#/home') history.back(); else go('/home');
}

function onGlobalClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'back') goBack();
  const nav = e.target.closest('[data-go]')?.dataset.go;
  if (nav) go(nav);
}

// ---------------------------------------------------------------------
// Keyboard (for use on a PC): Tally-like shortcuts
// ---------------------------------------------------------------------
const FKEYS = { F8: 'sales', F6: 'receipt', F9: 'purchase', F5: 'payment', F7: 'wastage' };
function onKeyDown(e) {
  if (!$('#modal').hidden) return;
  const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (FKEYS[e.key]) { e.preventDefault(); go('/voucher/' + FKEYS[e.key]); return; }
  if ((e.ctrlKey || e.altKey) && e.key.toLowerCase() === 'a') {
    const b = $('[data-act="accept"]');
    if (b && !b.disabled) { e.preventDefault(); b.click(); }
    return;
  }
  if (e.key === 'Escape' && !inField) { e.preventDefault(); goBack(); return; }
  if (e.key === 'Escape' && inField) { document.activeElement.blur(); return; }
  if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
  const { parts } = parseHash();
  if (!parts.length || parts[0] === 'home' || parts[0] === 'vouchers' || parts[0] === 'create') {
    const link = $(`[data-key="${e.key.toLowerCase()}"]`);
    if (link) { e.preventDefault(); link.click(); }
  }
}

// ---------------------------------------------------------------------
// Period picker (from / to with quick chips)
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
const replaceQuery = (path, q) => { S.ignoreHash = true; history.replaceState(null, '', '#' + withQuery(path, q)); S.prevHash = location.hash; };

// ---------------------------------------------------------------------
// HOME — Gateway
// ---------------------------------------------------------------------
function gwItem(label, key, path, extra = '') {
  const i = label.toLowerCase().indexOf(key);
  const html = i >= 0 ? `${esc(label.slice(0, i))}<u>${esc(label[i])}</u>${esc(label.slice(i + 1))}` : esc(label);
  return `<a class="gw-item" href="#${path}" data-key="${key}"><span>${html}</span>${extra ? `<small>${extra}</small>` : ''}</a>`;
}

function renderHome() {
  setTitle('Gateway of Hisaab');
  const t = today();
  const fy = C.fyRange(t);
  const sum = C.todaySummary(S.data, t);
  const who = S.memberName || (S.store?.kind === 'demo' ? 'Demo user' : '');
  $('#main').innerHTML = `
  <div class="home">
    <section class="tp-info card">
      <div><label>Current Period</label><b>${C.tallyDate(fy.from)} to ${C.tallyDate(fy.to)}</b></div>
      <div><label>Current Date</label><b>${new Date().toLocaleDateString('en-IN', { weekday: 'long' })}, ${C.tallyDate(t)}</b></div>
      <div><label>Company</label><b>${esc(CONFIG.COMPANY.name)}</b><small>${esc(CONFIG.COMPANY.address)}</small></div>
      <div><label>User</label><b>${esc(who)}</b><small>${S.store?.kind === 'demo' ? 'Demo mode' : S.online && !S.readOnly ? 'Live sync on' : 'Offline'}</small></div>
    </section>
    <section class="today">
      <a class="tile" href="#${withQuery('/daybook', { from: t, to: t })}"><label>Today's sales</label><b>${money(sum.sales)}</b><small>${sum.count} entries</small></a>
      <a class="tile" href="#${withQuery('/cashbook', { mode: 'cash', from: t, to: t })}"><label>Received today</label><b>${money(sum.cashIn)}</b><small>Cash + GPay + Bank</small></a>
      <a class="tile warn" href="#/outstanding"><label>Total udhaar</label><b>${money(sum.udhaar)}</b><small>${sum.udhaarParties} customers</small></a>
    </section>
    <section class="gateway card">
      <h2>Gateway of Hisaab</h2>
      <div class="gw-sec"><h3>MASTERS</h3>
        ${gwItem('Create', 'c', '/create')}
        ${gwItem('Alter / Chart of Accounts', 'a', '/masters')}
      </div>
      <div class="gw-sec"><h3>TRANSACTIONS</h3>
        ${gwItem('Vouchers', 'v', '/vouchers', 'Sales · Receipt · Purchase · Payment')}
        ${gwItem('Day Book', 'k', withQuery('/daybook', { from: t, to: t }))}
      </div>
      <div class="gw-sec"><h3>REPORTS</h3>
        ${gwItem('Outstanding (Udhaar)', 'o', '/outstanding')}
        ${gwItem('Ledger & Memo Bill', 'l', '/ledger')}
        ${gwItem('Stock Summary', 's', '/stock')}
        ${gwItem('Cash / Bank Books', 'b', '/cashbook')}
        ${gwItem('Profit & Loss A/c', 'p', '/pl')}
      </div>
      <div class="gw-sec"><h3>UTILITIES</h3>
        ${gwItem('Import Customers', 'i', '/import')}
        ${gwItem('Export / Backup', 'e', '/backup')}
        ${gwItem('Settings', 't', '/settings')}
        ${S.store?.kind === 'supabase' ? '<a class="gw-item" href="#" data-act="logout" data-key="q"><span><u>Q</u>uit (Logout)</span></a>' : ''}
      </div>
    </section>
    <section class="quick">
      <button class="qbtn sales" data-go="/voucher/sales"><b>Sales</b><span>F8</span></button>
      <button class="qbtn receipt" data-go="/voucher/receipt"><b>Receipt</b><span>F6</span></button>
      <button class="qbtn purchase" data-go="/voucher/purchase"><b>Purchase</b><span>F9</span></button>
      <button class="qbtn payment" data-go="/voucher/payment"><b>Payment</b><span>F5</span></button>
    </section>
  </div>`;
  $('[data-act="logout"]')?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (await confirmBox('Logout', 'Logout from this phone?', 'Logout')) { await S.store.signOut(); location.hash = ''; location.reload(); }
  });
}

function renderCreateMenu() {
  setTitle('Master Creation');
  $('#main').innerHTML = `<section class="gateway card"><h2>Create</h2>
    <div class="gw-sec"><h3>ACCOUNTING MASTERS</h3>
      ${gwItem('Customer (Sundry Debtor)', 'u', withQuery('/ledger-form/new', { grp: 'debtor' }))}
      ${gwItem('Supplier (Sundry Creditor)', 'r', withQuery('/ledger-form/new', { grp: 'creditor' }))}
      ${gwItem('Expense Ledger', 'x', withQuery('/ledger-form/new', { grp: 'expense' }), 'Hamali, transport, rent…')}
    </div>
    <div class="gw-sec"><h3>INVENTORY MASTERS</h3>
      ${gwItem('Stock Item (Fruit)', 'i', '/item-form/new')}
    </div></section>`;
}

function renderVoucherMenu() {
  setTitle('Vouchers');
  const v = (type, key, f, sub) => `<a class="vbig ${type}" href="#/voucher/${type}" data-key="${key}"><b>${C.VTYPE_LABEL[type]}</b><span>${f}</span><small>${sub}</small></a>`;
  $('#main').innerHTML = `<section class="vgrid">
    ${v('sales', 's', 'F8', 'Goods sold — cash or udhaar')}
    ${v('receipt', 'r', 'F6', 'Money received (जमा)')}
    ${v('purchase', 'p', 'F9', 'Load bought from farm / supplier')}
    ${v('payment', 'y', 'F5', 'Paid to supplier or expense')}
    ${v('wastage', 'w', 'F7', 'Spoilt / damaged stock')}
  </section>`;
}

// ---------------------------------------------------------------------
// VOUCHER ENTRY (Sales / Receipt / Purchase / Payment / Wastage)
// ---------------------------------------------------------------------
function renderVoucherRoute(parts, q) {
  if (parts[1] === 'edit') {
    const v = S.data.vouchers.find((x) => x.id === parts[2]);
    if (!v) { $('#main').innerHTML = '<div class="card">This voucher was deleted or is not loaded yet.</div>'; setTitle('Voucher'); return; }
    renderVoucherForm(v.vtype, structuredClone(v));
    return;
  }
  const type = C.VTYPES.includes(parts[1]) ? parts[1] : 'sales';
  renderVoucherForm(type, null, q);
}

function blankLine(unit = 'crate') { return { item_id: null, qty: '', unit, rate: '' }; }

function renderVoucherForm(type, existing, q = {}) {
  const isEdit = !!existing;
  const hasItems = ['sales', 'purchase', 'wastage'].includes(type);
  const f = existing || {
    vtype: type,
    vdate: q.date || S.lastDate || today(),
    ledger_id: q.party || null,
    amount: '', settled: '', discount: '', mode: type === 'sales' || type === 'purchase' ? 'credit' : 'cash',
    narration: '',
    lines: hasItems ? [blankLine()] : [],
  };
  if (hasItems && !f.lines.length) f.lines.push(blankLine());
  const nextNo = isEdit ? f.vno : 1 + Math.max(0, ...S.data.vouchers.filter((v) => v.vtype === type && v.fy === C.fyOf(f.vdate)).map((v) => v.vno || 0));
  const fKey = Object.entries(FKEYS).find(([, t]) => t === type)?.[0] || '';
  setTitle(`${isEdit ? 'Alteration' : 'Creation'}: ${C.VTYPE_LABEL[type]}`, fKey);

  const partyGroups = { sales: ['debtor'], receipt: ['debtor', 'creditor'], purchase: ['creditor'], payment: ['creditor', 'expense', 'debtor'] }[type];
  const partyLabel = { sales: 'Party A/c name (Customer)', receipt: 'Received from', purchase: 'Party A/c name (Supplier)', payment: 'Paid to (Supplier / Expense)' }[type];
  const paidLabel = type === 'sales' ? 'Received now' : 'Paid now';

  $('#main').className = 'vch-page';
  $('#main').innerHTML = `
  <form class="vch card" autocomplete="off" novalidate>
    <div class="vch-head ${type}">
      <span class="vch-type">${C.VTYPE_LABEL[type]}</span>
      <span class="vch-no">No. <b>${isEdit ? f.vno : nextNo}</b>${isEdit ? '' : ' <small>(auto)</small>'}</span>
      <input type="date" id="vDate" value="${esc(f.vdate)}" required aria-label="Date">
    </div>
    ${type !== 'wastage' ? `
    <div class="field"><label>${partyLabel}</label><div id="partyCombo"></div>
      <div class="curbal" id="curBal"></div></div>` : ''}
    ${hasItems ? `
    <div class="items-head"><span>Name of Item</span><span>Qty</span><span>Unit</span>${type !== 'wastage' ? '<span>Rate</span><span>Amount</span>' : ''}</div>
    <div id="lines"></div>
    <button type="button" class="btn ghost addline" id="addLine">+ Add item</button>` : ''}
    ${type === 'sales' || type === 'purchase' ? `
    <div class="vch-total"><span>Total</span><b id="vTotal">₹0</b></div>
    <div class="field paid">
      <label>${paidLabel}</label>
      <div class="paid-row"><input type="number" inputmode="decimal" min="0" step="0.01" id="vSettled" value="${esc(f.settled || '')}" placeholder="0">
        <div class="modes" id="modes"></div></div>
      <div class="udhaar-line" id="udhaarLine"></div>
    </div>` : ''}
    ${type === 'receipt' || type === 'payment' ? `
    <div class="field"><label>Amount</label><input type="number" inputmode="decimal" min="0" step="0.01" id="vAmount" value="${esc(f.amount || '')}" placeholder="0" class="big"></div>
    <div class="field"><label>Mode</label><div class="modes" id="modes"></div></div>
    <div class="field"><label>${type === 'receipt' ? 'Discount / छूट given (optional)' : 'Discount received (optional)'}</label>
      <input type="number" inputmode="decimal" min="0" step="0.01" id="vDiscount" value="${esc(f.discount || '')}" placeholder="0"></div>
    <div class="udhaar-line" id="afterLine"></div>` : ''}
    <div class="field"><label>Narration</label><textarea id="vNarr" rows="2" placeholder="Optional note">${esc(f.narration || '')}</textarea></div>
    <div class="form-errors" id="vErrors" hidden></div>
  </form>`;

  // ---- party selector ----
  let party = null;
  if (type !== 'wastage') {
    party = mountCombo($('#partyCombo'), {
      placeholder: 'Type name (Hindi or English)…',
      selectedId: f.ledger_id,
      options: ledgerOptions(partyGroups),
      onSelect: (id) => { f.ledger_id = id; S.dirty = true; refresh(); prefillRates(); },
      createLabel: (t) => `Create ${type === 'sales' ? 'customer' : type === 'purchase' ? 'supplier' : 'ledger'} "${t}"`,
      onCreate: (t) => quickCreateLedger(t, type === 'purchase' ? 'creditor' : type === 'payment' ? 'expense' : 'debtor', partyGroups),
    });
  }

  // ---- mode chips ----
  const modeChoices = type === 'sales' || type === 'purchase' ? ['credit', 'cash', 'gpay', 'bank'] : ['cash', 'gpay', 'bank'];
  function renderModes() {
    const m = $('#modes');
    if (!m) return;
    m.innerHTML = modeChoices.map((x) => `<button type="button" class="chip ${f.mode === x ? 'on' : ''}" data-mode="${x}">${x === 'credit' ? 'Udhaar' : C.MODE_LABEL[x]}</button>`).join('');
  }
  renderModes();
  $('#modes')?.addEventListener('click', (e) => {
    const x = e.target.closest('[data-mode]')?.dataset.mode;
    if (!x) return;
    f.mode = x;
    if (x === 'credit' && $('#vSettled')) { $('#vSettled').value = ''; f.settled = 0; }
    if (x !== 'credit' && $('#vSettled') && !Number($('#vSettled').value)) { const t = C.linesTotal(validLines()); $('#vSettled').value = t || ''; f.settled = t; }
    S.dirty = true; renderModes(); refresh();
  });

  // ---- item lines ----
  const combos = [];
  function validLines() { return f.lines.filter((l) => l.item_id || Number(l.qty) || Number(l.rate)); }
  function renderLines() {
    const host = $('#lines');
    if (!host) return;
    combos.length = 0;
    host.innerHTML = f.lines.map((l, i) => `
      <div class="line" data-i="${i}">
        <div class="l-item"></div>
        <input class="l-qty" type="number" inputmode="decimal" min="0" step="0.001" value="${esc(l.qty)}" placeholder="Qty" aria-label="Quantity">
        <select class="l-unit" aria-label="Unit">${C.UNITS.map((u) => `<option ${u === l.unit ? 'selected' : ''}>${u}</option>`).join('')}</select>
        ${type !== 'wastage' ? `<input class="l-rate" type="number" inputmode="decimal" min="0" step="0.01" value="${esc(l.rate)}" placeholder="Rate" aria-label="Rate">
        <span class="l-amt">${l.qty && l.rate ? C.inr(Number(l.qty) * Number(l.rate)) : ''}</span>` : ''}
        <button type="button" class="l-del" aria-label="Remove row">×</button>
        <div class="l-stock"></div>
      </div>`).join('');
    $$('.line', host).forEach((row) => {
      const i = Number(row.dataset.i);
      const l = f.lines[i];
      combos[i] = mountCombo($('.l-item', row), {
        placeholder: 'Item…',
        selectedId: l.item_id,
        options: itemOptions,
        onSelect: (id) => {
          l.item_id = id; S.dirty = true;
          const it = S.itemsById.get(id);
          if (it && !l.qty) { l.unit = it.default_unit; $('.l-unit', row).value = it.default_unit; }
          prefillRate(l, row); showStock(l, row); refresh();
          if (id) $('.l-qty', row).focus();
        },
        createLabel: (t) => `Create item "${t}"`,
        onCreate: (t) => quickCreateItem(t),
      });
      $('.l-qty', row).addEventListener('input', (e) => { l.qty = e.target.value; S.dirty = true; updateLineAmt(row, l); refresh(); });
      $('.l-unit', row).addEventListener('change', (e) => { l.unit = e.target.value; S.dirty = true; prefillRate(l, row, true); showStock(l, row); refresh(); });
      $('.l-rate', row)?.addEventListener('input', (e) => { l.rate = e.target.value; S.dirty = true; updateLineAmt(row, l); refresh(); });
      $('.l-del', row).addEventListener('click', () => {
        f.lines.splice(i, 1);
        if (!f.lines.length) f.lines.push(blankLine());
        S.dirty = true; renderLines(); refresh();
      });
      showStock(l, row);
    });
  }
  function updateLineAmt(row, l) {
    const a = $('.l-amt', row);
    if (a) a.textContent = Number(l.qty) && Number(l.rate) ? C.inr(Number(l.qty) * Number(l.rate)) : '';
  }
  function prefillRate(l, row, force = false) {
    if (type === 'wastage' || !l.item_id) return;
    if (!force && Number(l.rate)) return;
    const r = C.lastRate(S.data, l.item_id, l.unit, type, f.ledger_id) ?? C.lastRate(S.data, l.item_id, l.unit, type);
    if (r !== null) { l.rate = r; const inp = $('.l-rate', row); if (inp) inp.value = r; updateLineAmt(row, l); }
  }
  function prefillRates() { $$('.line').forEach((row) => prefillRate(f.lines[Number(row.dataset.i)], row)); }
  function showStock(l, row) {
    const el = $('.l-stock', row);
    if (!el) return;
    if (!l.item_id) { el.textContent = ''; return; }
    const st = C.stockSummary(S.data, null, f.vdate).rows.find((r) => r.item.id === l.item_id);
    const u = st?.units.find((x) => x.unit === l.unit);
    el.textContent = `In stock: ${C.qtyStr(u?.closingQty || 0)} ${l.unit}`;
    el.classList.toggle('neg', (u?.closingQty || 0) < 0);
  }
  $('#addLine')?.addEventListener('click', () => {
    const last = f.lines[f.lines.length - 1];
    f.lines.push(blankLine(last?.unit || 'crate'));
    renderLines();
    combos[combos.length - 1]?.focus();
  });
  renderLines();

  // ---- totals & balance preview ----
  function refresh() {
    const ledger = f.ledger_id ? S.ledgersById.get(f.ledger_id) : null;
    const cur = ledger ? C.ledgerBalance({ ...S.data, vouchers: S.data.vouchers.filter((v) => v.id !== f.id) }, ledger.id) : 0;
    const cb = $('#curBal');
    if (cb) cb.innerHTML = ledger ? `Cur Bal: <b>${balText(ledger, cur)}</b>${ledger.phone ? ` · ${esc(ledger.phone)}` : ''}` : '';
    if (type === 'sales' || type === 'purchase') {
      const total = C.linesTotal(validLines().filter((l) => Number(l.qty) && Number(l.rate) >= 0));
      $('#vTotal').textContent = money(total);
      const settled = Number($('#vSettled').value) || 0;
      const due = C.r2(total - settled);
      const after = ledger ? C.r2(cur + due) : null;
      $('#udhaarLine').innerHTML = `${type === 'sales' ? 'Udhaar on this bill' : 'Payable on this bill'}: <b>${money(due)}</b>`
        + (ledger ? ` · New balance: <b>${balText(ledger, after)}</b>` : '');
    }
    if (type === 'receipt' || type === 'payment') {
      const amt = (Number($('#vAmount').value) || 0) + (Number($('#vDiscount').value) || 0);
      if (ledger) {
        const s = C.ledgerSign(ledger);
        const e = type === 'receipt' ? -amt : amt;
        $('#afterLine').innerHTML = `Balance after this entry: <b>${balText(ledger, C.r2(cur + s * e))}</b>`;
      } else $('#afterLine').textContent = '';
    }
  }
  $('#vSettled')?.addEventListener('input', (e) => {
    f.settled = e.target.value; S.dirty = true;
    if (Number(e.target.value) > 0 && f.mode === 'credit') { f.mode = 'cash'; renderModes(); }
    if (!Number(e.target.value) && f.mode !== 'credit') { f.mode = 'credit'; renderModes(); }
    refresh();
  });
  $('#vAmount')?.addEventListener('input', (e) => { f.amount = e.target.value; S.dirty = true; refresh(); });
  $('#vDiscount')?.addEventListener('input', (e) => { f.discount = e.target.value; S.dirty = true; refresh(); });
  $('#vNarr').addEventListener('input', (e) => { f.narration = e.target.value; S.dirty = true; });
  $('#vDate').addEventListener('change', (e) => { f.vdate = e.target.value; S.dirty = true; $$('.line').forEach((row) => showStock(f.lines[Number(row.dataset.i)], row)); });
  refresh();

  // ---- accept / delete ----
  const actions = [{ act: 'cancel', html: 'Cancel <small>Esc</small>' }];
  if (isEdit) actions.push({ act: 'delete', html: 'Delete', cls: 'danger' });
  actions.push({ act: 'accept', html: 'Accept <small>Ctrl+A</small>', cls: 'primary', disabled: !canWrite() });
  setActions(actions);
  const bar = $('#actionbar');
  const onBar = async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'cancel') goBack();
    if (act === 'delete') {
      if (!(await confirmBox('Delete voucher', `Delete ${C.VTYPE_LABEL[type]} No. ${f.vno}? This cannot be undone.`, 'Delete', true))) return;
      try { await S.store.deleteVoucher(f.id); S.data.vouchers = S.data.vouchers.filter((v) => v.id !== f.id); setData(S.data); S.dirty = false; toast('Voucher deleted'); goBack(); }
      catch (err) { toast(friendlyError(err), { error: true }); }
    }
    if (act === 'accept') save();
  };
  bar.addEventListener('click', onBar);
  S.cleanup.push(() => bar.removeEventListener('click', onBar));
  $('form.vch').addEventListener('submit', (e) => { e.preventDefault(); save(); });

  let saving = false;
  async function save() {
    if (saving || !canWrite()) { if (!canWrite()) toast('No internet — this entry cannot be saved right now', { error: true }); return; }
    const v = {
      id: f.id, vtype: type, vdate: $('#vDate').value, ledger_id: type === 'wastage' ? null : f.ledger_id,
      amount: Number($('#vAmount')?.value) || 0,
      settled: Number($('#vSettled')?.value) || 0,
      discount: Number($('#vDiscount')?.value) || 0,
      mode: f.mode,
      narration: $('#vNarr').value,
      lines: hasItems ? validLines().map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit: l.unit, rate: type === 'wastage' ? 0 : Number(l.rate) || 0 })) : [],
    };
    if ((type === 'sales' || type === 'purchase') && !v.settled) v.mode = 'credit';
    const errs = C.validateVoucher(v, S.data);
    const box = $('#vErrors');
    if (errs.length) { box.hidden = false; box.innerHTML = errs.map((x) => `<div>• ${esc(x)}</div>`).join(''); box.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    box.hidden = true;
    saving = true;
    const btn = $('[data-act="accept"]');
    if (btn) btn.disabled = true;
    try {
      const saved = await S.store.saveVoucher(v);
      const i = S.data.vouchers.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.data.vouchers[i] = saved; else S.data.vouchers.push(saved);
      setData(S.data);
      S.dirty = false;
      S.lastDate = saved.vdate;
      const party = saved.ledger_id ? S.ledgersById.get(saved.ledger_id)?.name : '';
      const label = `${C.VTYPE_LABEL[type]} No. ${saved.vno} saved${party ? ' — ' + party : ''} (${money(saved.amount)})`;
      if (isEdit) { toast(label); goBack(); return; }
      // Tally behaviour: after Accept, a fresh voucher of the same type opens.
      route();
      toast(label, type === 'sales' && saved.ledger_id ? { action: { label: 'Memo bill', run: () => go(withQuery('/bill/' + saved.ledger_id, { from: saved.vdate, to: saved.vdate })) } } : {});
    } catch (err) {
      toast(friendlyError(err), { error: true, ms: 6000 });
    } finally {
      saving = false;
      if (btn) btn.disabled = !canWrite();
    }
  }
  setTimeout(() => (party && !f.ledger_id ? party.focus() : null), 50);
}

// Quick creation of a master from inside a voucher (Tally: Alt+C)
async function quickCreateLedger(name, grp, allowed) {
  let created = null;
  await modal({
    title: 'Create Ledger',
    body: ledgerFieldsHtml({ name, grp, opening_balance: 0 }, allowed),
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Accept', cls: 'primary', handler: async (m) => {
        const l = readLedgerFields(m);
        if (!l.name) { toast('Name is required', { error: true }); return false; }
        try { created = await S.store.saveLedger(l); S.data.ledgers.push(created); setData(S.data); return true; }
        catch (e) { toast(friendlyError(e), { error: true }); return false; }
      },
    }],
  });
  return created?.id || null;
}

async function quickCreateItem(name) {
  let created = null;
  await modal({
    title: 'Create Stock Item',
    body: itemFieldsHtml({ name, default_unit: 'crate', opening: {} }, false),
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Accept', cls: 'primary', handler: async (m) => {
        const it = readItemFields(m);
        if (!it.name) { toast('Name is required', { error: true }); return false; }
        try { created = await S.store.saveItem(it); S.data.items.push(created); setData(S.data); return true; }
        catch (e) { toast(friendlyError(e), { error: true }); return false; }
      },
    }],
  });
  return created?.id || null;
}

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
          <span><b>${esc(l.name)}</b><small>${esc(l.name_en || '')}${l.phone ? ' · ' + esc(l.phone) : ''}${l.is_active === false ? ' · inactive' : ''}</small></span>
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
      return `<a class="row-link ${i.is_active === false ? 'inactive' : ''}" href="#/item-form/${i.id}"><span><b>${esc(i.name)}</b><small>${esc(i.name_en || '')} · default ${i.default_unit}</small></span><span class="amt">${esc(qty)}</span></a>`;
    }).join('') : '<div class="empty">None yet</div>';
  }
  $('#main').innerHTML = `<div class="tabs">
      <a class="tab ${tab === 'ledgers' ? 'on' : ''}" href="#${withQuery('/masters', { tab: 'ledgers' })}">Ledgers</a>
      <a class="tab ${tab === 'items' ? 'on' : ''}" href="#${withQuery('/masters', { tab: 'items' })}">Stock Items</a></div>
    <input class="search" type="search" id="mSearch" placeholder="Search name or phone…" value="${esc(q.s || '')}">
    <div class="card list">${body}</div>`;
  const s = $('#mSearch');
  s.addEventListener('input', debounce(() => { replaceQuery('/masters', { tab, s: s.value }); const pos = s.selectionStart; renderMasters(parts, { tab, s: s.value }); const n = $('#mSearch'); n.focus(); n.setSelectionRange(pos, pos); }, 250));
}

function ledgerFieldsHtml(l, allowedGroups = ['debtor', 'creditor', 'expense']) {
  const openLabel = { debtor: 'Opening udhaar (पिछला बाकी) — what the customer owed before you started this app', creditor: 'Opening payable — what you owed the supplier before you started this app', expense: '' }[l.grp];
  return `<div class="field"><label>Name (in Hindi) *</label><input id="lName" value="${esc(l.name || '')}" placeholder="e.g. शादाब" required></div>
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
    ${isNew ? '' : `<label class="check"><input type="checkbox" id="lActive" ${l.is_active !== false ? 'checked' : ''}> Active (untick to hide from lists)</label>
    <p class="muted">${usedCount} vouchers use this ledger. <a href="#/ledger/${l.id}">Open statement →</a></p>`}
  </form>`;
  const grpSel = $('#lGrp');
  grpSel.addEventListener('change', () => {
    const g = grpSel.value;
    $('#lOpenWrap').hidden = g === 'expense';
    $('#lOpenLabel').textContent = g === 'debtor' ? 'Opening udhaar (पिछला बाकी) — what the customer owed before you started this app' : 'Opening payable — what you owed the supplier before you started this app';
  });
  $('#lForm').addEventListener('input', () => { S.dirty = true; });
  const acts = [{ act: 'cancel', html: 'Cancel' }];
  if (!isNew) acts.push({ act: 'delete', html: 'Delete', cls: 'danger' });
  acts.push({ act: 'accept', html: 'Accept', cls: 'primary', disabled: !canWrite() });
  setActions(acts);
  bindBar(async (act) => {
    if (act === 'cancel') goBack();
    if (act === 'accept') {
      const data = readLedgerFields(document);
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
    if (act === 'delete') {
      if (!(await confirmBox('Delete ledger', `Delete "${l.name}"?`, 'Delete', true))) return;
      try { await S.store.deleteLedger(l.id); S.data.ledgers = S.data.ledgers.filter((x) => x.id !== l.id); setData(S.data); S.dirty = false; toast('Ledger deleted'); goBack(); }
      catch (e) { toast(friendlyError(e), { error: true, ms: 6000 }); }
    }
  });
}

function itemFieldsHtml(it, withOpening = true) {
  const op = it.opening || {};
  return `<div class="field"><label>Name (in Hindi) *</label><input id="iName" value="${esc(it.name || '')}" placeholder="e.g. सेब" required></div>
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
    ${isNew ? '' : `<label class="check"><input type="checkbox" id="iActive" ${it.is_active !== false ? 'checked' : ''}> Active</label>`}</form>`;
  $('#iForm').addEventListener('input', () => { S.dirty = true; });
  const acts = [{ act: 'cancel', html: 'Cancel' }];
  if (!isNew) acts.push({ act: 'delete', html: 'Delete', cls: 'danger' });
  acts.push({ act: 'accept', html: 'Accept', cls: 'primary', disabled: !canWrite() });
  setActions(acts);
  bindBar(async (act) => {
    if (act === 'cancel') goBack();
    if (act === 'accept') {
      const data = readItemFields(document);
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
    if (act === 'delete') {
      if (!(await confirmBox('Delete item', `Delete "${it.name}"?`, 'Delete', true))) return;
      try { await S.store.deleteItem(it.id); S.data.items = S.data.items.filter((x) => x.id !== it.id); setData(S.data); S.dirty = false; toast('Item deleted'); goBack(); }
      catch (e) { toast(friendlyError(e), { error: true, ms: 6000 }); }
    }
  });
}

function bindBar(handler) {
  const bar = $('#actionbar');
  const fn = (e) => { const act = e.target.closest('[data-act]')?.dataset.act; if (act) handler(act); };
  bar.addEventListener('click', fn);
  S.cleanup.push(() => bar.removeEventListener('click', fn));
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
  setActions([{ act: 'new', html: '+ Sales (F8)', cls: 'primary' }]);
  bindBar((a) => a === 'new' && go('/voucher/sales'));
}

const daysText = (d) => (d === 0 ? 'today' : d === 1 ? '1 day' : `${d} days`);

function waLink(ledger, amount) {
  const phone = (ledger.phone || '').replace(/\D/g, '');
  if (phone.length < 10) return null;
  const full = phone.length === 10 ? '91' + phone : phone;
  const tpl = S.data.settings.wa_template || 'नमस्ते {name}, N.S. Fruits में आपका बाकी ₹{amount} है ({date} तक)। कृपया जल्द जमा करें। धन्यवाद।';
  const text = tpl.replaceAll('{name}', ledger.name).replaceAll('{amount}', C.inr(amount)).replaceAll('{date}', C.billDate(today()));
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

function renderOutstanding(parts, q) {
  const grp = q.grp === 'creditor' ? 'creditor' : 'debtor';
  setTitle(grp === 'debtor' ? 'Outstanding — Receivables (Udhaar)' : 'Outstanding — Payables', 'O');
  const o = C.outstanding(S.data, grp, today());
  const search = (q.s || '').toLowerCase();
  const rows = o.rows.filter((r) => !search || `${r.ledger.name} ${r.ledger.name_en || ''}`.toLowerCase().includes(search));
  const sort = q.sort || 'amount';
  if (sort === 'days') rows.sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  if (sort === 'name') rows.sort((a, b) => a.ledger.name.localeCompare(b.ledger.name, 'hi'));
  $('#main').innerHTML = `<div class="tabs">
      <a class="tab ${grp === 'debtor' ? 'on' : ''}" href="#${withQuery('/outstanding', { grp: 'debtor' })}">Receivables</a>
      <a class="tab ${grp === 'creditor' ? 'on' : ''}" href="#${withQuery('/outstanding', { grp: 'creditor' })}">Payables</a></div>
    <div class="sumbar"><span>${rows.length} parties</span><b>${money(o.total)}</b></div>
    <div class="toolbar"><input class="search" type="search" id="oSearch" placeholder="Search…" value="${esc(q.s || '')}">
      <select id="oSort"><option value="amount">Highest first</option><option value="days" ${sort === 'days' ? 'selected' : ''}>Oldest payment first</option><option value="name" ${sort === 'name' ? 'selected' : ''}>Name</option></select></div>
    <div class="card list">${rows.length ? rows.map((r) => {
      const wa = grp === 'debtor' && r.balance > 0 ? waLink(r.ledger, r.balance) : null;
      return `<div class="row-out ${r.days !== null && r.days > 30 ? 'late' : ''}">
        <a class="ro-main" href="#/ledger/${r.ledger.id}"><b>${esc(r.ledger.name)}</b>
          <small>${r.lastPaid ? `Last ${grp === 'debtor' ? 'jama' : 'payment'}: ${C.tallyDate(r.lastPaid)} (${daysText(r.days)})` : r.lastBill ? `No payment since ${C.tallyDate(r.lastBill)} (${daysText(r.days)})` : 'Opening balance'}</small></a>
        <span class="amt">${balText(r.ledger, r.balance)}</span>
        <div class="ro-acts">
          <a class="btn small" href="#${withQuery('/voucher/' + (grp === 'debtor' ? 'receipt' : 'payment'), { party: r.ledger.id })}">${grp === 'debtor' ? 'Receive' : 'Pay'}</a>
          ${grp === 'debtor' ? `<a class="btn small" href="#/bill/${r.ledger.id}">Bill</a>` : ''}
          ${wa ? `<a class="btn small wa" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        </div></div>`;
    }).join('') : '<div class="empty">Nothing outstanding. 🎉</div>'}</div>`;
  const s = $('#oSearch');
  s.addEventListener('input', debounce(() => { const v = s.value; replaceQuery('/outstanding', { grp, s: v, sort }); renderOutstanding(parts, { grp, s: v, sort }); const n = $('#oSearch'); n.focus(); n.setSelectionRange(v.length, v.length); }, 250));
  $('#oSort').addEventListener('change', (e) => go(withQuery('/outstanding', { grp, s: q.s, sort: e.target.value })));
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
    if (['receipt', 'sales', 'purchase', 'payment'].includes(a)) go(withQuery('/voucher/' + a, { party: id }));
  });
}

function renderBill(parts, q) {
  const id = parts[1];
  const ledger = S.ledgersById.get(id);
  if (!ledger) { setTitle('Memo Bill'); $('#main').innerHTML = '<div class="card">Customer not found.</div>'; return; }
  setTitle(`Memo Bill: ${ledger.name}`);
  const t = today();
  const bal = C.allBalances(S.data).get(id);
  const sinceLast = bal?.lastReceipt ? C.addDays(bal.lastReceipt, 1) : null;
  const from = q.from || (sinceLast && sinceLast <= t ? sinceLast : t.slice(0, 8) + '01');
  const to = q.to || t;
  const m = C.memoBill(S.data, id, from, to, t);
  $('#main').innerHTML = `
    <div class="card form bill-opts">
      <div class="period"><label>Goods from <input type="date" id="pFrom" value="${from}"></label><label>To <input type="date" id="pTo" value="${to}"></label>
      <div class="chips">
        <button class="chip" data-b="today">Today</button>
        ${sinceLast ? '<button class="chip" data-b="since">Since last jama</button>' : ''}
        <button class="chip" data-b="month">This month</button>
        <button class="chip" data-b="week">7 days</button>
      </div></div>
      <div class="bill-sum"><span>पिछला बाकी <b>${C.inr(m.previous)}</b></span><span>Goods <b>${C.inr(m.goods)}</b></span><span>जमा <b>${C.inr(m.jama)}</b></span>${m.chhoot ? `<span>छूट <b>${C.inr(m.chhoot)}</b></span>` : ''}<span>बाकी <b>${C.inr(m.baki)}</b></span></div>
    </div>
    <div class="bill-wrap"><canvas id="billCanvas" aria-label="Memo bill preview"></canvas><div class="bill-loading">Drawing bill…</div></div>`;
  const nav = (f, tt) => go(withQuery('/bill/' + id, { from: f, to: tt }));
  $('#pFrom').onchange = () => nav($('#pFrom').value, $('#pTo').value);
  $('#pTo').onchange = () => nav($('#pFrom').value, $('#pTo').value);
  $$('[data-b]').forEach((b) => b.onclick = () => {
    const k = b.dataset.b;
    nav(k === 'today' ? t : k === 'since' ? sinceLast : k === 'week' ? C.addDays(t, -6) : t.slice(0, 8) + '01', t);
  });
  const canvas = $('#billCanvas');
  drawMemoBill(canvas, m).then(() => { $('.bill-loading')?.remove(); });
  const fileName = `${(ledger.name_en || 'customer').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_memo_${C.billDate(t).replaceAll('/', '-')}.png`;
  setActions([{ act: 'download', html: 'Download' }, { act: 'share', html: 'Share (WhatsApp)', cls: 'primary' }]);
  bindBar(async (a) => {
    const blob = await canvasBlob(canvas);
    if (!blob) return toast('Could not create the image', { error: true });
    if (a === 'share') {
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'N.S. Fruits memo', text: `${ledger.name} — बाकी ₹${C.inr(m.baki)}` }); }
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
  bindBar((a) => go('/voucher/' + a));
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
      <p class="muted">App version 1.0.0</p></div>`;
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
    <img src="icons/grapes.png" alt="" class="auth-logo"><h1>N.S. Fruits <span>Hisaab</span></h1>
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
    <img src="icons/grapes.png" alt="" class="auth-logo"><h1>N.S. Fruits <span>Hisaab</span></h1>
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
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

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
