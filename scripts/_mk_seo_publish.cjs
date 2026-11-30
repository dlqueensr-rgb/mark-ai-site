'use strict';
// _mk_seo_publish.cjs - add the columns SEOPUBLISH_V1 writes to seo_posts (posted_name, last_error).
// Idempotent. Run: cd ~/newmark && doppler run -- node _mk_seo_publish.cjs
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
if (!process.env.DATABASE_URL) { console.error('no DATABASE_URL'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  await pool.query('ALTER TABLE seo_posts ADD COLUMN IF NOT EXISTS posted_name text');
  await pool.query('ALTER TABLE seo_posts ADD COLUMN IF NOT EXISTS last_error text');
  const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='seo_posts' AND column_name IN ('posted_name','last_error') ORDER BY column_name")).rows.map(r => r.column_name);
  console.log('seo_posts now has: ' + cols.join(', '));
  await pool.end();
  console.log('SEO_PUBLISH_COLS_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
