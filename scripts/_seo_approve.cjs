'use strict';
// _seo_approve.cjs - approve GBP post drafts (the owner's quality gate; the dashboard will do this later).
// Run: cd ~/newmark && doppler run -- node _seo_approve.cjs <slug> [all | <postId>]
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SLUG = process.argv[2]; const WHICH = process.argv[3] || 'all';
if (!SLUG) { console.error('USAGE: node _seo_approve.cjs <slug> [all | <postId>]'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  const fr = (await pool.query('SELECT id, dba_name FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  let res;
  if (WHICH === 'all') res = await pool.query("UPDATE seo_posts SET status='approved' WHERE franchise_id=$1 AND status='draft'", [fr.id]);
  else res = await pool.query("UPDATE seo_posts SET status='approved' WHERE franchise_id=$1 AND id=$2 AND status='draft'", [fr.id, Number(WHICH)]);
  console.log('approved ' + res.rowCount + ' draft(s) for ' + fr.dba_name);
  const q = (await pool.query("SELECT status, count(*)::int n FROM seo_posts WHERE franchise_id=$1 GROUP BY status ORDER BY status", [fr.id])).rows;
  q.forEach(r => console.log('  ' + r.status + ': ' + r.n));
  await pool.end();
  console.log('SEO_APPROVE_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
