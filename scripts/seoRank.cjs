'use strict';
/* SEORANK_V1 (David, Nov 30 2026 - replace the paid SEO vendor's rank tracking): each enabled office's
   local map-pack rank for its own keywords, pulled from SerpAPI google_local (the same key material
   pricing uses). Weekly for the core keyword set, monthly for the long-tail. The office is found in the
   pack by its learned google_local place_id, discovered the first time by its brand name. READ-ONLY
   against Google/SerpAPI; writes one snapshot row per keyword per check. Per-franchise - nothing here is
   Folsom-specific; the brand comes from franchises.brand.

   Tables: seo_franchise (enabled, place_id, last_weekly_at, last_monthly_at)
           seo_keywords   (keyword, city, state, location, cadence 'weekly'|'monthly', active)
           seo_rank_snapshots (keyword_id, keyword, city, rank int|null, found, total_results, checked_at)

   start({ log })                 -> every 6h: enabled offices whose weekly set is >6d old (or monthly >27d) get checked
   runFranchise(fid, which, log)  -> check this office's due keywords now; which = 'weekly' | 'monthly' | 'all'
   Never throws out of start/sweep. */
const SERP = process.env.SERPAPI_KEY || process.env.SERPAPI_API_KEY || process.env.SERP_API_KEY;
let _pool = null; function pool() { if (!_pool) _pool = require('./dbPool.cjs').pool(); return _pool; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* how each brand's own listing is recognized in the local pack (used only until the place_id is learned) */
const BRANDS = {
  'mr. handyman': /mr\.?\s*handyman/i,
  'mr. electric': /mr\.?\s*electric/i,
  'mr. rooter': /mr\.?\s*rooter/i,
  'aire serv': /aire\s*serv/i,
  'precision garage door': /precision\b/i,
  'precision door service': /precision\b/i,
};
function selfRe(fr) {
  const b = String(fr.brand || '').trim().toLowerCase();
  if (BRANDS[b]) return BRANDS[b];
  const dba = String(fr.dba_name || '').replace(/,.*$/, '').trim();
  const words = dba.split(/\s+/).slice(0, 3).map(w => w.replace(/[^a-z0-9]/gi, '')).filter(Boolean);
  if (words.length) return new RegExp(words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i');
  return null;
}

async function _one(q, location) {
  if (!SERP) return { ok: false, error: 'no serpapi key' };
  const url = 'https://serpapi.com/search?' + new URLSearchParams({ engine: 'google_local', q: q, location: location, hl: 'en', gl: 'us', api_key: SERP }).toString();
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch(url);
      const j = await r.json().catch(() => ({}));
      if (j.error) {
        if (attempt === 1 && /try again later|couldn't get valid results|temporarily|rate/i.test(String(j.error))) { await sleep(2500); continue; } // transient - one retry
        return { ok: false, error: String(j.error).slice(0, 140) };
      }
      const arr = Array.isArray(j.local_results) ? j.local_results : ((j.local_results && j.local_results.places) || []);
      return { ok: true, results: arr };
    } catch (e) { if (attempt === 1) { await sleep(2500); continue; } return { ok: false, error: e.message }; }
  }
  return { ok: false, error: 'retry exhausted' };
}

/* find this office in a local_results array: learned place_id first, else brand name. {rank, place_id} | null */
function findSelf(results, placeId, re) {
  if (placeId) { const m = results.find(x => String(x.place_id) === String(placeId)); if (m) return { rank: m.position, place_id: m.place_id }; }
  if (re) { const m = results.find(x => re.test(x.title || '')); if (m) return { rank: m.position, place_id: m.place_id }; }
  return null;
}

async function runFranchise(fid, which, log) {
  const fr = (await pool().query('SELECT id, dba_name, brand, city, state FROM franchises WHERE id=$1', [fid])).rows[0];
  if (!fr) return { ok: false, error: 'no franchise ' + fid };
  const st = (await pool().query('SELECT place_id FROM seo_franchise WHERE franchise_id=$1', [fid])).rows[0] || {};
  let placeId = st.place_id || null;
  const re = selfRe(fr);
  const cad = which === 'all' ? ['weekly', 'monthly'] : [which];
  const kws = (await pool().query(
    'SELECT id, keyword, city, location FROM seo_keywords WHERE franchise_id=$1 AND active AND cadence = ANY($2) ORDER BY id', [fid, cad])).rows;
  let done = 0, found = 0, learned = false;
  for (const k of kws) {
    const res = await _one(k.keyword, k.location);
    if (!res.ok) { if (typeof log === 'function') log('SEORANK_V1 ' + fid + ' "' + k.keyword + '": ' + res.error); await sleep(1200); continue; }
    const me = findSelf(res.results, placeId, re);
    if (me) { found++; if (!placeId && me.place_id) { placeId = String(me.place_id); learned = true; } }
    await pool().query(
      'INSERT INTO seo_rank_snapshots (franchise_id, keyword_id, keyword, city, rank, found, total_results, checked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())',
      [fid, k.id, k.keyword, k.city, me ? me.rank : null, !!me, res.results.length]);
    done++;
    await sleep(1200); // throttle SerpAPI
  }
  const stampCol = which === 'monthly' ? 'last_monthly_at' : 'last_weekly_at';
  await pool().query(
    'INSERT INTO seo_franchise (franchise_id, place_id, ' + stampCol + ', updated_at) VALUES ($1,$2,now(),now()) ' +
    'ON CONFLICT (franchise_id) DO UPDATE SET place_id = COALESCE(EXCLUDED.place_id, seo_franchise.place_id), ' + stampCol + '=now(), updated_at=now()',
    [fid, placeId]);
  if (which === 'all') await pool().query('UPDATE seo_franchise SET last_monthly_at=now() WHERE franchise_id=$1', [fid]);
  if (typeof log === 'function') log('SEORANK_V1 ' + fid + ' ' + which + ': checked ' + done + ', found ' + found + (learned ? ' (learned place_id ' + placeId + ')' : ''));
  return { ok: true, checked: done, found: found, place_id: placeId };
}

async function sweep(log) {
  const due = (await pool().query(
    "SELECT sf.franchise_id, " +
    " (sf.last_weekly_at IS NULL OR sf.last_weekly_at < now()-interval '6 days') AS weekly_due, " +
    " (sf.last_monthly_at IS NULL OR sf.last_monthly_at < now()-interval '27 days') AS monthly_due " +
    " FROM seo_franchise sf WHERE sf.enabled " +
    " AND EXISTS (SELECT 1 FROM seo_keywords k WHERE k.franchise_id=sf.franchise_id AND k.active)")).rows;
  for (const d of due) {
    try {
      if (d.weekly_due) await runFranchise(d.franchise_id, 'weekly', log);
      if (d.monthly_due) await runFranchise(d.franchise_id, 'monthly', log);
    } catch (e) { if (typeof log === 'function') log('SEORANK_V1 sweep ' + d.franchise_id + ': ' + e.message); }
  }
}

let _timer = null;
function start(opts) {
  const log = opts && opts.log;
  if (_timer) return;
  const tick = () => { sweep(log).catch(e => { if (typeof log === 'function') log('SEORANK_V1 tick: ' + e.message); }); };
  _timer = setInterval(tick, 6 * 60 * 60 * 1000); // every 6h; the cadence gate does the real weekly/monthly pacing
  setTimeout(tick, 60 * 1000); // first sweep a minute after boot
}

module.exports = { start, sweep, runFranchise, findSelf, selfRe };
