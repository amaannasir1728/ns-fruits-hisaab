// =====================================================================
//  store.js — data layer. Two stores with the same methods:
//    SupabaseStore : real use — shared by all 3 phones, live sync.
//    LocalStore    : demo / trial — data stays in this browser only.
// =====================================================================
import { fyOf, linesTotal, r2, isoDate, addDays } from './calc.js';

const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

/** Turn database errors into messages a shopkeeper can act on. */
export function friendlyError(err) {
  const msg = err?.message || String(err);
  const code = err?.code;
  if (code === '23505' || /duplicate key/i.test(msg)) return 'This name already exists. Use a different name.';
  if (code === '23503' || /foreign key/i.test(msg)) return 'This is used in vouchers, so it cannot be deleted. Mark it inactive instead.';
  if (code === '42501' || /row-level security|not allowed/i.test(msg)) return 'Your login is not allowed to change data. Ask Amaan to add you as a member.';
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return 'No internet connection. Please try again.';
  if (/Invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  return msg;
}

const num = (x) => (x === null || x === undefined || x === '' ? 0 : Number(x));

function normLedger(l) {
  return { ...l, opening_balance: num(l.opening_balance), is_active: l.is_active !== false };
}
function normItem(i) {
  return { ...i, kg_per_crate: i.kg_per_crate === null || i.kg_per_crate === undefined ? null : Number(i.kg_per_crate), opening: i.opening || {}, is_active: i.is_active !== false };
}
function normVoucher(v) {
  const lines = (v.voucher_items || v.lines || [])
    .map((l) => ({ id: l.id, item_id: l.item_id, qty: num(l.qty), unit: l.unit, rate: num(l.rate), amount: r2(num(l.qty) * num(l.rate)), sort: num(l.sort) }))
    .sort((a, b) => a.sort - b.sort);
  const { voucher_items, ...rest } = v;
  return { ...rest, amount: num(v.amount), settled: num(v.settled), discount: num(v.discount), lines };
}

// ---------------------------------------------------------------------
// Supabase (real use)
// ---------------------------------------------------------------------
export class SupabaseStore {
  constructor(url, anonKey) {
    this.url = url;
    this.anonKey = anonKey;
    this.kind = 'supabase';
    this.client = null;
    this.channel = null;
  }

  async init() {
    const { createClient } = await import(SUPABASE_CDN);
    this.client = createClient(this.url, this.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'nsf_auth' },
    });
  }

  async currentUser() {
    const { data } = await this.client.auth.getSession();
    return data.session?.user || null;
  }

  async signIn(email, password) {
    const { data, error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data.user;
  }

  async signOut() {
    await this.client.auth.signOut();
  }

  /** Returns {display_name} for the logged-in user, or null when the login is not a member. */
  async membership(userId) {
    const { data, error } = await this.client.from('members').select('user_id, display_name').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data;
  }

  async #all(table, select = '*', order = 'created_at') {
    const out = [];
    const page = 1000;
    for (let from = 0; ; from += page) {
      const { data, error } = await this.client.from(table).select(select).order(order, { ascending: true }).range(from, from + page - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < page) break;
    }
    return out;
  }

  async loadAll() {
    const [ledgers, items, vouchers, settingsRows, members] = await Promise.all([
      this.#all('ledgers'),
      this.#all('stock_items'),
      this.#all('vouchers', '*, voucher_items(*)'),
      this.client.from('settings').select('data').eq('id', 1).maybeSingle(),
      this.client.from('members').select('user_id, display_name'),
    ]);
    if (settingsRows.error) throw settingsRows.error;
    return {
      ledgers: ledgers.map(normLedger),
      items: items.map(normItem),
      vouchers: vouchers.map(normVoucher),
      settings: settingsRows.data?.data || {},
      members: members.data || [],
    };
  }

  async saveLedger(l) {
    const row = {
      name: l.name.trim(), name_en: l.name_en?.trim() || null, grp: l.grp, phone: l.phone?.trim() || null,
      address: l.address?.trim() || null, opening_balance: r2(l.opening_balance), is_active: l.is_active !== false,
    };
    const q = l.id ? this.client.from('ledgers').update(row).eq('id', l.id) : this.client.from('ledgers').insert(row);
    const { data, error } = await q.select().single();
    if (error) throw error;
    return normLedger(data);
  }

  async deleteLedger(id) {
    const { error } = await this.client.from('ledgers').delete().eq('id', id);
    if (error) throw error;
  }

  /** Deletes a customer/supplier together with every entry made for them (one statement each). */
  async deleteLedgerWithEntries(id) {
    const v = await this.client.from('vouchers').delete().eq('ledger_id', id);
    if (v.error) throw v.error;
    await this.deleteLedger(id);
  }

  async saveItem(i) {
    const row = {
      name: i.name.trim(), name_en: i.name_en?.trim() || null, default_unit: i.default_unit,
      kg_per_crate: i.kg_per_crate ? Number(i.kg_per_crate) : null, opening: i.opening || {}, is_active: i.is_active !== false,
    };
    const q = i.id ? this.client.from('stock_items').update(row).eq('id', i.id) : this.client.from('stock_items').insert(row);
    const { data, error } = await q.select().single();
    if (error) throw error;
    return normItem(data);
  }

  async deleteItem(id) {
    const { error } = await this.client.from('stock_items').delete().eq('id', id);
    if (error) throw error;
  }

  async saveVoucher(v) {
    const payload = {
      id: v.id || null, vtype: v.vtype, vdate: v.vdate, ledger_id: v.ledger_id || null,
      amount: r2(v.amount), settled: r2(v.settled), discount: r2(v.discount), mode: v.mode || 'credit',
      narration: v.narration?.trim() || null,
      items: (v.lines || []).map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit: l.unit, rate: r2(l.rate) })),
    };
    const { data, error } = await this.client.rpc('save_voucher', { payload });
    if (error) throw error;
    const id = Array.isArray(data) ? data[0].id : data.id;
    const full = await this.client.from('vouchers').select('*, voucher_items(*)').eq('id', id).single();
    if (full.error) throw full.error;
    return normVoucher(full.data);
  }

  async deleteVoucher(id) {
    const { error } = await this.client.from('vouchers').delete().eq('id', id);
    if (error) throw error;
  }

  async saveSettings(settings) {
    const { error } = await this.client.from('settings').update({ data: settings }).eq('id', 1);
    if (error) throw error;
  }

  /** Calls onChange() whenever another phone changes data. */
  subscribe(onChange) {
    if (this.channel) this.client.removeChannel(this.channel);
    this.channel = this.client
      .channel('nsf-db')
      .on('postgres_changes', { event: '*', schema: 'public' }, () => onChange())
      .subscribe();
  }
}

// ---------------------------------------------------------------------
// Local (demo / trial): everything in localStorage of this browser.
// ---------------------------------------------------------------------
const LS_KEY = 'nsf_demo_v1';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const nowIso = () => new Date().toISOString();

export class LocalStore {
  constructor() {
    this.kind = 'demo';
    this.db = { ledgers: [], items: [], vouchers: [], settings: {} };
  }

  async init() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) this.db = JSON.parse(raw);
    } catch {
      this.db = { ledgers: [], items: [], vouchers: [], settings: {} };
    }
  }

  #persist() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(this.db));
    } catch (e) {
      throw new Error('Phone storage is full or blocked. Export a backup and clear old data.');
    }
  }

  async currentUser() { return { id: 'demo', email: 'demo' }; }
  async signIn() { return this.currentUser(); }
  async signOut() {}
  async membership() { return { display_name: 'Demo user' }; }

  async loadAll() {
    const c = structuredClone(this.db);
    return { ledgers: c.ledgers.map(normLedger), items: c.items.map(normItem), vouchers: c.vouchers.map(normVoucher), settings: c.settings || {}, members: [] };
  }

  #uniqueName(list, name, id, extra = () => true) {
    const n = name.trim().toLowerCase();
    if (list.some((x) => x.id !== id && extra(x) && x.name.trim().toLowerCase() === n)) {
      const e = new Error('duplicate key'); e.code = '23505'; throw e;
    }
  }

  async saveLedger(l) {
    if (!l.name?.trim()) throw new Error('Name is required');
    this.#uniqueName(this.db.ledgers, l.name, l.id, (x) => x.grp === l.grp);
    const row = { ...l, name: l.name.trim(), opening_balance: r2(l.opening_balance), is_active: l.is_active !== false, updated_at: nowIso() };
    if (l.id) {
      const i = this.db.ledgers.findIndex((x) => x.id === l.id);
      this.db.ledgers[i] = { ...this.db.ledgers[i], ...row };
    } else {
      row.id = uid(); row.created_at = nowIso();
      this.db.ledgers.push(row);
    }
    this.#persist();
    return normLedger(row);
  }

  async deleteLedger(id) {
    if (this.db.vouchers.some((v) => v.ledger_id === id)) { const e = new Error('foreign key'); e.code = '23503'; throw e; }
    this.db.ledgers = this.db.ledgers.filter((x) => x.id !== id);
    this.#persist();
  }

  async deleteLedgerWithEntries(id) {
    this.db.vouchers = this.db.vouchers.filter((v) => v.ledger_id !== id);
    this.db.ledgers = this.db.ledgers.filter((x) => x.id !== id);
    this.#persist();
  }

  async saveItem(it) {
    if (!it.name?.trim()) throw new Error('Name is required');
    this.#uniqueName(this.db.items, it.name, it.id);
    const row = { ...it, name: it.name.trim(), is_active: it.is_active !== false, updated_at: nowIso() };
    if (it.id) {
      const i = this.db.items.findIndex((x) => x.id === it.id);
      this.db.items[i] = { ...this.db.items[i], ...row };
    } else {
      row.id = uid(); row.created_at = nowIso();
      this.db.items.push(row);
    }
    this.#persist();
    return normItem(row);
  }

  async deleteItem(id) {
    if (this.db.vouchers.some((v) => (v.lines || []).some((l) => l.item_id === id))) { const e = new Error('foreign key'); e.code = '23503'; throw e; }
    this.db.items = this.db.items.filter((x) => x.id !== id);
    this.#persist();
  }

  async saveVoucher(v) {
    const fy = fyOf(v.vdate);
    const lines = (v.lines || []).map((l, i) => ({ id: l.id || uid(), item_id: l.item_id, qty: Number(l.qty), unit: l.unit, rate: r2(l.rate), sort: i }));
    const amount = ['sales', 'purchase'].includes(v.vtype) ? linesTotal(lines) : v.vtype === 'wastage' ? 0 : r2(v.amount);
    if (['sales', 'purchase'].includes(v.vtype) && r2(v.settled) > amount) throw new Error('Paid now cannot be more than the bill total');
    const existing = v.id ? this.db.vouchers.find((x) => x.id === v.id) : null;
    if (v.id && !existing) throw new Error('Voucher not found');
    let vno = existing?.vno;
    if (!existing || existing.fy !== fy || existing.vtype !== v.vtype) {
      vno = 1 + Math.max(0, ...this.db.vouchers.filter((x) => x.vtype === v.vtype && x.fy === fy && x.id !== v.id).map((x) => x.vno || 0));
    }
    const row = {
      id: v.id || uid(), vtype: v.vtype, vno, fy, vdate: v.vdate, ledger_id: v.ledger_id || null,
      amount, settled: r2(v.settled), discount: r2(v.discount), mode: v.mode || 'credit', narration: v.narration?.trim() || null,
      created_at: existing?.created_at || nowIso(), updated_at: nowIso(), lines,
    };
    if (existing) this.db.vouchers[this.db.vouchers.indexOf(existing)] = row;
    else this.db.vouchers.push(row);
    this.#persist();
    return normVoucher(row);
  }

  async deleteVoucher(id) {
    this.db.vouchers = this.db.vouchers.filter((x) => x.id !== id);
    this.#persist();
  }

  async saveSettings(settings) {
    this.db.settings = settings;
    this.#persist();
  }

  subscribe() {}

  /** Replace everything with a backup file (demo mode only). */
  async restore(backup) {
    const b = backup?.data || backup;
    if (!Array.isArray(b?.ledgers) || !Array.isArray(b?.vouchers)) throw new Error('This is not an N.S. Fruits backup file');
    this.db = { ledgers: b.ledgers, items: b.items || [], vouchers: b.vouchers.map((v) => ({ ...v, lines: v.lines || v.voucher_items || [] })), settings: b.settings || {} };
    this.#persist();
  }

  async clear() {
    this.db = { ledgers: [], items: [], vouchers: [], settings: {} };
    this.#persist();
  }

  /** Realistic sample data for trying the app, dated around today. */
  async loadSample() {
    const t = isoDate();
    const d = (n) => addDays(t, n);
    const L = (name, name_en, grp, opening_balance = 0, phone = '') => ({ id: uid(), name, name_en, grp, opening_balance, phone, is_active: true, created_at: nowIso() });
    const I = (name, name_en, default_unit, opening = {}) => ({ id: uid(), name, name_en, default_unit, kg_per_crate: null, opening, is_active: true, created_at: nowIso() });
    const shadab = L('शादाब', 'Shadab', 'debtor', 4500, '9800000001');
    const pintu = L('पिंटू दादर', 'Pintu Dadar', 'debtor', 12000, '9800000002');
    const ramesh = L('रमेश वाशी', 'Ramesh Vashi', 'debtor', 0, '9800000003');
    const salim = L('सलीम भिंडी बाज़ार', 'Salim Bhendi Bazar', 'debtor', 2300);
    const nashik = L('नासिक फार्म', 'Nashik Farm', 'creditor', 15000);
    const kashmir = L('कश्मीर एप्पल्स', 'Kashmir Apples', 'creditor', 0);
    const hamali = L('हमाली', 'Hamali (labour)', 'expense');
    const tempo = L('टेम्पो भाड़ा', 'Tempo transport', 'expense');
    const seb = I('सेब', 'Apple', 'peti', { peti: { qty: 20, value: 24000 } });
    const anar = I('अनार', 'Pomegranate', 'kg', { kg: { qty: 50, value: 4000 } });
    const kela = I('केला', 'Banana', 'dozen');
    const mosambi = I('मोसंबी', 'Sweet lime', 'crate');
    const santra = I('संतरा', 'Orange', 'crate');
    this.db = { ledgers: [shadab, pintu, ramesh, salim, nashik, kashmir, hamali, tempo], items: [seb, anar, kela, mosambi, santra], vouchers: [], settings: { opening_cash: 8000, opening_gpay: 0, opening_bank: 45000 } };
    const ln = (item, qty, unit, rate) => ({ item_id: item.id, qty, unit, rate });
    const vs = [
      { vtype: 'purchase', vdate: d(-9), ledger_id: kashmir.id, settled: 20000, mode: 'bank', lines: [ln(seb, 60, 'peti', 1150)] },
      { vtype: 'purchase', vdate: d(-9), ledger_id: nashik.id, settled: 0, mode: 'credit', lines: [ln(anar, 200, 'kg', 80), ln(mosambi, 40, 'crate', 450), ln(kela, 40, 'dozen', 38)] },
      { vtype: 'sales', vdate: d(-8), ledger_id: shadab.id, settled: 0, mode: 'credit', lines: [ln(seb, 3, 'peti', 1700), ln(anar, 20, 'kg', 120)] },
      { vtype: 'sales', vdate: d(-8), ledger_id: pintu.id, settled: 5000, mode: 'cash', lines: [ln(seb, 5, 'peti', 1650), ln(mosambi, 4, 'crate', 600)] },
      { vtype: 'payment', vdate: d(-8), ledger_id: hamali.id, amount: 600, mode: 'cash', narration: 'Unloading 2 trucks' },
      { vtype: 'sales', vdate: d(-6), ledger_id: ramesh.id, settled: 3000, mode: 'gpay', lines: [ln(anar, 25, 'kg', 125), ln(kela, 10, 'dozen', 60)] },
      { vtype: 'receipt', vdate: d(-5), ledger_id: pintu.id, amount: 8000, discount: 0, mode: 'gpay' },
      { vtype: 'sales', vdate: d(-4), ledger_id: shadab.id, settled: 0, mode: 'credit', lines: [ln(seb, 2, 'peti', 1700)] },
      { vtype: 'sales', vdate: d(-4), ledger_id: shadab.id, settled: 0, mode: 'credit', lines: [ln(mosambi, 3, 'crate', 620)] },
      { vtype: 'payment', vdate: d(-3), ledger_id: nashik.id, amount: 15000, discount: 0, mode: 'bank' },
      { vtype: 'receipt', vdate: d(-2), ledger_id: shadab.id, amount: 5000, discount: 100, mode: 'cash' },
      { vtype: 'wastage', vdate: d(-2), lines: [ln(anar, 6, 'kg', 0)], narration: 'Spoilt' },
      { vtype: 'sales', vdate: d(-1), ledger_id: salim.id, settled: 0, mode: 'credit', lines: [ln(seb, 4, 'peti', 1720), ln(anar, 30, 'kg', 118)] },
      { vtype: 'payment', vdate: d(-1), ledger_id: tempo.id, amount: 1200, mode: 'cash', narration: 'Nashik load' },
      { vtype: 'sales', vdate: t, ledger_id: shadab.id, settled: 0, mode: 'credit', lines: [ln(anar, 15, 'kg', 120), ln(kela, 6, 'dozen', 60)] },
      { vtype: 'sales', vdate: t, ledger_id: ramesh.id, settled: 4400, mode: 'cash', lines: [ln(seb, 2, 'peti', 1700), ln(mosambi, 2, 'crate', 500)] },
    ];
    for (const v of vs) await this.saveVoucher({ amount: 0, settled: 0, discount: 0, narration: '', ...v });
  }
}
