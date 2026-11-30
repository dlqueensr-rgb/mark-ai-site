'use strict';
// _seo_runonce.cjs - run one rank check for a franchise now and print the results (proof before wiring the
// worker). Needs seoRank.cjs installed at ~/newmark/src/seoRank.cjs.
// Run: cd ~/newmark && doppler run -- node _seo_runonce.cjs <slug> [weekly|monthly|all]
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SLUG = process.argv[2]; const WHICH = process.argv[3] || 'weekly';
if (!SLUG) { console.error('USAGE: node _seo_runonce.cjs <slug> [weekly|monthly|all]'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  const fr = (await pool.query('SELECT id, dba_name FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  console.log('running ' + WHICH + ' rank check for ' + fr.dba_name + ' ...\n');
  const seo = require('/root/newmark/src/seoRank.cjs');
  const out = await seo.runFranchise(fr.id, WHICH, console.log);
  console.log('\nresult: ' + JSON.stringify(out));
  const rows = (await pool.query(
    "SELECT keyword, city, rank, found FROM seo_rank_snapshots WHERE franchise_id=$1 AND checked_at > now()-interval '1 hour' ORDER BY (rank IS NULL), rank, keyword", [fr.id])).rows;
  console.log('\n=== this run\'s snapshots (' + rows.length + ') ===');
  rows.forEach(r => console.log('  ' + (r.found ? ('#' + r.rank).padEnd(5) : '  -  ') + '  ' + r.keyword + '  [' + r.city + ']'));
  await pool.end();
  console.log('\nSEO_RUNONCE_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
