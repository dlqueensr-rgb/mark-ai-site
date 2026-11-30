'use strict';
// _gbp_status.cjs - READ ONLY. Show a franchise's Google Business Profile connection state (is a token
// stored, when last used, last error, account/location). Masks the token. Run: cd ~/newmark && doppler run -- node _gbp_status.cjs <slug>
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SLUG = process.argv[2] || 'folsom';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  const fr = (await pool.query('SELECT id, dba_name FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='google_business_tokens' ORDER BY ordinal_position")).rows.map(r => r.column_name);
  const row = (await pool.query('SELECT * FROM google_business_tokens WHERE franchise_id=$1', [fr.id])).rows[0];
  console.log('office: ' + fr.dba_name);
  console.log('google_business_tokens cols: ' + cols.join(', '));
  if (!row) { console.log('\n=> NO row - this office never connected its Google Business Profile.'); await pool.end(); console.log('\nGBP_STATUS_DONE'); return; }
  Object.entries(row).forEach(([k, v]) => {
    if (k === 'franchise_id') return;
    if (/token|enc|secret/i.test(k)) console.log('  ' + k + ' : ' + (v ? '[present, ' + String(v).length + ' chars]' : '(empty)'));
    else console.log('  ' + k + ' : ' + (v == null ? '(null)' : v));
  });
  await pool.end();
  console.log('\nGBP_STATUS_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
