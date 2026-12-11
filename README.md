# N.S. Fruits Hisaab

A Tally-style accounting app for **N.S. Fruits** (Nagpada, Mumbai), built for phones.
It replaces the paper **udhaar register** and **daily sale register**, keeps crate / kg stock,
and makes memo bills in the shop's letterhead to share on WhatsApp.

- **Free to run:** Supabase free plan (database + login) and GitHub Pages (hosting). No Tally licence.
- **3 users, live sync:** Amaan, Dad and Brother log in on their own phones; an entry on one phone shows on the others within seconds.
- **Installable:** opens like an app from the home screen and still shows the last data when there is no internet.

---

## What it does

| Tally feature | In this app |
|---|---|
| Gateway of Tally | **Gateway of Hisaab** home screen with the same menu and hotkey letters |
| Ledger masters (Sundry Debtors / Creditors / Expenses) | Customers, suppliers and expense ledgers with opening balance (पिछला बाकी) |
| Stock Item masters | Fruits with usual unit (crate, peti, kg, dozen, pcs) and opening stock |
| Sales voucher (F8) | Items × qty × rate, **cash / GPay / bank or udhaar**, part payment, last rate filled in automatically |
| Receipt voucher (F6) | Money received (जमा) with optional छूट (discount) |
| Purchase voucher (F9) | Loads from farm / jungle suppliers, paid now or on credit |
| Payment voucher (F5) | Paid to supplier, or expenses like hamali and tempo bhada |
| Stock Journal (F7) | Wastage — spoilt fruit leaves stock |
| Day Book | Every entry of a day or a period; tap to alter or delete |
| Outstanding (Bills Receivable / Payable) | Udhaar list sorted by amount or by days since last jama, with **WhatsApp reminder** |
| Ledger Vouchers | Statement with running Dr / Cr balance |
| Stock Summary | Opening, in, out, waste and closing per fruit and unit, valued at average cost |
| Cash / Bank Book | Separate books for Cash, GPay and Bank |
| Profit & Loss A/c | Trading account + expenses, Tally layout |
| Invoice printing | **Memo bill PNG**: Hindi names, date column, one amount per date with "}", पिछला बाकी, जमा, बाकी |
| Ctrl+A, Esc, F-keys | Work on a PC keyboard too |

Not included (on purpose): GST invoices, payroll, multiple companies.

---

## Setup (one time, about 40 minutes)

| Step | What | Time |
|---|---|---|
| 1 | Create the free Supabase project | 5 min |
| 2 | Create the tables (paste one file) | 2 min |
| 3 | Create the 3 logins and add them as members | 5 min |
| 4 | Put the app online (GitHub Pages) | 10 min |
| 5 | Install on the 3 phones | 5 min |
| 6 | Enter opening balances from the paper register | 10+ min |
| 7 | (Optional) Nightly backup + Claude bills | 5 min |

### 1. Supabase project

1. Go to **supabase.com** → sign up (free) → **New project**.
2. Name: `ns-fruits`. Region: **Mumbai (ap-south-1)**. Set a strong database password and save it.

### 2. Tables

1. In the project: **SQL Editor → New query**.
2. Open `supabase/schema.sql`, copy everything, paste, press **Run**. You should see "Success".

### 3. Logins

1. **Authentication → Sign In / Providers → Email**: turn **off** "Allow new users to sign up" (only you create accounts).
2. **Authentication → Users → Add user → Create new user** — do this 3 times (tick "Auto Confirm User"):
   Amaan, Dad and Brother — any email + password each.
3. **SQL Editor**, run (change the emails):

```sql
insert into public.members (user_id, display_name)
select id, case email
             when 'amaan@example.com' then 'Amaan'
             when 'abba@example.com'  then 'Abba'
             when 'bhai@example.com'  then 'Bhai'
           end
from auth.users
where email in ('amaan@example.com', 'abba@example.com', 'bhai@example.com');
```

Only people in `members` can read or write anything — even someone with the app link and the anon key sees nothing.

### 4. Put the app online

**Option A — GitHub Pages (recommended, auto-deploys every change)**

1. Create a GitHub repository (for example `ns-fruits-hisaab`) and push this folder to it.
   GitHub Pages is free for public repositories; the code is public but **the data is not** (it stays in Supabase behind the logins).
2. Supabase → **Project Settings → API**: copy the **Project URL** and the **Publishable key** (`sb_publishable_…`).
3. GitHub repo → **Settings → Secrets and variables → Actions → Variables**: add `SUPABASE_URL` and `SUPABASE_ANON_KEY`.
4. GitHub repo → **Settings → Pages → Source: GitHub Actions**.
5. Push to `main`. The **CI & Deploy** workflow runs the tests, then publishes. Your link: `https://<username>.github.io/ns-fruits-hisaab/`.

**Option B — no GitHub:** put the URL and Publishable key into `js/config.js`, then drag the folder onto **app.netlify.com/drop** (free).
Or leave `config.js` empty and type the URL and key on the phone the first time.

### 5. Install on the phones

Open the link in **Chrome** → ⋮ menu → **Install app** (or **Add to Home screen**) → log in.
The grapes icon appears on the home screen.

### 6. Move from paper to the app

| From the paper register | Where in the app |
|---|---|
| Each customer's udhaar today | **Import Customers** (paste from a sheet: `name, name_en, phone, opening_balance`) or Create → Customer → *Opening udhaar* |
| What you owe each supplier | Same import with `group = creditor` |
| Fruit in the godown today | Create → Stock Item → *Opening stock* (qty + value) |
| Cash in galla, GPay, bank today | Settings → *Opening money balances* |

Then, from tomorrow, write every sale, jama, purchase and payment in the app instead of the register.

### 7. Optional extras

**Nightly encrypted backup** (`.github/workflows/backup.yml`) — the free Supabase plan has no automatic backups:

- GitHub → Secrets: `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API → service_role) and `BACKUP_PASSWORD` (any long password you will remember).
- Every night at 11 PM a backup is saved under **Actions → Nightly backup → Artifacts** for 90 days, encrypted with your password.
- It also keeps the free project active (Supabase pauses free projects after 1 week without activity).
- To open one: `openssl enc -d -aes-256-cbc -pbkdf2 -in FILE.json.enc -out FILE.json`.

**Bills from Claude:** see [`docs/CLAUDE-BILLS.md`](docs/CLAUDE-BILLS.md).

---

## Daily use

| When | Do this |
|---|---|
| Customer takes goods | **Sales (F8)** → type the name (Hindi or English) → items, qty → rate fills from last time → Udhaar or Cash/GPay/Bank → **Accept** |
| Customer pays | **Receipt (F6)** → amount → Cash / GPay / Bank → (छूट if any) → Accept |
| Customer asks for hisaab | Outstanding → customer → **Bill** → **Share** → WhatsApp |
| Truck arrives | **Purchase (F9)** → supplier → crates × rate |
| Paid hamali / tempo / supplier | **Payment (F5)** |
| Fruit spoilt | **Stock Journal (F7)** wastage |
| Evening | Day Book (today) and Cash Book: check against the galla |
| Every week | Outstanding → sort *Oldest payment first* → WhatsApp reminders |

A wrong entry? Day Book → tap it → change it → Accept (or Delete). Balances update everywhere.

---

## For developers

```
index.html, css/app.css        UI shell and Tally-style theme
js/app.js                      screens, router, keyboard shortcuts
js/calc.js                     accounting engine (pure functions, unit-tested)
js/store.js                    SupabaseStore (real) + LocalStore (demo)
js/bill.js                     memo bill drawn on <canvas>
sw.js, manifest.webmanifest    installable PWA, offline shell
supabase/schema.sql            tables, RLS, triggers, save_voucher() RPC, report views
scripts/backup.mjs             nightly backup export
tests/                         engine tests + schema tests on in-process Postgres (PGlite)
```

```bash
npm install          # only needed for the database tests
npm test             # 19 tests: accounting engine + real schema.sql
npx serve .          # open http://localhost:3000 and choose "Try demo"
```

Design choices:

- **No build step.** Plain ES modules and one CDN import (`@supabase/supabase-js`), so the folder can be hosted anywhere free.
- **All money logic in one place** (`calc.js`) and mirrored in SQL views, with tests that check both give the same balances.
- **Vouchers save in one transaction** (`save_voucher()`): the voucher and its item lines are saved together or not at all, and the amount is recomputed on the server from the items.
- **Numbers are per type and financial year** (April–March), like Tally, assigned on the server so two phones never get the same number.
- **Stock is kept per unit** (crates and kg are not mixed), valued at weighted average purchase cost.
- **Demo mode** keeps everything in the browser for trying the app or training without touching real data.
