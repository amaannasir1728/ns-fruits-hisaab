-- =====================================================================
--  N.S. Fruits Hisaab  —  Supabase / PostgreSQL schema
--  Run this whole file once in: Supabase Dashboard → SQL Editor → New query → Run
--  Safe to re-run: every object is created with IF NOT EXISTS / OR REPLACE.
-- =====================================================================

-- gen_random_uuid() is built into PostgreSQL 13+ (Supabase uses 15+), so no extension is needed.

-- ---------------------------------------------------------------------
-- 1. Members: only users listed here can read or write any data.
--    After creating the 3 logins in Authentication → Users, add them:
--    insert into public.members (user_id, display_name)
--    select id, 'Amaan' from auth.users where email = 'amaan@example.com';
-- ---------------------------------------------------------------------
create table if not exists public.members (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  created_at   timestamptz not null default now()
);

create or replace function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 2. Settings (single row, id = 1)
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  id          int primary key default 1 check (id = 1),
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid()
);
insert into public.settings (id, data) values (1, '{}'::jsonb) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 3. Ledgers (Tally "Ledger" masters)
--    grp: debtor  = Sundry Debtors   (customers, udhaar)
--         creditor = Sundry Creditors (farm / jungle suppliers)
--         expense  = Indirect Expenses (hamali, transport, rent ...)
--    opening_balance: debtor → amount the customer owes us
--                     creditor → amount we owe the supplier
-- ---------------------------------------------------------------------
create table if not exists public.ledgers (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(trim(name)) > 0),
  name_en          text,
  grp              text not null check (grp in ('debtor', 'creditor', 'expense')),
  phone            text,
  address          text,
  opening_balance  numeric(14, 2) not null default 0,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid default auth.uid()
);
create unique index if not exists ledgers_grp_name_uq on public.ledgers (grp, lower(trim(name)));

-- ---------------------------------------------------------------------
-- 4. Stock items (Tally "Stock Item" masters)
--    Stock is kept separately for each unit (crate, peti, kg, dozen, pcs).
-- ---------------------------------------------------------------------
create table if not exists public.stock_items (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) > 0),
  name_en        text,
  default_unit   text not null default 'crate' check (default_unit in ('crate', 'peti', 'kg', 'dozen', 'pcs')),
  kg_per_crate   numeric(10, 2),
  opening        jsonb not null default '{}'::jsonb,   -- {"crate": {"qty": 10, "value": 15000}, "kg": {...}}
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  created_by     uuid default auth.uid(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid default auth.uid()
);
create unique index if not exists stock_items_name_uq on public.stock_items (lower(trim(name)));

-- ---------------------------------------------------------------------
-- 5. Vouchers
--    vtype: sales | receipt | purchase | payment | wastage
--    amount  : sales/purchase → items total ; receipt/payment → cash amount
--    settled : sales → received at the time of sale ; purchase → paid at the time of purchase
--    discount: receipt → छूट given to customer ; payment → discount from supplier
--    mode    : cash | gpay | bank | credit (credit = nothing paid now)
-- ---------------------------------------------------------------------
create table if not exists public.vouchers (
  id          uuid primary key default gen_random_uuid(),
  vtype       text not null check (vtype in ('sales', 'receipt', 'purchase', 'payment', 'wastage')),
  vno         int,
  fy          text,
  vdate       date not null,
  ledger_id   uuid references public.ledgers (id) on delete restrict,
  amount      numeric(14, 2) not null default 0 check (amount >= 0),
  settled     numeric(14, 2) not null default 0 check (settled >= 0),
  discount    numeric(14, 2) not null default 0 check (discount >= 0),
  mode        text not null default 'credit' check (mode in ('cash', 'gpay', 'bank', 'credit')),
  narration   text,
  created_at  timestamptz not null default now(),
  created_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid default auth.uid(),
  constraint vouchers_party_required check (vtype = 'wastage' or ledger_id is not null),
  constraint vouchers_settled_le_amount check (vtype not in ('sales', 'purchase') or settled <= amount)
);
create unique index if not exists vouchers_type_fy_no_uq on public.vouchers (vtype, fy, vno);
create index if not exists vouchers_date_idx on public.vouchers (vdate);
create index if not exists vouchers_ledger_idx on public.vouchers (ledger_id);

create table if not exists public.voucher_items (
  id          uuid primary key default gen_random_uuid(),
  voucher_id  uuid not null references public.vouchers (id) on delete cascade,
  item_id     uuid not null references public.stock_items (id) on delete restrict,
  qty         numeric(12, 3) not null check (qty > 0),
  unit        text not null check (unit in ('crate', 'peti', 'kg', 'dozen', 'pcs')),
  rate        numeric(12, 2) not null default 0 check (rate >= 0),
  amount      numeric(14, 2) generated always as (round(qty * rate, 2)) stored,
  sort        int not null default 0
);
create index if not exists voucher_items_voucher_idx on public.voucher_items (voucher_id);
create index if not exists voucher_items_item_idx on public.voucher_items (item_id);

-- ---------------------------------------------------------------------
-- 6. Financial year (April–March) and automatic voucher numbers
-- ---------------------------------------------------------------------
create or replace function public.fy_of(d date)
returns text
language sql
immutable
as $$
  select case when extract(month from d) >= 4
              then extract(year from d)::int || '-' || lpad(((extract(year from d)::int + 1) % 100)::text, 2, '0')
              else (extract(year from d)::int - 1) || '-' || lpad((extract(year from d)::int % 100)::text, 2, '0')
         end;
$$;

create or replace function public.vouchers_before_write()
returns trigger
language plpgsql
as $$
declare
  new_fy text := public.fy_of(new.vdate);
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'INSERT' or new.fy is distinct from new_fy or new.vtype is distinct from old.vtype then
    new.fy := new_fy;
    perform pg_advisory_xact_lock(hashtext('voucher_no:' || new.vtype || ':' || new_fy));
    select coalesce(max(vno), 0) + 1 into new.vno
      from public.vouchers
     where vtype = new.vtype and fy = new_fy and id <> new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists vouchers_before_write on public.vouchers;
create trigger vouchers_before_write
before insert or update on public.vouchers
for each row execute function public.vouchers_before_write();

create or replace function public.touch_updated()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists ledgers_touch on public.ledgers;
create trigger ledgers_touch before update on public.ledgers for each row execute function public.touch_updated();
drop trigger if exists stock_items_touch on public.stock_items;
create trigger stock_items_touch before update on public.stock_items for each row execute function public.touch_updated();
drop trigger if exists settings_touch on public.settings;
create trigger settings_touch before update on public.settings for each row execute function public.touch_updated();

-- ---------------------------------------------------------------------
-- 7. save_voucher(): saves a voucher and its item lines in ONE transaction.
--    payload = {id?, vtype, vdate, ledger_id, settled, discount, mode, narration, amount?,
--               items: [{item_id, qty, unit, rate}]}
--    For sales/purchase the amount is always recalculated from the items.
-- ---------------------------------------------------------------------
create or replace function public.save_voucher(payload jsonb)
returns public.vouchers
language plpgsql
security invoker
set search_path = public
as $$
declare
  v        public.vouchers;
  v_id     uuid := nullif(payload ->> 'id', '')::uuid;
  v_type   text := payload ->> 'vtype';
  v_total  numeric(14, 2) := 0;
  it       jsonb;
  i        int := 0;
begin
  if not public.is_member() then
    raise exception 'Not allowed: this login is not in the members list';
  end if;

  if v_type in ('sales', 'purchase', 'wastage') then
    if jsonb_array_length(coalesce(payload -> 'items', '[]'::jsonb)) = 0 then
      raise exception 'Add at least one item';
    end if;
    select coalesce(sum(round((x ->> 'qty')::numeric * coalesce((x ->> 'rate')::numeric, 0), 2)), 0)
      into v_total
      from jsonb_array_elements(payload -> 'items') x;
    if v_type = 'wastage' then v_total := 0; end if;
  else
    v_total := coalesce((payload ->> 'amount')::numeric, 0);
  end if;

  if v_id is null then
    insert into public.vouchers (vtype, vdate, ledger_id, amount, settled, discount, mode, narration)
    values (v_type,
            (payload ->> 'vdate')::date,
            nullif(payload ->> 'ledger_id', '')::uuid,
            v_total,
            coalesce((payload ->> 'settled')::numeric, 0),
            coalesce((payload ->> 'discount')::numeric, 0),
            coalesce(payload ->> 'mode', 'credit'),
            payload ->> 'narration')
    returning * into v;
  else
    update public.vouchers
       set vtype     = v_type,
           vdate     = (payload ->> 'vdate')::date,
           ledger_id = nullif(payload ->> 'ledger_id', '')::uuid,
           amount    = v_total,
           settled   = coalesce((payload ->> 'settled')::numeric, 0),
           discount  = coalesce((payload ->> 'discount')::numeric, 0),
           mode      = coalesce(payload ->> 'mode', 'credit'),
           narration = payload ->> 'narration'
     where id = v_id
    returning * into v;
    if v.id is null then
      raise exception 'Voucher not found (it may have been deleted on another phone)';
    end if;
    delete from public.voucher_items where voucher_id = v.id;
  end if;

  for it in select * from jsonb_array_elements(coalesce(payload -> 'items', '[]'::jsonb)) loop
    insert into public.voucher_items (voucher_id, item_id, qty, unit, rate, sort)
    values (v.id,
            (it ->> 'item_id')::uuid,
            (it ->> 'qty')::numeric,
            it ->> 'unit',
            coalesce((it ->> 'rate')::numeric, 0),
            i);
    i := i + 1;
  end loop;

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Row Level Security: only members can see or change anything.
-- ---------------------------------------------------------------------
alter table public.members       enable row level security;
alter table public.settings      enable row level security;
alter table public.ledgers       enable row level security;
alter table public.stock_items   enable row level security;
alter table public.vouchers      enable row level security;
alter table public.voucher_items enable row level security;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated using (public.is_member());

do $$
declare t text;
begin
  foreach t in array array['settings', 'ledgers', 'stock_items', 'vouchers', 'voucher_items'] loop
    execute format('drop policy if exists %I_all on public.%I', t, t);
    execute format(
      'create policy %I_all on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())',
      t, t);
  end loop;
end $$;

-- Table access for logged-in users (rows are still filtered by the policies above).
-- Needed on projects created with "Grant API access to new tables automatically" turned off.
grant usage on schema public to authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.settings, public.ledgers, public.stock_items,
  public.vouchers, public.voucher_items to authenticated;
revoke all on public.members, public.settings, public.ledgers, public.stock_items,
  public.vouchers, public.voucher_items from anon;
grant execute on function public.is_member() to authenticated;

revoke all on function public.save_voucher(jsonb) from public, anon;
grant execute on function public.save_voucher(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Live sync between the 3 phones (Supabase Realtime)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['ledgers', 'stock_items', 'vouchers', 'voucher_items', 'settings'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 10. Read-only views for reports and for Claude (bill generation).
--     security_invoker = true → the views respect the RLS rules above.
-- ---------------------------------------------------------------------

-- Every effect a voucher has on a party ledger, as Dr / Cr.
create or replace view public.v_ledger_entries
with (security_invoker = true) as
select v.id          as voucher_id,
       v.vdate,
       v.vtype,
       v.vno,
       v.ledger_id,
       l.name        as party,
       l.grp,
       v.mode,
       v.narration,
       case v.vtype when 'sales'    then v.amount
                    when 'purchase' then v.settled
                    when 'payment'  then v.amount + v.discount
                    else 0 end                                  as dr,
       case v.vtype when 'sales'    then v.settled
                    when 'purchase' then v.amount
                    when 'receipt'  then v.amount + v.discount
                    else 0 end                                  as cr
  from public.vouchers v
  join public.ledgers l on l.id = v.ledger_id;

-- Current balance of every ledger. For customers: positive = they owe us (udhaar / बाकी).
create or replace view public.v_party_balances
with (security_invoker = true) as
select l.id,
       l.name,
       l.name_en,
       l.grp,
       l.phone,
       l.opening_balance,
       coalesce(sum(e.dr), 0) as total_dr,
       coalesce(sum(e.cr), 0) as total_cr,
       case l.grp
         when 'debtor'   then l.opening_balance + coalesce(sum(e.dr), 0) - coalesce(sum(e.cr), 0)
         when 'creditor' then l.opening_balance + coalesce(sum(e.cr), 0) - coalesce(sum(e.dr), 0)
         else coalesce(sum(e.dr), 0) - coalesce(sum(e.cr), 0)
       end                     as balance,
       max(e.vdate) filter (where e.vtype = 'sales')   as last_sale_date,
       max(e.vdate) filter (where e.vtype = 'receipt') as last_receipt_date
  from public.ledgers l
  left join public.v_ledger_entries e on e.ledger_id = l.id
 where l.is_active
 group by l.id;

-- Item lines of every sales / purchase / wastage voucher with names (for memo bills).
create or replace view public.v_voucher_lines
with (security_invoker = true) as
select v.id      as voucher_id,
       v.vtype,
       v.vno,
       v.vdate,
       v.ledger_id,
       l.name    as party,
       s.name    as item,
       s.name_en as item_en,
       vi.qty,
       vi.unit,
       vi.rate,
       vi.amount,
       vi.sort
  from public.voucher_items vi
  join public.vouchers v     on v.id = vi.voucher_id
  join public.stock_items s  on s.id = vi.item_id
  left join public.ledgers l on l.id = v.ledger_id;

-- Customer statement with running balance (used by Claude for bills).
create or replace function public.party_statement(p_ledger uuid, p_from date, p_to date)
returns table (vdate date, vtype text, vno int, narration text, dr numeric, cr numeric, balance numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with l as (select * from public.ledgers where id = p_ledger),
  sign as (select case when grp = 'creditor' then -1 else 1 end as s, opening_balance from l),
  opening as (
    select (select opening_balance from sign)
         + coalesce(sum((e.dr - e.cr) * (select s from sign)), 0) as bal
      from public.v_ledger_entries e
     where e.ledger_id = p_ledger and e.vdate < p_from
  ),
  rows as (
    select e.vdate, e.vtype, e.vno, e.narration, e.dr, e.cr,
           row_number() over (order by e.vdate, e.vtype, e.vno) as rn
      from public.v_ledger_entries e
     where e.ledger_id = p_ledger and e.vdate between p_from and p_to
  ),
  all_rows as (
    select 0::bigint as rn, null::date as vdate, 'opening'::text as vtype, null::int as vno,
           'Opening balance (पिछला बाकी)'::text as narration, null::numeric as dr, null::numeric as cr,
           (select bal from opening) as balance
    union all
    select r.rn, r.vdate, r.vtype, r.vno, r.narration, r.dr, r.cr,
           (select bal from opening) + sum((r.dr - r.cr) * (select s from sign)) over (order by r.rn)
      from rows r
  )
  select a.vdate, a.vtype, a.vno, a.narration, a.dr, a.cr, a.balance
    from all_rows a
   order by a.rn;
$$;

grant select on public.v_ledger_entries, public.v_party_balances, public.v_voucher_lines to authenticated;
grant execute on function public.party_statement(uuid, date, date) to authenticated;

-- Done. Next: create the 3 logins and add them to public.members (see README).
