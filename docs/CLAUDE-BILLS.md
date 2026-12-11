# Making memo bills with Claude

The app already makes memo bills itself (Ledger → **Memo Bill** → Share). This guide is for when you want to
**ask Claude** instead — for example from your phone: *"Shadab ka bill bana do 1 December se"* — and get the PNG
in your N.S. Fruits letterhead.

## 1. Connect Claude to your database (one time, free)

1. Open **claude.ai → Settings → Connectors** and connect **Supabase** (sign in with the same account that owns the N.S. Fruits project).
2. If the connector asks which project to use, pick the N.S. Fruits project. If it offers a read-only option, turn it on: Claude only needs to **read** for bills.

> The connector logs in as you (the owner), so it can see everything. Only connect it on your own Claude account.

## 2. What to ask

| You say | Claude does |
|---|---|
| "Make a memo bill for शादाब from 1 Dec to today" | Reads the goods, पिछला बाकी, जमा and बाकी from the database and draws the bill |
| "Who owes more than ₹10,000 and hasn't paid for 30 days?" | Reads `v_party_balances` |
| "Today's sales total and cash received?" | Reads today's vouchers |
| "Send me the udhaar list as an Excel file" | Reads `v_party_balances` and builds the file |

Tip: add this line once so Claude uses the right rules every time:

```
For N.S. Fruits bills: read data only from my Supabase project (never insert, update or delete).
Customer and fruit names in Hindi, numbers and kg in English, date column with one combined
amount per date and a "}" brace, then पिछला बाकी, Total, जमा, बाकी. Memo date = today.
```

## 3. The queries Claude uses

These views and functions were created by `supabase/schema.sql` especially for this.

**Find the customer**

```sql
select id, name, name_en, phone, balance, last_receipt_date
from v_party_balances
where grp = 'debtor' and (name ilike '%शादाब%' or name_en ilike '%shadab%');
```

**पिछला बाकी (balance before the bill's start date)**

```sql
select balance from party_statement('<customer id>', '2026-12-01', '2026-12-11') where vtype = 'opening';
```

**Goods per date** (one combined amount per date on the bill)

```sql
select vdate, item, qty, unit, rate, amount
from v_voucher_lines
where ledger_id = '<customer id>' and vtype = 'sales' and vdate between '2026-12-01' and '2026-12-11'
order by vdate, voucher_id, sort;
```

**जमा and छूट in the period**

```sql
select sum(cr) as jama_plus_chhoot
from v_ledger_entries
where ledger_id = '<customer id>' and vdate between '2026-12-01' and '2026-12-11';
```

**Check**: बाकी on the bill must equal the last `balance` row of `party_statement(...)` for the same dates.
The app runs the same check (`memoBill().balanced`) before showing a bill.
