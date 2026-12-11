// =====================================================================
//  Nightly backup of the whole N.S. Fruits database to one JSON file.
//  Used by .github/workflows/backup.yml (also works on your PC).
//  Needs: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables.
//  The service role key can read everything — keep it ONLY in GitHub Secrets.
//  Output: backup/ns-fruits-backup-YYYY-MM-DD.json (same format as the app's
//  "Full backup" button, so it can be restored the same way).
// =====================================================================
import fs from 'node:fs';

const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

async function all(table, select = '*') {
  const rows = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const res = await fetch(`${url}/rest/v1/${table}?select=${encodeURIComponent(select)}&order=created_at.asc`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + page - 1}`, 'Range-Unit': 'items' },
    });
    if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`);
    const data = await res.json();
    rows.push(...data);
    if (data.length < page) break;
  }
  return rows;
}

const [ledgers, items, vouchersRaw] = await Promise.all([all('ledgers'), all('stock_items'), all('vouchers', '*,voucher_items(*)')]);
const settingsRes = await fetch(`${url}/rest/v1/settings?id=eq.1&select=data`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
const settings = (await settingsRes.json())[0]?.data || {};
const vouchers = vouchersRaw.map(({ voucher_items, ...v }) => ({ ...v, lines: (voucher_items || []).sort((a, b) => a.sort - b.sort) }));

const stamp = new Date().toISOString().slice(0, 10);
fs.mkdirSync('backup', { recursive: true });
const file = `backup/ns-fruits-backup-${stamp}.json`;
fs.writeFileSync(file, JSON.stringify({ app: 'ns-fruits-hisaab', version: 1, exported_at: new Date().toISOString(), data: { ledgers, items, vouchers, settings } }));
console.log(`Saved ${file}: ${ledgers.length} ledgers, ${items.length} items, ${vouchers.length} vouchers`);
