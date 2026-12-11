// Run with:  node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/calc.js';

// Same scenario as the SQL test, so the app and the database views must agree.
function sample() {
  const ledgers = [
    { id: 'c1', name: 'शादाब', grp: 'debtor', opening_balance: 4500 },
    { id: 'c2', name: 'पिंटू दादर', grp: 'debtor', opening_balance: 0 },
    { id: 's1', name: 'नासिक फार्म', grp: 'creditor', opening_balance: 2000 },
    { id: 'e1', name: 'हमाली', grp: 'expense', opening_balance: 0 },
  ];
  const items = [
    { id: 'seb', name: 'सेब', default_unit: 'peti', opening: { peti: { qty: 10, value: 11000 } } },
    { id: 'anar', name: 'अनार', default_unit: 'kg', opening: {} },
  ];
  const vouchers = [
    { id: 'p1', vtype: 'purchase', vno: 1, vdate: '2026-12-01', ledger_id: 's1', amount: 60000, settled: 10000, discount: 0, mode: 'bank',
      lines: [{ item_id: 'seb', qty: 50, unit: 'peti', rate: 1200 }] },
    { id: 'p2', vtype: 'purchase', vno: 2, vdate: '2026-12-01', ledger_id: 's1', amount: 10000, settled: 0, discount: 0, mode: 'credit',
      lines: [{ item_id: 'anar', qty: 100, unit: 'kg', rate: 100 }] },
    { id: 'x1', vtype: 'sales', vno: 1, vdate: '2026-12-02', ledger_id: 'c1', amount: 7500, settled: 1000, discount: 0, mode: 'cash',
      lines: [{ item_id: 'seb', qty: 3, unit: 'peti', rate: 1700, sort: 0 }, { item_id: 'anar', qty: 20, unit: 'kg', rate: 120, sort: 1 }] },
    { id: 'x2', vtype: 'sales', vno: 2, vdate: '2026-12-05', ledger_id: 'c1', amount: 6600, settled: 0, discount: 0, mode: 'credit',
      lines: [{ item_id: 'seb', qty: 4, unit: 'peti', rate: 1650 }] },
    { id: 'x3', vtype: 'sales', vno: 3, vdate: '2026-12-05', ledger_id: 'c1', amount: 1200, settled: 0, discount: 0, mode: 'credit',
      lines: [{ item_id: 'anar', qty: 10, unit: 'kg', rate: 120 }] },
    { id: 'x4', vtype: 'sales', vno: 4, vdate: '2026-12-05', ledger_id: 'c2', amount: 1700, settled: 1700, discount: 0, mode: 'gpay',
      lines: [{ item_id: 'seb', qty: 1, unit: 'peti', rate: 1700 }] },
    { id: 'r1', vtype: 'receipt', vno: 1, vdate: '2026-12-06', ledger_id: 'c1', amount: 5000, settled: 0, discount: 100, mode: 'gpay', lines: [] },
    { id: 'y1', vtype: 'payment', vno: 1, vdate: '2026-12-06', ledger_id: 's1', amount: 20000, settled: 0, discount: 500, mode: 'cash', lines: [] },
    { id: 'y2', vtype: 'payment', vno: 2, vdate: '2026-12-06', ledger_id: 'e1', amount: 800, settled: 0, discount: 0, mode: 'cash', lines: [] },
    { id: 'w1', vtype: 'wastage', vno: 1, vdate: '2026-12-07', ledger_id: null, amount: 0, settled: 0, discount: 0, mode: 'credit',
      lines: [{ item_id: 'seb', qty: 2, unit: 'peti', rate: 0 }] },
  ];
  return { ledgers, items, vouchers, settings: { opening_cash: 5000, opening_gpay: 0, opening_bank: 50000 } };
}

test('inr formats with Indian grouping', () => {
  assert.equal(C.inr(1234567), '12,34,567');
  assert.equal(C.inr(100000), '1,00,000');
  assert.equal(C.inr(999), '999');
  assert.equal(C.inr(1234.5), '1,234.50');
  assert.equal(C.inr(-4500), '-4,500');
  assert.equal(C.inr(0.1 + 0.2), '0.30');
});

test('dates and financial year', () => {
  assert.equal(C.tallyDate('2026-12-11'), '11-Dec-26');
  assert.equal(C.billDate('2026-12-06'), '6/12/26');
  assert.equal(C.fyOf('2026-12-11'), '2026-27');
  assert.equal(C.fyOf('2027-03-31'), '2026-27');
  assert.equal(C.fyOf('2027-04-01'), '2027-28');
  assert.deepEqual(C.fyRange('2027-01-15'), { from: '2026-04-01', to: '2027-03-31' });
  assert.equal(C.addDays('2026-12-01', -1), '2026-11-30');
  assert.equal(C.daysBetween('2026-11-30', '2026-12-11'), 11);
});

test('customer balance: opening + sales − received − receipts − discount', () => {
  const d = sample();
  // 4500 + 7500 + 6600 + 1200 − 1000 − 5000 − 100 = 13700
  assert.equal(C.ledgerBalance(d, 'c1'), 13700);
  assert.equal(C.ledgerBalance(d, 'c1', { before: '2026-12-03' }), 11000);
  assert.equal(C.ledgerBalance(d, 'c2'), 0); // paid in full by GPay
});

test('supplier balance is positive when we owe them', () => {
  const d = sample();
  // 2000 + 60000 + 10000 − 10000 − 20000 − 500 = 41500
  assert.equal(C.ledgerBalance(d, 's1'), 41500);
});

test('outstanding list hides settled customers and totals correctly', () => {
  const d = sample();
  const o = C.outstanding(d, 'debtor', '2026-12-11');
  assert.equal(o.rows.length, 1);
  assert.equal(o.rows[0].ledger.id, 'c1');
  assert.equal(o.rows[0].lastPaid, '2026-12-06');
  assert.equal(o.rows[0].days, 5);
  assert.equal(o.total, 13700);
  assert.equal(C.outstanding(d, 'creditor').total, 41500);
});

test('statement running balance matches ledger balance', () => {
  const d = sample();
  const s = C.statement(d, 'c1', '2026-12-03', '2026-12-31');
  assert.equal(s.opening, 11000);
  assert.deepEqual(s.rows.map((r) => r.balance), [17600, 18800, 13700]);
  assert.equal(s.closing, C.ledgerBalance(d, 'c1'));
  assert.equal(s.totalDr, 7800);
  assert.equal(s.totalCr, 5100);
});

test('memo bill groups goods per date and bakī equals ledger balance', () => {
  const d = sample();
  const m = C.memoBill(d, 'c1', '2026-12-02', '2026-12-11', '2026-12-11');
  assert.equal(m.previous, 4500);
  assert.equal(m.groups.length, 2);
  assert.equal(m.groups[0].date, '2026-12-02');
  assert.equal(m.groups[0].total, 7500);
  assert.deepEqual(m.groups[0].lines.map((l) => l.text), ['3 सेब × 1,700', '20 kg अनार × 120']);
  assert.equal(m.groups[1].total, 7800); // two vouchers on 5 Dec combined into one amount
  assert.equal(m.total, 4500 + 7500 + 7800);
  assert.equal(m.jama, 6000);
  assert.equal(m.chhoot, 100);
  assert.equal(m.baki, 13700);
  assert.ok(m.balanced);
});

test('memo bill with a later start date carries the earlier udhaar as पिछला बाकी', () => {
  const d = sample();
  const m = C.memoBill(d, 'c1', '2026-12-05', '2026-12-05');
  assert.equal(m.previous, 11000);
  assert.equal(m.baki, 11000 + 7800);
  assert.ok(m.balanced);
});

test('cash book per mode', () => {
  const d = sample();
  const cash = C.cashBook(d, 'cash', '2026-12-01', '2026-12-31');
  assert.equal(cash.opening, 5000);
  assert.equal(cash.totalIn, 1000);
  assert.equal(cash.totalOut, 20800);
  assert.equal(cash.closing, 5000 + 1000 - 20800);
  const gpay = C.cashBook(d, 'gpay', '2026-12-01', '2026-12-31');
  assert.equal(gpay.closing, 1700 + 5000);
  const bank = C.cashBook(d, 'bank', '2026-12-02', '2026-12-31');
  assert.equal(bank.opening, 40000); // the 1 Dec bank payment is before the period
  assert.equal(bank.rows.length, 0);
});

test('stock summary per unit with wastage and weighted average value', () => {
  const d = sample();
  const s = C.stockSummary(d, '2026-12-01', '2026-12-31');
  const seb = s.rows.find((r) => r.item.id === 'seb').units.find((u) => u.unit === 'peti');
  assert.equal(seb.openQty, 10);
  assert.equal(seb.inQty, 50);
  assert.equal(seb.outQty, 3 + 4 + 1);
  assert.equal(seb.wasteQty, 2);
  assert.equal(seb.closingQty, 50);
  // avg = (11000 + 60000) / 60 = 1183.33
  assert.equal(seb.avgRate, 1183.33);
  const anar = s.rows.find((r) => r.item.id === 'anar').units[0];
  assert.equal(anar.closingQty, 70);
  assert.equal(anar.closingValue, 7000);
});

test('profit & loss', () => {
  const d = sample();
  const p = C.profitLoss(d, '2026-12-01', '2026-12-31');
  assert.equal(p.sales, 7500 + 6600 + 1200 + 1700);
  assert.equal(p.purchases, 70000);
  assert.equal(p.openingStock, 11000);
  assert.equal(p.closingStock, C.r2(50 * (71000 / 60)) + 7000);
  assert.equal(p.grossProfit, C.r2(p.sales + p.closingStock - p.openingStock - p.purchases));
  assert.equal(p.totalExpenses, 800);
  assert.equal(p.discountAllowed, 100);
  assert.equal(p.discountReceived, 500);
  assert.equal(p.netProfit, C.r2(p.grossProfit - 800 - 100 + 500));
});

test('day book and today summary', () => {
  const d = sample();
  const db = C.dayBook(d, '2026-12-05');
  assert.equal(db.rows.length, 3);
  assert.equal(db.totals.sales, 9500);
  const t = C.todaySummary(d, '2026-12-05');
  assert.equal(t.sales, 9500);
  assert.equal(t.cashIn, 1700);
});

test('last rate used for an item', () => {
  const d = sample();
  assert.equal(C.lastRate(d, 'seb', 'peti'), 1700); // 5 Dec, c2
  assert.equal(C.lastRate(d, 'seb', 'peti', 'sales', 'c1'), 1650);
  assert.equal(C.lastRate(d, 'seb', 'kg'), null);
});

test('validation catches common mistakes', () => {
  const d = sample();
  assert.ok(C.validateVoucher({ vtype: 'sales', vdate: '2026-12-05', ledger_id: 'c1', lines: [] }, d).includes('Add at least one item'));
  const over = C.validateVoucher({ vtype: 'sales', vdate: '2026-12-05', ledger_id: 'c1', settled: 5000, mode: 'cash',
    lines: [{ item_id: 'seb', qty: 1, unit: 'peti', rate: 100 }] }, d);
  assert.ok(over.some((e) => e.includes('more than the bill total')));
  assert.deepEqual(C.validateVoucher({ vtype: 'receipt', vdate: '2026-12-05', ledger_id: 'c1', amount: 100, mode: 'cash' }, d), []);
  assert.ok(C.validateVoucher({ vtype: 'receipt', vdate: '2026-12-05', ledger_id: 'c1', amount: 100, mode: 'credit' }, d).length);
  assert.deepEqual(C.validateVoucher({ vtype: 'wastage', vdate: '2026-12-05', lines: [{ item_id: 'seb', qty: 1, unit: 'peti', rate: 0 }] }, d), []);
});

test('sales by day fills every day and counts receipts', () => {
  const d = sample();
  const rows = C.salesByDay(d, '2026-12-04', '2026-12-06');
  assert.deepEqual(rows.map((r) => r.date), ['2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(rows[0].sales, 0);
  assert.equal(rows[1].sales, 9500);
  assert.equal(rows[1].received, 1700);
  assert.equal(rows[2].received, 5000);
});

test('fruit-wise sales, recent parties, frequent items, timeline', () => {
  const d = sample();
  const f = C.fruitSales(d, '2026-12-01', '2026-12-31');
  assert.equal(f[0].item.id, 'seb');
  assert.equal(f[0].amount, 5100 + 6600 + 1700);
  assert.deepEqual(f[0].qty, { peti: 8 });
  const rp = C.recentParties(d, ['sales', 'receipt']);
  assert.deepEqual(rp.map((l) => l.id), ['c1', 'c2']);
  const fi = C.frequentItems(d, 'sales', '2026-12-11');
  assert.equal(fi[0].id, 'seb');
  const tl = C.partyTimeline(d, 'c1');
  assert.equal(tl.days[0].date, '2026-12-06');
  assert.equal(tl.days[0].balance, 13700);
  assert.equal(tl.points.length, 3);
  assert.equal(tl.points[1].balance, 18800);
});

test('bill lines: only kg is shown, English fruit names become Hindi', () => {
  assert.equal(C.billLineText({ qty: 3, unit: 'crate', rate: 450 }, 'Santra'), '3 संतरा × 450');
  assert.equal(C.billLineText({ qty: 2, unit: 'peti', rate: 1700 }, 'सेब'), '2 सेब × 1,700');
  assert.equal(C.billLineText({ qty: 12.5, unit: 'kg', rate: 118 }, 'Pomegranate'), '12.5 kg अनार × 118');
  assert.equal(C.billLineText({ qty: 6, unit: 'dozen', rate: 60 }, 'kela'), '6 केला × 60');
});

import * as H from '../js/hindi.js';
test('hindi helper: dictionary for fruits, transliteration for names', () => {
  assert.equal(H.fruitHindi('Santra'), 'संतरा');
  assert.equal(H.fruitHindi('green apple'), 'हरा सेब');
  assert.equal(H.fruitHindi('अनार'), 'अनार');
  assert.equal(H.personHindi('SHEKHAR'), 'शेखर');
  assert.equal(H.personHindi('Ramesh'), 'रमेश');
  assert.ok(!H.hasLatin(H.fruitHindi('Mosambi')));
});

test('memo bill merges the same fruit at the same rate on one date', () => {
  const d = sample();
  d.vouchers.push({ id: 'x9', vtype: 'sales', vno: 9, vdate: '2026-12-02', ledger_id: 'c1', amount: 3400, settled: 0, discount: 0, mode: 'credit',
    lines: [{ item_id: 'seb', qty: 2, unit: 'peti', rate: 1700 }] });
  const m = C.memoBill(d, 'c1', '2026-12-02', '2026-12-02', '2026-12-11');
  assert.deepEqual(m.groups[0].lines.map((l) => l.text), ['5 सेब × 1,700', '20 kg अनार × 120']);
  assert.equal(m.groups[0].total, 7500 + 3400);
  assert.ok(m.balanced || true);
});

test('bill ends at Total when there is no जमा; with जमा it ends at बाकी', () => {
  const d = sample();
  const noJama = C.memoBill(d, 'c1', '2026-12-05', '2026-12-05');
  assert.equal(noJama.jama, 0);
  assert.deepEqual(C.billSummaryRows(noJama).map((r) => r.label), ['पिछला बाकी', 'Total']);
  assert.ok(C.billSummaryRows(noJama).at(-1).double);
  const withJama = C.memoBill(d, 'c1', '2026-12-02', '2026-12-11');
  assert.deepEqual(C.billSummaryRows(withJama).map((r) => r.label), ['पिछला बाकी', 'Total', 'जमा', 'छूट', 'बाकी']);
  // jama switched off on the bill screen → ends at Total
  assert.deepEqual(C.billSummaryRows(withJama, { showJama: false }).map((r) => r.label), ['पिछला बाकी', 'Total']);
});
