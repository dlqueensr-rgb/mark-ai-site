'use strict';
// _mk_seo_tables.cjs - create the Mark SEO rank-tracking tables (RLS enabled, no policies - Batch-A pattern;
// app connects as mark_app with BYPASSRLS). Idempotent. Run: cd ~/newmark && doppler run -- node _mk_seo_tables.cjs
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
if (!process.env.DATABASE_URL) { console.error('no DATABASE_URL'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
(async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS seo_franchise (
    franchise_id uuid PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    place_id text,
    last_weekly_at timestamptz,
    last_monthly_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS seo_keywords (
    id bigserial PRIMARY KEY,
    franchise_id uuid NOT NULL,
    keyword text NOT NULL,
    city text,
    state text,
    location text NOT NULL,
    cadence text NOT NULL DEFAULT 'weekly',
    source text,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS seo_keywords_uniq ON seo_keywords (franchise_id, lower(keyword), lower(coalesce(city,'')))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS seo_rank_snapshots (
    id bigserial PRIMARY KEY,
    franchise_id uuid NOT NULL,
    keyword_id bigint,
    keyword text NOT NULL,
    city text,
    rank int,
    found boolean NOT NULL DEFAULT false,
    total_results int,
    checked_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS seo_snap_idx ON seo_rank_snapshots (franchise_id, keyword_id, checked_at DESC)`);
  for (const t of ['seo_franchise', 'seo_keywords', 'seo_rank_snapshots']) {
    await pool.query('ALTER TABLE ' + t + ' ENABLE ROW LEVEL SECURITY'); // no policies on purpose
  }
  const cols = async t => (await pool.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_name=$1", [t])).rows[0].n;
  for (const t of ['seo_franchise', 'seo_keywords', 'seo_rank_snapshots']) console.log(t + ': cols=' + await cols(t));
  const rls = (await pool.query("SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('seo_franchise','seo_keywords','seo_rank_snapshots') ORDER BY relname")).rows;
  rls.forEach(r => console.log('  rls ' + r.relname + '=' + r.relrowsecurity));
  await pool.end();
  console.log('SEO_TABLES_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
