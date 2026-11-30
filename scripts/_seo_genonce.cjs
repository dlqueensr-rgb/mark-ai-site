'use strict';
// _seo_genonce.cjs - generate a few GBP post drafts now for a franchise and print them (quality proof
// before wiring the worker). Needs seoPosts.cjs at ~/newmark/src/seoPosts.cjs and rank snapshots present.
// Run: cd ~/newmark && doppler run -- node _seo_genonce.cjs <slug>
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SLUG = process.argv[2];
if (!SLUG) { console.error('USAGE: node _seo_genonce.cjs <slug>'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  const fr = (await pool.query('SELECT id, dba_name FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  console.log('generating GBP post drafts for ' + fr.dba_name + ' ...\n');
  const seo = require('/root/newmark/src/seoPosts.cjs');
  const made = await seo.topUp(fr.id, console.log);
  console.log('\ndrafted ' + made + ' post(s). showing latest drafts:\n');
  const rows = (await pool.query(
    "SELECT keyword, service, city, cta, source_rank, body, hashtags FROM seo_posts WHERE franchise_id=$1 AND status='draft' ORDER BY created_at DESC LIMIT 8", [fr.id])).rows;
  rows.forEach((r, i) => {
    console.log('--- #' + (i + 1) + '  target: "' + r.keyword + '"  (' + (r.source_rank ? 'rank #' + r.source_rank : 'not found') + ')  CTA: ' + r.cta + ' ---');
    console.log(r.body);
    if (r.hashtags) console.log((r.hashtags.split(' ').filter(Boolean).map(h => '#' + h).join(' ')));
    console.log('');
  });
  await pool.end();
  console.log('SEO_GENONCE_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
