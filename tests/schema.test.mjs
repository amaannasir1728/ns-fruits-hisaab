// Tests the real supabase/schema.sql on an in-process PostgreSQL (PGlite).
// Run with:  npm test     (needs `npm install` once for @electric-sql/pglite)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { PGlite = null; }

const U = '11111111-1111-1111-1111-111111111111';
const OUT = '22222222-2222-2222-2222-222222222222';
let db;
const q = async (sql, p) => (await db.query(sql, p)).rows;
async function as(uid, fn) {
  await db.exec(`set test.uid = '${uid}'; set role authenticated;`);
  try { return await fn(); } finally { await db.exec(`reset role; set test.uid = '';`); }
}
const save = (payload, uid = U) => as(uid, () => q('select * from save_voucher($1::jsonb)', [JSON.stringify(payload)])).then((r) => r[0]);
let cust; let sup; let seb; let anar;

before(async () => {
  if (!PGlite) return;
  db = new PGlite();
  // Stub the small part of Supabase the schema relies on.
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create publication supabase_realtime;
    grant usage on schema public, auth to authenticated;
    grant execute on function auth.uid() to authenticated;`);
  const schema = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema);
  await db.exec(schema); // must be safe to re-run
  await db.exec(`insert into auth.users values ('${U}','a@x.com'),('${OUT}','b@x.com');
    insert into public.members values ('${U}','Amaan');`);
  [cust] = await as(U, () => q(`insert into ledgers (name, grp, opening_balance) values ('शादाब','debtor',4500) returning *`));
  [sup] = await as(U, () => q(`insert into ledgers (name, grp) values ('नासिक फार्म','creditor') returning *`));
  [seb] = await as(U, () => q(`insert into stock_items (name, default_unit) values ('सेब','peti') returning *`));
  [anar] = await as(U, () => q(`insert into stock_items (name, default_unit) values ('अनार','kg') returning *`));
});

const t = (name, fn) => test(name, { skip: !PGlite && 'run `npm install` to enable database tests' }, fn);

t('vouchers get automatic numbers per type and financial year', async () => {
  const s1 = await save({ vtype: 'sales', vdate: '2026-12-02', ledger_id: cust.id, settled: 1000, mode: 'cash',
    items: [{ item_id: seb.id, qty: 3, unit: 'peti', rate: 1700 }, { item_id: anar.id, qty: 20, unit: 'kg', rate: 120 }] });
  assert.equal(s1.vno, 1);
  assert.equal(s1.fy, '2026-27');
  assert.equal(Number(s1.amount), 7500); // amount is always recomputed from items
  const s2 = await save({ vtype: 'sales', vdate: '2026-12-05', ledger_id: cust.id, items: [{ item_id: seb.id, qty: 2, unit: 'peti', rate: 1650 }] });
  assert.equal(s2.vno, 2);
  const r1 = await save({ vtype: 'receipt', vdate: '2026-12-06', ledger_id: cust.id, amount: 5000, discount: 100, mode: 'gpay' });
  assert.equal(r1.vno, 1);
  const next = await save({ vtype: 'sales', vdate: '2027-04-02', ledger_id: cust.id, items: [{ item_id: seb.id, qty: 1, unit: 'peti', rate: 1000 }] });
  assert.equal(next.fy, '2027-28');
  assert.equal(next.vno, 1);
  // Editing keeps the number and replaces the lines
  const e = await save({ id: s2.id, vtype: 'sales', vdate: '2026-12-05', ledger_id: cust.id, items: [{ item_id: seb.id, qty: 4, unit: 'peti', rate: 1650 }] });
  assert.equal(e.vno, 2);
  assert.equal(Number(e.amount), 6600);
});

t('balances view and party_statement agree with the app engine', async () => {
  await save({ vtype: 'purchase', vdate: '2026-12-01', ledger_id: sup.id, settled: 10000, mode: 'bank', items: [{ item_id: seb.id, qty: 50, unit: 'peti', rate: 1200 }] });
  const bal = await as(U, () => q('select grp, balance from v_party_balances'));
  const by = Object.fromEntries(bal.map((r) => [r.grp, Number(r.balance)]));
  assert.equal(by.debtor, 4500 + 7500 + 6600 + 1000 - 1000 - 5100); // 13500
  assert.equal(by.creditor, 60000 - 10000);
  const st = await as(U, () => q(`select * from party_statement($1, '2026-12-03', '2026-12-31')`, [cust.id]));
  assert.deepEqual(st.map((r) => Number(r.balance)), [11000, 17600, 12500]);
  assert.equal(st[0].vtype, 'opening');
});

t('outsiders see nothing and cannot write', async () => {
  const seen = await as(OUT, () => q('select count(*)::int c from ledgers'));
  assert.equal(seen[0].c, 0);
  await assert.rejects(save({ vtype: 'receipt', vdate: '2026-12-06', ledger_id: cust.id, amount: 1, mode: 'cash' }, OUT), /members list/);
  await assert.rejects(as(OUT, () => q(`insert into ledgers (name, grp) values ('x','debtor')`)), /row-level security/);
});

t('bad input is rejected and nothing is half-saved', async () => {
  await assert.rejects(save({ vtype: 'sales', vdate: '2026-12-02', ledger_id: cust.id, items: [] }), /at least one item/);
  await assert.rejects(save({ vtype: 'sales', vdate: '2026-12-02', ledger_id: cust.id, settled: 99999, mode: 'cash', items: [{ item_id: seb.id, qty: 1, unit: 'peti', rate: 10 }] }), /settled_le_amount/);
  const before = (await as(U, () => q('select count(*)::int c from vouchers')))[0].c;
  await assert.rejects(save({ vtype: 'sales', vdate: '2026-12-02', ledger_id: cust.id,
    items: [{ item_id: seb.id, qty: 1, unit: 'peti', rate: 10 }, { item_id: seb.id, qty: -1, unit: 'peti', rate: 10 }] }));
  const after = (await as(U, () => q('select count(*)::int c from vouchers')))[0].c;
  assert.equal(after, before);
  await assert.rejects(as(U, () => q(`insert into ledgers (name, grp) values (' शादाब ','debtor')`)), /duplicate key/);
});

t('ledger with vouchers cannot be deleted', async () => {
  await assert.rejects(as(U, () => q('delete from ledgers where id = $1', [cust.id])), /foreign key/);
});

test('a customer added by mistake can be removed with all their entries; a used fruit is protected', { skip: !PGlite }, async () => {
  const [oops] = await as(U, () => q(`insert into ledgers (name, grp) values ('गलती','debtor') returning *`));
  const s1 = await save({ vtype: 'sales', vdate: '2026-12-11', ledger_id: oops.id, settled: 0, mode: 'credit', items: [{ item_id: seb.id, qty: 1, unit: 'peti', rate: 1700 }] });
  await save({ vtype: 'receipt', vdate: '2026-12-11', ledger_id: oops.id, amount: 500, mode: 'cash', items: [] });
  // Same two statements the app runs (deleteLedgerWithEntries), as the logged-in member.
  await as(U, async () => {
    await assert.rejects(q('delete from ledgers where id = $1', [oops.id]), /foreign key/i, 'ledger with entries must not vanish alone');
    await q('delete from vouchers where ledger_id = $1', [oops.id]);
    await q('delete from ledgers where id = $1', [oops.id]);
  });
  assert.equal((await q('select count(*)::int n from vouchers where ledger_id = $1', [oops.id]))[0].n, 0);
  assert.equal((await q('select count(*)::int n from voucher_items where voucher_id = $1', [s1.id]))[0].n, 0, 'fruit lines removed with the sale');
  assert.equal((await q('select count(*)::int n from ledgers where id = $1', [oops.id]))[0].n, 0);
  // A fruit still used in other bills cannot be hard-deleted (the app hides it instead).
  await assert.rejects(as(U, () => q('delete from stock_items where id = $1', [seb.id])), /foreign key/i);
  // Someone outside the business cannot delete anything.
  const before = (await q('select count(*)::int n from vouchers'))[0].n;
  await as(OUT, () => q('delete from vouchers'));
  assert.equal((await q('select count(*)::int n from vouchers'))[0].n, before);
});
