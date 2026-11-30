'use strict';
// _seo_postonce.cjs - try to publish one approved draft for a franchise now (proof of the publish path).
// Until Google Business Profile API access is granted it will report GATED (held), which is expected.
// Needs seoPublish.cjs + the updated googleBusiness.cjs installed in src.
// Run: cd ~/newmark && doppler run -- node _seo_postonce.cjs <slug>
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SLUG = process.argv[2];
if (!SLUG) { console.error('USAGE: node _seo_postonce.cjs <slug>'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  const fr = (await pool.query('SELECT id, dba_name FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  console.log('publishing oldest approved draft for ' + fr.dba_name + ' ...\n');
  const res = await require('/root/newmark/src/seoPublish.cjs').publishNext(fr.id, console.log);
  console.log('\nresult: ' + JSON.stringify(res));
  if (res.gated) console.log('\n=> HELD (expected): the GBP API access is not switched on yet. The draft stays approved and will post itself the moment access is granted.');
  else if (res.posted) console.log('\n=> POSTED to the live Google Business Profile.');
  await pool.end();
  console.log('\nSEO_POSTONCE_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
