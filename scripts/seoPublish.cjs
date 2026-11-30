'use strict';
/* SEOPUBLISH_V1 (David, Nov 30 2026 - approve-then-Mark-auto-posts): posts each enabled office's APPROVED
   GBP post drafts to its own Google Business Profile through the My Business API, reusing the office's own
   OAuth in googleBusiness.cjs. The owner approves a draft on the dashboard (status 'approved'); Mark then
   posts it itself, at most once per day per office, oldest first. The API is ACCESS-GATED by Google (the
   same approval pending for reviews) - until it is granted, posting HOLDS (the draft stays approved and is
   flagged), nothing is lost and nothing is posted. No browser, no stored passwords. Per-franchise.

   start({ log })        -> hourly: each enabled office that has GBP connected and hasn't posted today posts its oldest approved draft
   publishNext(fid, log) -> post this office's oldest approved draft now -> { ok, posted, gated?, reason? }
   Never throws out of start/sweep. */
const GB = () => require('./googleBusiness.cjs');
let _pool = null; function pool() { if (!_pool) _pool = require('./dbPool.cjs').pool(); return _pool; }

async function publishNext(fid, log) {
  const postedToday = (await pool().query("SELECT 1 FROM seo_posts WHERE franchise_id=$1 AND status='posted' AND posted_at::date = (now() AT TIME ZONE 'UTC')::date LIMIT 1", [fid])).rows[0];
  if (postedToday) return { ok: true, posted: 0, reason: 'already posted today' };
  const draft = (await pool().query("SELECT id, body, hashtags, cta, link_url FROM seo_posts WHERE franchise_id=$1 AND status='approved' ORDER BY created_at LIMIT 1", [fid])).rows[0];
  if (!draft) return { ok: true, posted: 0, reason: 'nothing approved' };
  if (!(await GB().connected(fid))) return { ok: true, posted: 0, reason: 'GBP not connected' };
  const locs = await GB().listLocations(fid, log);
  if (locs.gated) { await pool().query("UPDATE seo_posts SET last_error='GBP access not switched on yet' WHERE id=$1", [draft.id]); return { ok: false, gated: true, reason: 'GBP access not switched on yet' }; }
  if (!locs.ok || !locs.locations.length) return { ok: false, reason: 'no GBP location' };
  const locName = locs.locations[0].name;
  const summary = draft.body + (draft.hashtags ? ('\n\n' + draft.hashtags.split(' ').filter(Boolean).map(h => '#' + h).join(' ')) : '');
  const res = await GB().createLocalPost(fid, locName, { summary: summary, cta: draft.cta, link: draft.link_url }, log);
  if (res.gated) { await pool().query("UPDATE seo_posts SET last_error='GBP post access not switched on yet' WHERE id=$1", [draft.id]); return { ok: false, gated: true, reason: 'post access not switched on yet' }; }
  if (!res.ok) { await pool().query('UPDATE seo_posts SET last_error=$2 WHERE id=$1', [draft.id, String(res.error).slice(0, 300)]); return { ok: false, reason: res.error }; }
  await pool().query("UPDATE seo_posts SET status='posted', posted_at=now(), posted_name=$2, last_error=NULL WHERE id=$1", [draft.id, res.name || null]);
  if (typeof log === 'function') log('SEOPUBLISH_V1 ' + fid + ': posted draft ' + draft.id + (res.name ? ' (' + res.name + ')' : ''));
  return { ok: true, posted: 1, name: res.name };
}

async function sweep(log) {
  const offices = (await pool().query('SELECT franchise_id FROM seo_franchise WHERE enabled')).rows;
  for (const o of offices) { try { await publishNext(o.franchise_id, log); } catch (e) { if (typeof log === 'function') log('SEOPUBLISH_V1 sweep ' + o.franchise_id + ': ' + e.message); } }
}

let _timer = null;
function start(opts) {
  const log = opts && opts.log;
  if (_timer) return;
  const tick = () => { sweep(log).catch(e => { if (typeof log === 'function') log('SEOPUBLISH_V1 tick: ' + e.message); }); };
  _timer = setInterval(tick, 60 * 60 * 1000); // hourly; the once-per-day gate paces actual posts to ~1/office/day
  setTimeout(tick, 180 * 1000);
}

module.exports = { start, sweep, publishNext };
