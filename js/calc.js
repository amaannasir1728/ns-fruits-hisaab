// =====================================================================
//  calc.js — the accounting engine (pure functions, no DOM, no network).
//  Every report in the app is computed here, so it can be unit-tested.
//
//  Data shape (same in Supabase and demo mode):
//    data.ledgers  [{id, name, name_en, grp: 'debtor'|'creditor'|'expense', phone, opening_balance, is_active}]
//    data.items    [{id, name, name_en, default_unit, kg_per_crate, opening: {unit: {qty, value}}, is_active}]
//    data.vouchers [{id, vtype, vno, fy, vdate: 'YYYY-MM-DD', ledger_id, amount, settled, discount, mode,
//                    narration, created_at, lines: [{item_id, qty, unit, rate, amount, sort}]}]
//    data.settings {opening_cash, opening_gpay, opening_bank, ...}
// =====================================================================
import { fruitHindi } from './hindi.js';

export const UNITS = ['crate', 'peti', 'kg', 'dozen', 'pcs'];
export const MODES = ['cash', 'gpay', 'bank'];
export const VTYPES = ['sales', 'receipt', 'purchase', 'payment', 'wastage'];

export const VTYPE_LABEL = {
  sales: 'Sales', receipt: 'Receipt', purchase: 'Purchase', payment: 'Payment', wastage: 'Stock Journal (Wastage)',
};
export const MODE_LABEL = { cash: 'Cash', gpay: 'GPay', bank: 'Bank', credit: 'Credit (Udhaar)' };
export const GROUP_LABEL = { debtor: 'Sundry Debtors', creditor: 'Sundry Creditors', expense: 'Indirect Expenses' };

// Packing words are written in Hindi after the fruit name on the memo bill (e.g. "सेब पेटी").
export const UNIT_HINDI_PACKING = { crate: 'क्रेट', peti: 'पेटी' };

// ---------- number & date helpers ----------

/** Round to 2 decimals without floating point drift (0.1 + 0.2 → 0.3). */
export const r2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON * 100) / 100;

/** Indian digit grouping: 1234567.5 → "12,34,567.50"; whole numbers have no decimals. */
export function inr(n, { decimals = 'auto' } = {}) {
  const v = r2(n);
  const neg = v < 0;
  const abs = Math.abs(v);
  const whole = Math.floor(abs + 1e-9);
  const frac = Math.round((abs - whole) * 100);
  let s = String(whole);
  if (s.length > 3) {
    let head = s.slice(0, -3);
    const tail = s.slice(-3);
    const parts = [];
    while (head.length > 2) { parts.unshift(head.slice(-2)); head = head.slice(0, -2); }
    if (head) parts.unshift(head);
    s = parts.join(',') + ',' + tail;
  }
  const showDec = decimals === true || (decimals === 'auto' && frac !== 0);
  if (showDec) s += '.' + String(frac).padStart(2, '0');
  return (neg ? '-' : '') + s;
}

/** Quantity without trailing zeros: 3 → "3", 2.5 → "2.5", 1.25 → "1.25". */
export const qtyStr = (q) => String(Math.round((Number(q) || 0) * 1000) / 1000);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM-DD' for a JS Date in local time. */
export function isoDate(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Tally style: '2026-12-11' → '11-Dec-26'. */
export function tallyDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${Number(d)}-${MONTHS[Number(m) - 1]}-${y.slice(2)}`;
}

/** Memo bill style: '2026-12-06' → '6/12/26'. */
export function billDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${Number(d)}/${Number(m)}/${y.slice(2)}`;
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return isoDate(dt);
}

export function daysBetween(fromIso, toIso) {
  const a = new Date(fromIso + 'T00:00:00');
  const b = new Date(toIso + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

/** Indian financial year (April–March) of a date: '2026-12-11' → '2026-27'. */
export function fyOf(iso) {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** First and last day of the financial year that contains iso. */
export function fyRange(iso) {
  const start = Number(fyOf(iso).slice(0, 4));
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
}

// ---------- lookups ----------

export function indexById(list) {
  const m = new Map();
  for (const x of list || []) m.set(x.id, x);
  return m;
}

/** Vouchers sorted the way Tally lists them: by date, then entry time, then number. */
export function sortVouchers(vouchers) {
  return [...vouchers].sort((a, b) =>
    a.vdate < b.vdate ? -1 : a.vdate > b.vdate ? 1
      : (a.created_at || '') < (b.created_at || '') ? -1 : (a.created_at || '') > (b.created_at || '') ? 1
        : (a.vno || 0) - (b.vno || 0));
}

export const linesTotal = (lines) => r2((lines || []).reduce((s, l) => s + r2(Number(l.qty) * Number(l.rate)), 0));

// ---------- ledger effects ----------

/** Dr/Cr effect of one voucher on its party ledger (mirrors the SQL view v_ledger_entries). */
export function entryOf(v) {
  const amount = Number(v.amount) || 0;
  const settled = Number(v.settled) || 0;
  const discount = Number(v.discount) || 0;
  switch (v.vtype) {
    case 'sales': return { dr: amount, cr: settled };
    case 'purchase': return { dr: settled, cr: amount };
    case 'receipt': return { dr: 0, cr: amount + discount };
    case 'payment': return { dr: amount + discount, cr: 0 };
    default: return { dr: 0, cr: 0 };
  }
}

/** +1 when Dr increases the natural balance (customers, expenses), −1 for suppliers. */
export const ledgerSign = (ledger) => (ledger && ledger.grp === 'creditor' ? -1 : 1);

/** Opening of a ledger as a natural balance (customer: owes us; supplier: we owe). */
export const ledgerOpening = (ledger) => (ledger && ledger.grp === 'expense' ? 0 : Number(ledger?.opening_balance) || 0);

/**
 * Balance of one ledger.
 * @param {object} opts { upto: 'YYYY-MM-DD' inclusive, before: 'YYYY-MM-DD' exclusive }
 */
export function ledgerBalance(data, ledgerId, opts = {}) {
  const ledger = indexById(data.ledgers).get(ledgerId);
  if (!ledger) return 0;
  const s = ledgerSign(ledger);
  let bal = ledgerOpening(ledger);
  for (const v of data.vouchers) {
    if (v.ledger_id !== ledgerId) continue;
    if (opts.upto && v.vdate > opts.upto) continue;
    if (opts.before && v.vdate >= opts.before) continue;
    const e = entryOf(v);
    bal += s * (e.dr - e.cr);
  }
  return r2(bal);
}

/** Balances of every ledger in one pass. Returns Map(id → {balance, lastSale, lastReceipt, lastPurchase, lastPayment}). */
export function allBalances(data, { upto } = {}) {
  const map = new Map();
  for (const l of data.ledgers) {
    map.set(l.id, { balance: ledgerOpening(l), lastSale: null, lastReceipt: null, lastPurchase: null, lastPayment: null });
  }
  const byId = indexById(data.ledgers);
  for (const v of data.vouchers) {
    if (!v.ledger_id || (upto && v.vdate > upto)) continue;
    const rec = map.get(v.ledger_id);
    if (!rec) continue;
    const e = entryOf(v);
    rec.balance += ledgerSign(byId.get(v.ledger_id)) * (e.dr - e.cr);
    const keys = [{ sales: 'lastSale', receipt: 'lastReceipt', purchase: 'lastPurchase', payment: 'lastPayment' }[v.vtype]];
    // Money paid at the time of a sale / purchase also counts as a payment.
    if (v.vtype === 'sales' && Number(v.settled) > 0) keys.push('lastReceipt');
    if (v.vtype === 'purchase' && Number(v.settled) > 0) keys.push('lastPayment');
    for (const key of keys) if (key && (!rec[key] || v.vdate > rec[key])) rec[key] = v.vdate;
  }
  for (const rec of map.values()) rec.balance = r2(rec.balance);
  return map;
}

/**
 * Outstanding list (Tally: Bills Receivable / Payable).
 * @param {'debtor'|'creditor'} grp
 */
export function outstanding(data, grp = 'debtor', today = isoDate()) {
  const bal = allBalances(data);
  const rows = data.ledgers
    .filter((l) => l.grp === grp && l.is_active !== false)
    .map((l) => {
      const b = bal.get(l.id);
      const lastPaid = grp === 'debtor' ? b.lastReceipt : b.lastPayment;
      const lastBill = grp === 'debtor' ? b.lastSale : b.lastPurchase;
      const since = lastPaid || lastBill;
      return {
        ledger: l,
        balance: b.balance,
        lastPaid,
        lastBill,
        days: since ? daysBetween(since, today) : null,
      };
    })
    .filter((r) => Math.abs(r.balance) >= 0.01)
    .sort((a, b) => b.balance - a.balance);
  const total = r2(rows.reduce((s, r) => s + r.balance, 0));
  return { rows, total };
}

// ---------- voucher descriptions ----------

/** Short text for a voucher's items: "सेब 3 peti, अनार 20 kg". */
export function itemsSummary(v, itemsById) {
  return (v.lines || [])
    .map((l) => `${itemsById.get(l.item_id)?.name || '?'} ${qtyStr(l.qty)} ${l.unit}`)
    .join(', ');
}

/** Ledger statement (Tally: Ledger Vouchers) with running balance. */
export function statement(data, ledgerId, from, to) {
  const ledger = indexById(data.ledgers).get(ledgerId);
  const itemsById = indexById(data.items);
  const s = ledgerSign(ledger);
  const opening = ledgerBalance(data, ledgerId, { before: from });
  let bal = opening;
  let totalDr = 0;
  let totalCr = 0;
  const rows = [];
  for (const v of sortVouchers(data.vouchers)) {
    if (v.ledger_id !== ledgerId || v.vdate < from || v.vdate > to) continue;
    const e = entryOf(v);
    if (e.dr === 0 && e.cr === 0) continue;
    bal = r2(bal + s * (e.dr - e.cr));
    totalDr += e.dr;
    totalCr += e.cr;
    let particulars = '';
    if (v.vtype === 'sales' || v.vtype === 'purchase') {
      particulars = itemsSummary(v, itemsById);
      if (Number(v.settled) > 0) particulars += ` (paid ${inr(v.settled)} ${MODE_LABEL[v.mode] || ''})`;
    } else {
      particulars = MODE_LABEL[v.mode] || '';
      if (Number(v.discount) > 0) particulars += ` + discount ${inr(v.discount)}`;
    }
    if (v.narration) particulars += ` — ${v.narration}`;
    rows.push({ voucher: v, date: v.vdate, dr: r2(e.dr), cr: r2(e.cr), balance: bal, particulars });
  }
  return { ledger, from, to, opening, rows, totalDr: r2(totalDr), totalCr: r2(totalCr), closing: r2(bal) };
}

// ---------- day book & registers ----------

export function dayBook(data, from, to = from) {
  const ledgers = indexById(data.ledgers);
  const itemsById = indexById(data.items);
  const rows = sortVouchers(data.vouchers)
    .filter((v) => v.vdate >= from && v.vdate <= to)
    .map((v) => ({
      voucher: v,
      party: v.ledger_id ? ledgers.get(v.ledger_id)?.name || '?' : 'Wastage',
      detail: v.lines?.length ? itemsSummary(v, itemsById) : (MODE_LABEL[v.mode] || ''),
      amount: r2(v.amount),
    }));
  const totals = {};
  for (const t of VTYPES) totals[t] = 0;
  for (const r of rows) totals[r.voucher.vtype] = r2(totals[r.voucher.vtype] + r.amount);
  return { rows, totals };
}

// ---------- cash / gpay / bank book ----------

/** Money in/out of one payment mode caused by a voucher (positive = money came in). */
export function cashFlowOf(v, mode) {
  if (v.mode !== mode) return 0;
  switch (v.vtype) {
    case 'sales': return Number(v.settled) || 0;
    case 'receipt': return Number(v.amount) || 0;
    case 'purchase': return -(Number(v.settled) || 0);
    case 'payment': return -(Number(v.amount) || 0);
    default: return 0;
  }
}

export function cashBook(data, mode, from, to) {
  const ledgers = indexById(data.ledgers);
  let opening = Number(data.settings?.[`opening_${mode}`]) || 0;
  for (const v of data.vouchers) if (v.vdate < from) opening += cashFlowOf(v, mode);
  opening = r2(opening);
  let bal = opening;
  let totalIn = 0;
  let totalOut = 0;
  const rows = [];
  for (const v of sortVouchers(data.vouchers)) {
    if (v.vdate < from || v.vdate > to) continue;
    const f = cashFlowOf(v, mode);
    if (!f) continue;
    bal = r2(bal + f);
    if (f > 0) totalIn += f; else totalOut -= f;
    rows.push({ voucher: v, date: v.vdate, party: ledgers.get(v.ledger_id)?.name || '', inAmt: f > 0 ? r2(f) : 0, outAmt: f < 0 ? r2(-f) : 0, balance: bal });
  }
  return { mode, opening, rows, totalIn: r2(totalIn), totalOut: r2(totalOut), closing: r2(bal) };
}

// ---------- stock ----------

/**
 * Stock summary per item and unit for a period.
 * Valuation: weighted average purchase rate of everything that came in up to `to` (incl. opening).
 */
export function stockSummary(data, from, to) {
  const out = [];
  for (const item of data.items) {
    const units = {};
    const ensure = (u) => (units[u] ||= {
      unit: u, openQty: 0, inQty: 0, inValue: 0, outQty: 0, outValue: 0, wasteQty: 0,
      _allInQty: 0, _allInValue: 0,
    });
    for (const [u, o] of Object.entries(item.opening || {})) {
      const rec = ensure(u);
      rec.openQty += Number(o.qty) || 0;
      rec._allInQty += Number(o.qty) || 0;
      rec._allInValue += Number(o.value) || 0;
    }
    for (const v of data.vouchers) {
      if (!v.lines?.length || (to && v.vdate > to)) continue;
      for (const l of v.lines) {
        if (l.item_id !== item.id) continue;
        const rec = ensure(l.unit);
        const q = Number(l.qty) || 0;
        const amt = r2(q * (Number(l.rate) || 0));
        const inPeriod = !from || v.vdate >= from;
        if (v.vtype === 'purchase') {
          rec._allInQty += q;
          rec._allInValue += amt;
          if (inPeriod) { rec.inQty += q; rec.inValue += amt; } else rec.openQty += q;
        } else if (v.vtype === 'sales') {
          if (inPeriod) { rec.outQty += q; rec.outValue += amt; } else rec.openQty -= q;
        } else if (v.vtype === 'wastage') {
          if (inPeriod) rec.wasteQty += q; else rec.openQty -= q;
        }
      }
    }
    const list = Object.values(units).map((rec) => {
      const avgRate = rec._allInQty > 0 ? rec._allInValue / rec._allInQty : 0;
      const closingQty = Math.round((rec.openQty + rec.inQty - rec.outQty - rec.wasteQty) * 1000) / 1000;
      return {
        unit: rec.unit,
        openQty: Math.round(rec.openQty * 1000) / 1000,
        inQty: rec.inQty,
        inValue: r2(rec.inValue),
        outQty: rec.outQty,
        outValue: r2(rec.outValue),
        wasteQty: rec.wasteQty,
        closingQty,
        avgRate: r2(avgRate),
        closingValue: closingQty > 0 ? r2(closingQty * avgRate) : 0,
      };
    }).sort((a, b) => UNITS.indexOf(a.unit) - UNITS.indexOf(b.unit));
    out.push({ item, units: list, closingValue: r2(list.reduce((s, u) => s + u.closingValue, 0)) });
  }
  out.sort((a, b) => a.item.name.localeCompare(b.item.name, 'hi'));
  return { rows: out, closingValue: r2(out.reduce((s, r) => s + r.closingValue, 0)) };
}

/** Value of all stock at the end of a day. */
export const stockValueAt = (data, iso) => stockSummary(data, null, iso).closingValue;

/** Last rate used for an item in a unit (optionally for one party) — speeds up entry. */
export function lastRate(data, itemId, unit, vtype = 'sales', ledgerId = null) {
  let best = null;
  for (const v of data.vouchers) {
    if (v.vtype !== vtype || (ledgerId && v.ledger_id !== ledgerId)) continue;
    for (const l of v.lines || []) {
      if (l.item_id === itemId && l.unit === unit) {
        const key = `${v.vdate}|${v.created_at || ''}|${String(v.vno || 0).padStart(9, '0')}`;
        if (!best || key > best.key) best = { key, rate: Number(l.rate) };
      }
    }
  }
  return best ? best.rate : null;
}

// ---------- profit & loss ----------

export function profitLoss(data, from, to) {
  const ledgers = indexById(data.ledgers);
  let sales = 0;
  let purchases = 0;
  let discountAllowed = 0;
  let discountReceived = 0;
  const exp = new Map();
  for (const v of data.vouchers) {
    if (v.vdate < from || v.vdate > to) continue;
    if (v.vtype === 'sales') sales += Number(v.amount) || 0;
    else if (v.vtype === 'purchase') purchases += Number(v.amount) || 0;
    else if (v.vtype === 'receipt') discountAllowed += Number(v.discount) || 0;
    else if (v.vtype === 'payment') {
      const l = ledgers.get(v.ledger_id);
      if (l?.grp === 'expense') exp.set(l.id, (exp.get(l.id) || 0) + (Number(v.amount) || 0));
      else discountReceived += Number(v.discount) || 0;
    }
  }
  const openingStock = stockValueAt(data, addDays(from, -1));
  const closingStock = stockValueAt(data, to);
  const grossProfit = r2(sales + closingStock - openingStock - purchases);
  const expenses = [...exp.entries()]
    .map(([id, amount]) => ({ ledger: ledgers.get(id), amount: r2(amount) }))
    .sort((a, b) => b.amount - a.amount);
  const totalExpenses = r2(expenses.reduce((s, e) => s + e.amount, 0));
  const netProfit = r2(grossProfit - totalExpenses - discountAllowed + discountReceived);
  return {
    from, to,
    sales: r2(sales), purchases: r2(purchases), openingStock, closingStock, grossProfit,
    expenses, totalExpenses, discountAllowed: r2(discountAllowed), discountReceived: r2(discountReceived), netProfit,
  };
}

// ---------- memo bill ----------

/** Text of one memo line. Only "kg" is written; crate / peti / dozen / pcs are left out:
 *  "3 सेब × 1,700", "20 kg अनार × 120". The fruit name is always in Hindi. */
export function billLineText(line, itemName) {
  const q = qtyStr(line.qty);
  const name = fruitHindi(itemName);
  const body = line.unit === 'kg' ? `${q} kg ${name}` : `${q} ${name}`;
  return `${body} × ${inr(line.rate)}`;
}

/**
 * Memo bill for a customer between two dates.
 *   previous (पिछला बाकी) = balance before `from`
 *   groups              = goods per date, one combined amount per date
 *   jama (जमा)          = money received in the period (at sale time + receipts)
 *   chhoot (छूट)        = discount given in the period
 *   baki (बाकी)         = previous + goods − jama − chhoot  (always equals the ledger balance on `to`)
 */
export function memoBill(data, ledgerId, from, to, memoDate = isoDate()) {
  const ledger = indexById(data.ledgers).get(ledgerId);
  const itemsById = indexById(data.items);
  const previous = ledgerBalance(data, ledgerId, { before: from });
  const groupsByDate = new Map();
  let jama = 0;
  let chhoot = 0;
  const jamaDates = [];
  const sign = ledgerSign(ledger);
  for (const v of sortVouchers(data.vouchers)) {
    if (v.ledger_id !== ledgerId || v.vdate < from || v.vdate > to) continue;
    const g = groupsByDate.get(v.vdate) || { date: v.vdate, lines: [], total: 0 };
    if (v.vtype === 'sales' || v.vtype === 'purchase') {
      for (const l of [...(v.lines || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0))) {
        const name = itemsById.get(l.item_id)?.name || '?';
        const amount = r2(Number(l.qty) * Number(l.rate));
        // Same fruit, unit and rate on the same date (e.g. two small sales) → one line.
        const same = g.lines.find((x) => x.itemId === l.item_id && x.unit === l.unit && x.rate === Number(l.rate));
        if (same) {
          same.qty = Math.round((same.qty + Number(l.qty)) * 1000) / 1000;
          same.amount = r2(same.amount + amount);
          same.text = billLineText({ qty: same.qty, unit: same.unit, rate: same.rate }, name);
        } else {
          g.lines.push({ text: billLineText(l, name), itemId: l.item_id, item: fruitHindi(name), qty: Number(l.qty), unit: l.unit, rate: Number(l.rate), amount });
        }
        g.total = r2(g.total + amount);
      }
      groupsByDate.set(v.vdate, g);
      if (Number(v.settled) > 0) { jama += Number(v.settled); jamaDates.push({ date: v.vdate, amount: r2(v.settled), mode: v.mode }); }
    } else if (v.vtype === 'receipt') {
      jama += Number(v.amount) || 0;
      chhoot += Number(v.discount) || 0;
      jamaDates.push({ date: v.vdate, amount: r2(v.amount), mode: v.mode });
    } else if (v.vtype === 'payment') {
      // Money paid back to a customer (rare): increases what they owe, shown as a line.
      const amount = r2((Number(v.amount) || 0) + (Number(v.discount) || 0));
      g.lines.push({ text: `नकद वापसी (${MODE_LABEL[v.mode] || ''})`, item: 'नकद वापसी', qty: 1, unit: '', rate: amount, amount });
      g.total = r2(g.total + amount);
      groupsByDate.set(v.vdate, g);
    }
  }
  const groups = [...groupsByDate.values()].filter((g) => g.lines.length).sort((a, b) => (a.date < b.date ? -1 : 1));
  const goods = r2(groups.reduce((s, g) => s + g.total, 0));
  const total = r2(previous + goods);
  const baki = r2(total - jama - chhoot);
  const check = ledgerBalance(data, ledgerId, { upto: to });
  return {
    ledger, from, to, memoDate,
    previous, groups, goods, total,
    jama: r2(jama), chhoot: r2(chhoot), jamaDates, baki,
    balanced: sign === 1 ? Math.abs(baki - check) < 0.01 : true,
  };
}

/**
 * Closing rows of the memo bill.
 *   With जमा (money received / छूट in the period, and showJama on): पिछला बाकी, Total, जमा, (छूट), बाकी
 *   Without जमा:                                                    पिछला बाकी, Total  ← Total is the last line
 */
export function billSummaryRows(m, { showJama = true } = {}) {
  const rows = [];
  if (Math.abs(m.previous) >= 0.01) rows.push({ label: 'पिछला बाकी', amount: m.previous });
  const withJama = showJama && (m.jama > 0 || m.chhoot > 0);
  if (!withJama) {
    rows.push({ label: 'Total', amount: m.total, ruleAbove: true, double: true, strong: true });
    return rows;
  }
  rows.push({ label: 'Total', amount: m.total, ruleAbove: true });
  if (m.jama > 0) rows.push({ label: 'जमा', amount: m.jama });
  if (m.chhoot > 0) rows.push({ label: 'छूट', amount: m.chhoot });
  rows.push({ label: 'बाकी', amount: m.baki, ruleAbove: true, double: true, strong: true });
  return rows;
}

// ---------- dashboard ----------

export function todaySummary(data, today = isoDate()) {
  let sales = 0;
  let cashIn = 0;
  let purchases = 0;
  let cashOut = 0;
  let count = 0;
  for (const v of data.vouchers) {
    if (v.vdate !== today) continue;
    count++;
    if (v.vtype === 'sales') { sales += Number(v.amount); cashIn += Number(v.settled); }
    if (v.vtype === 'receipt') cashIn += Number(v.amount);
    if (v.vtype === 'purchase') { purchases += Number(v.amount); cashOut += Number(v.settled); }
    if (v.vtype === 'payment') cashOut += Number(v.amount);
  }
  const recv = outstanding(data, 'debtor', today);
  return { sales: r2(sales), cashIn: r2(cashIn), purchases: r2(purchases), cashOut: r2(cashOut), count, udhaar: recv.total, udhaarParties: recv.rows.length };
}

// ---------- validation (used before saving, server checks again) ----------

export function validateVoucher(v, data) {
  const errs = [];
  if (!VTYPES.includes(v.vtype)) errs.push('Unknown voucher type');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.vdate || '')) errs.push('Pick a date');
  if (v.vtype !== 'wastage' && !v.ledger_id) errs.push('Select the party / ledger');
  const ledger = v.ledger_id ? indexById(data.ledgers).get(v.ledger_id) : null;
  if (v.ledger_id && !ledger) errs.push('Ledger not found');
  if (['sales', 'purchase', 'wastage'].includes(v.vtype)) {
    const lines = v.lines || [];
    if (!lines.length) errs.push('Add at least one item');
    lines.forEach((l, i) => {
      if (!l.item_id) errs.push(`Row ${i + 1}: select the item`);
      if (!(Number(l.qty) > 0)) errs.push(`Row ${i + 1}: quantity must be more than 0`);
      if (!UNITS.includes(l.unit)) errs.push(`Row ${i + 1}: select the unit`);
      if (v.vtype !== 'wastage' && !(Number(l.rate) >= 0)) errs.push(`Row ${i + 1}: rate is not valid`);
    });
    if (v.vtype !== 'wastage') {
      const total = linesTotal(lines);
      if (Number(v.settled) < 0) errs.push('Paid amount cannot be negative');
      if (Number(v.settled) > total + 0.001) errs.push('Paid now cannot be more than the bill total');
      if (Number(v.settled) > 0 && !MODES.includes(v.mode)) errs.push('Select how the money was paid (Cash / GPay / Bank)');
    }
  } else if (v.vtype === 'receipt' || v.vtype === 'payment') {
    if (!(Number(v.amount) > 0) && !(Number(v.discount) > 0)) errs.push('Enter the amount');
    if (Number(v.amount) > 0 && !MODES.includes(v.mode)) errs.push('Select Cash / GPay / Bank');
    if (Number(v.discount) < 0 || Number(v.amount) < 0) errs.push('Amounts cannot be negative');
    if (v.vtype === 'receipt' && ledger && ledger.grp === 'expense') errs.push('Receipts are from customers or suppliers, not expenses');
  }
  return errs;
}

// ---------- dashboard & quick-entry helpers ----------

/** Sales and money received per day, oldest first, one row for every day in the range. */
export function salesByDay(data, from, to) {
  const map = new Map();
  for (let d = from; d <= to; d = addDays(d, 1)) map.set(d, { date: d, sales: 0, received: 0, count: 0 });
  for (const v of data.vouchers) {
    const row = map.get(v.vdate);
    if (!row) continue;
    if (v.vtype === 'sales') { row.sales += Number(v.amount) || 0; row.received += Number(v.settled) || 0; row.count++; }
    if (v.vtype === 'receipt') row.received += Number(v.amount) || 0;
  }
  return [...map.values()].map((r) => ({ ...r, sales: r2(r.sales), received: r2(r.received) }));
}

/** Fruit-wise sales in a period, biggest first: [{item, amount, qty: {unit: qty}}]. */
export function fruitSales(data, from, to) {
  const items = indexById(data.items);
  const map = new Map();
  for (const v of data.vouchers) {
    if (v.vtype !== 'sales' || v.vdate < from || v.vdate > to) continue;
    for (const l of v.lines || []) {
      const rec = map.get(l.item_id) || { item: items.get(l.item_id), amount: 0, qty: {} };
      rec.amount += r2(Number(l.qty) * Number(l.rate));
      rec.qty[l.unit] = Math.round(((rec.qty[l.unit] || 0) + Number(l.qty)) * 1000) / 1000;
      map.set(l.item_id, rec);
    }
  }
  return [...map.values()].filter((r) => r.item).map((r) => ({ ...r, amount: r2(r.amount) })).sort((a, b) => b.amount - a.amount);
}

/** Parties most recently used in vouchers of the given types (newest first, unique). */
export function recentParties(data, vtypes = ['sales', 'receipt'], limit = 8) {
  const seen = new Set();
  const out = [];
  const byId = indexById(data.ledgers);
  const sorted = sortVouchers(data.vouchers).reverse();
  for (const v of sorted) {
    if (!vtypes.includes(v.vtype) || !v.ledger_id || seen.has(v.ledger_id)) continue;
    const l = byId.get(v.ledger_id);
    if (!l || l.is_active === false) continue;
    seen.add(v.ledger_id);
    out.push(l);
    if (out.length >= limit) break;
  }
  return out;
}

/** Items ordered by how often they were used in the last 60 days of this voucher type, then by name. */
export function frequentItems(data, vtype = 'sales', today = isoDate()) {
  const since = addDays(today, -60);
  const count = new Map();
  for (const v of data.vouchers) {
    if (v.vtype !== vtype || v.vdate < since) continue;
    for (const l of v.lines || []) count.set(l.item_id, (count.get(l.item_id) || 0) + 1);
  }
  return data.items
    .filter((i) => i.is_active !== false)
    .sort((a, b) => (count.get(b.id) || 0) - (count.get(a.id) || 0) || a.name.localeCompare(b.name, 'hi'));
}

/** A party's history grouped by date (newest first), with the balance after each day. */
export function partyTimeline(data, ledgerId) {
  const ledger = indexById(data.ledgers).get(ledgerId);
  if (!ledger) return { days: [], points: [] };
  const s = ledgerSign(ledger);
  let bal = ledgerOpening(ledger);
  const byDate = new Map();
  for (const v of sortVouchers(data.vouchers)) {
    if (v.ledger_id !== ledgerId) continue;
    const e = entryOf(v);
    bal = r2(bal + s * (e.dr - e.cr));
    const day = byDate.get(v.vdate) || { date: v.vdate, vouchers: [], balance: 0 };
    day.vouchers.push(v);
    day.balance = bal;
    byDate.set(v.vdate, day);
  }
  const days = [...byDate.values()];
  const points = days.map((d) => ({ date: d.date, balance: d.balance }));
  return { days: days.reverse(), points, opening: ledgerOpening(ledger) };
}
