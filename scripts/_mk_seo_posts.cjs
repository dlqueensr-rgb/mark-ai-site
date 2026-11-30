'use strict';
// _mk_seo_posts.cjs - create the seo_posts table (GBP post drafts). RLS enabled, no policies (Batch-A).
// Idempotent. Run: cd ~/newmark && doppler run -- node _mk_seo_posts.cjs
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
if (!process.env.DATABASE_URL) { console.error('no DATABASE_URL'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS seo_posts (
    id bigserial PRIMARY KEY,
    franchise_id uuid NOT NULL,
    keyword text,
    service text,
    city text,
    cta text,
    body text NOT NULL,
    hashtags text,
    link_url text,
    status text NOT NULL DEFAULT 'draft',
    source_rank int,
    created_at timestamptz NOT NULL DEFAULT now(),
    posted_at timestamptz
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS seo_posts_idx ON seo_posts (franchise_id, status, created_at DESC)`);
  await pool.query('ALTER TABLE seo_posts ENABLE ROW LEVEL SECURITY'); // no policies on purpose
  const n = (await pool.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name='seo_posts'")).rows[0].n;
  const rls = (await pool.query("SELECT relrowsecurity FROM pg_class WHERE relname='seo_posts'")).rows[0];
  console.log('seo_posts: cols=' + n + '  rls=' + (rls && rls.relrowsecurity));
  await pool.end();
  console.log('SEO_POSTS_TABLE_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
