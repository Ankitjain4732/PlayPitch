// Checks that every balance matches its ledger, and that the SU and the site agree on each org's credits.
import pg from 'pg';
const su = new pg.Client({ connectionString: process.env.SU_DATABASE_URL });
const site = new pg.Client({ connectionString: process.env.SITE_DATABASE_URL });
await su.connect(); await site.connect();
let ok = true;
const bad = (await site.query('select * from core.balance_mismatches()')).rows;
if (bad.length) { ok = false; console.log('Wallets that do not match their ledger:', bad); } else console.log('All site wallets match their ledger.');
const orgs = (await su.query('select id, name, credit_balance from su.installation_orgs')).rows;
for (const o of orgs) {
  const { rows: [s] } = await site.query(`select
      coalesce(sum(amount) filter (where kind = 'su_credit'), 0) - coalesce(sum(amount) filter (where kind = 'su_debit'), 0) as net
      from core.transfers where org_id = $1`, [o.id]);
  const { rows: [t] } = await site.query(`select coalesce(sum(balance), 0) as total from core.wallets where org_id = $1`, [o.id]);
  const match = String(s.net) === String(o.credit_balance) && String(t.total) === String(o.credit_balance);
  if (!match) ok = false;
  console.log(`${o.name}: SU says ${o.credit_balance}, site received ${s.net}, all wallets incl. house hold ${t.total} -> ${match ? 'OK' : 'MISMATCH'}`);
}
const { rows: [neg] } = await site.query(`select count(*)::int as n from core.wallets where owner_type <> 'house' and balance < 0`);
if (neg.n) { ok = false; console.log(`${neg.n} wallets below zero`); } else console.log('No wallet below zero.');
await su.end(); await site.end();
process.exit(ok ? 0 : 1);
