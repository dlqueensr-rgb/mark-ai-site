'use strict';
/* SEOPOSTS_V1 (David, Nov 30 2026 - beat the paid SEO vendor's manual GBP posting): turns each enabled
   office's weak rank snapshots into localized, brand-voice Google Business Profile post DRAFTS (generate-
   and-hold - the owner approves, publishing comes later). Targets the keywords where the office ranks
   poorly or not at all, so the content pushes exactly what needs to climb. Benefit-first, no prices, no
   dates (same guardrails as owner campaigns). Per-franchise; brand comes from franchises.brand.

   Table: seo_posts (franchise_id, keyword, service, city, cta, body, hashtags, link_url, status 'draft'|
                      'approved'|'posted'|'skipped', source_rank, created_at, posted_at)

   start({ log })              -> every 3h: each enabled office is topped up to a small queue of draft posts
   topUp(fid, log)            -> ensure this office has >= QUEUE unposted drafts, generating for weak keywords
   generateOne(fr, target,log) -> one post via the content model -> { body, hashtags, cta } | null
   Never throws out of start/sweep. */
let _pool = null; function pool() { if (!_pool) _pool = require('./dbPool.cjs').pool(); return _pool; }
const MODEL = process.env.SEOPOST_MODEL || process.env.BRAIN_MODEL || 'claude-haiku-4-5'; // same content path emailLeads.cjs uses
const QUEUE = 5;       // keep ~5 unposted drafts per office
const PER_RUN = 3;     // generate at most 3 per office per sweep
const REPOST_DAYS = 21; // don't re-target the same keyword within 21 days

/* weak keywords to feature: not-found first, then worst rank; skip ones targeted in the last REPOST_DAYS */
async function pickTargets(fid, limit) {
  const rows = (await pool().query(
    `WITH latest AS (
       SELECT DISTINCT ON (keyword_id) keyword_id, keyword, city, rank, found, checked_at
         FROM seo_rank_snapshots WHERE franchise_id = $1 AND keyword_id IS NOT NULL
         ORDER BY keyword_id, checked_at DESC)
     SELECT l.keyword, l.city, l.rank, l.found
       FROM latest l
       WHERE (l.found = false OR l.rank > 3)
         AND NOT EXISTS (
           SELECT 1 FROM seo_posts p
            WHERE p.franchise_id = $1 AND lower(p.keyword) = lower(l.keyword)
              AND p.created_at > now() - ($2 || ' days')::interval)
       ORDER BY l.found ASC, l.rank DESC NULLS FIRST
       LIMIT $3`, [fid, String(REPOST_DAYS), limit])).rows;
  return rows;
}

/* strip the city/brand term off a keyword to get the service phrase, e.g. "window repair folsom" -> "window repair" */
function serviceOf(keyword, city, brandTerm) {
  let s = String(keyword || '').toLowerCase();
  if (city) s = s.replace(new RegExp('\\b' + city.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), ' ');
  s = s.replace(/\bca\b|\bnear me\b|\bservices?\b/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s || brandTerm || keyword;
}

async function generateOne(fr, target, log) {
  if (!process.env.ANTHROPIC_API_KEY) { if (typeof log === 'function') log('SEOPOSTS_V1: no ANTHROPIC_API_KEY in env'); return null; }
  const service = serviceOf(target.keyword, target.city, fr.brand);
  const rankDesc = target.found ? ('are ranked #' + target.rank + ' for it') : ('do not yet appear for it');
  const sys = 'You write Google Business Profile posts for ' + fr.dba_name + ', a ' + (fr.brand || 'home services') + ' business serving ' + (fr.city || 'the local area') + (fr.state ? ', ' + fr.state : '') + '. '
    + 'Voice: warm, local, professional, and benefit-first. Never mention prices, discounts, or specific dates. Each post features ONE service in 2-4 short sentences, reads naturally (not keyword-stuffed), names the city or nearby areas once, and ends with a soft call to action to reach ' + fr.dba_name + '. Return ONLY JSON.';
  const usr = 'Feature this service: "' + service + '". It targets the local search "' + target.keyword + '" in ' + (target.city || fr.city) + ', where we ' + rankDesc + '. '
    + 'Write one Google Business Profile post. Return JSON exactly: {"body": "2-4 sentences, include the city, end with a soft CTA, NO hashtags in the body", "hashtags": ["3-4 short tags without the # symbol"], "cta": "CALL" or "LEARN_MORE"}';
  let j = {};
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 400, system: sys, messages: [{ role: 'user', content: usr }] }),
    });
    j = await res.json();
  } catch (e) { if (typeof log === 'function') log('SEOPOSTS_V1 gen: ' + e.message); return null; }
  const text = (j && Array.isArray(j.content) && j.content[0] && j.content[0].text) || '';
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (_) {
    const m = text.match(/\{[\s\S]*\}/); if (m) { try { parsed = JSON.parse(m[0]); } catch (_) {} }
  }
  if (!parsed || !parsed.body) { if (typeof log === 'function') log('SEOPOSTS_V1 gen: no parse for "' + target.keyword + '"'); return null; }
  const cta = /learn/i.test(String(parsed.cta)) ? 'LEARN_MORE' : 'CALL';
  const tags = Array.isArray(parsed.hashtags) ? parsed.hashtags.map(t => String(t).replace(/[^a-z0-9]/gi, '')).filter(Boolean).slice(0, 5) : [];
  return { service: service, body: String(parsed.body).trim(), hashtags: tags, cta: cta };
}

async function topUp(fid, log) {
  const fr = (await pool().query('SELECT id, dba_name, brand, city, state, website FROM franchises WHERE id=$1', [fid])).rows[0];
  if (!fr) return 0;
  const have = (await pool().query("SELECT count(*)::int n FROM seo_posts WHERE franchise_id=$1 AND status IN ('draft','approved')", [fid])).rows[0].n;
  const need = Math.min(PER_RUN, QUEUE - have);
  if (need <= 0) return 0;
  const targets = await pickTargets(fid, need);
  let made = 0;
  for (const t of targets) {
    const post = await generateOne(fr, t, log);
    if (!post) continue;
    await pool().query(
      'INSERT INTO seo_posts (franchise_id, keyword, service, city, cta, body, hashtags, link_url, status, source_rank) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [fid, t.keyword, post.service, t.city, post.cta, post.body, post.hashtags.join(' '), fr.website || null, 'draft', t.found ? t.rank : null]);
    made++;
  }
  if (made && typeof log === 'function') log('SEOPOSTS_V1 ' + fid + ': drafted ' + made + ' post(s)');
  return made;
}

async function sweep(log) {
  const offices = (await pool().query("SELECT franchise_id FROM seo_franchise WHERE enabled AND EXISTS (SELECT 1 FROM seo_keywords k WHERE k.franchise_id=seo_franchise.franchise_id AND k.active)")).rows;
  for (const o of offices) { try { await topUp(o.franchise_id, log); } catch (e) { if (typeof log === 'function') log('SEOPOSTS_V1 sweep ' + o.franchise_id + ': ' + e.message); } }
}

let _timer = null;
function start(opts) {
  const log = opts && opts.log;
  if (_timer) return;
  const tick = () => { sweep(log).catch(e => { if (typeof log === 'function') log('SEOPOSTS_V1 tick: ' + e.message); }); };
  _timer = setInterval(tick, 3 * 60 * 60 * 1000); // every 3h; QUEUE cap keeps volume sane
  setTimeout(tick, 120 * 1000); // first run 2 min after boot
}

module.exports = { start, sweep, topUp, pickTargets, generateOne, serviceOf };
