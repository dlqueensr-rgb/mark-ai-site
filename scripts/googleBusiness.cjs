'use strict';
/* GBP_V1 (Rob via David, Nov 7 2026 - "Can we spiff Google reviews? Can Mark see if one is created?"): an office's own Google Business
   Profile, connected once by the owner on the dashboard (Business Info -> Your Google Reviews; google_business_tokens). Mark reads that
   office's own locations and their reviews, and (SEOPUBLISH_V1) creates localized SEO posts on the office's own profile. The lasting
   sign-in (Google refresh token) is stored sealed with MAILBOX_KEY (the same key the dashboard has). Nothing here knows any office; a
   franchise id is passed in.

   Google's APIs here, and which are gated:
     - Account Management (v1, generally available): lists the accounts the sign-in owns -> accounts/{aid}
     - Business Information (v1, generally available): lists an account's locations -> locations/{lid}
     - Reviews (My Business v4, ACCESS-GATED by Google): reads a location's reviews. Parent must be accounts/{aid}/locations/{lid}.
     - Local posts (My Business v4, ACCESS-GATED by Google): creates a post on a location. Same gating as reviews.
   Until Google grants the app Business Profile API access, the reviews/posts calls return 403; callers treat that as gated (hold, not an
   error), and the owner's dashboard shows a "still switching on" note (set at connect time).

     connected(fid)                 -> { accountName, accountDisplay } or null
     listLocations(fid, log)        -> { ok, locations: [{ name: 'locations/123', title }] } | { ok:false, error }
     listReviews(fid, locName, log) -> { ok, reviews: [ <google review> ] } | { ok:false, error, gated }
     pullAll(fid, log)              -> { ok, locations:n, reviews: [ { locationName, review } ] } | { ok:false, error }
     createLocalPost(fid, locName, { summary, cta, link }, log) -> { ok, name } | { ok:false, gated|error }
   Never throws. */
const crypto = require('crypto');
let _pool = null;
function pool() { if (!_pool) _pool = require('./dbPool.cjs').pool(); return _pool; }

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ACCOUNTS_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts';
const BIZINFO = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const MYBUSINESS_V4 = 'https://mybusiness.googleapis.com/v4';
const _tok = {};   /* fid -> { at, exp } */

function key() {
  const k = String(process.env.MAILBOX_KEY || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error('MAILBOX_KEY is not set on this server');
  return Buffer.from(k, 'hex');
}
function unseal(sealed) {
  const b = Buffer.from(String(sealed), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
/* trimmed - a trailing newline/space from a copy-paste into the env UI would be sent to Google verbatim and rejected as invalid_client */
function cid() { return String(process.env.GOOGLE_BUSINESS_CLIENT_ID || '').trim(); }
function csecret() { return String(process.env.GOOGLE_BUSINESS_CLIENT_SECRET || '').trim(); }
function _ready() { return !!cid() && !!csecret() && /^[0-9a-f]{64}$/i.test(String(process.env.MAILBOX_KEY || '').trim()); }

async function _row(fid) {
  try { return (await pool().query('SELECT franchise_id, account_name, account_display, token_enc FROM google_business_tokens WHERE franchise_id = $1', [fid])).rows[0] || null; }
  catch (_) { return null; }   /* no table yet = not connected */
}
async function _note(fid, why, log) {
  if (typeof log === 'function') log('GBP_V1 ' + fid + ': ' + why);
  try { await pool().query('UPDATE google_business_tokens SET last_error = $2 WHERE franchise_id = $1', [fid, String(why).slice(0, 300)]); } catch (_) {}
}

/* the office's connected Business Profile, or null */
async function connected(fid) {
  if (!fid || !_ready()) return null;
  const r = await _row(fid);
  return r && r.token_enc ? { accountName: r.account_name || null, accountDisplay: r.account_display || null } : null;
}

/* a fresh Google access token from the stored refresh token (cached until ~2 min before it expires) */
async function _access(fid, log) {
  const c = _tok[fid]; if (c && c.exp > Date.now() + 120000) return c.at;
  const r = await _row(fid); if (!r || !r.token_enc) return null;
  let refresh; try { refresh = unseal(r.token_enc); } catch (e) { await _note(fid, 'the stored sign-in could not be opened (' + e.message + ')', log); return null; }
  let j = {};
  try {
    const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: cid(), client_secret: csecret(), refresh_token: refresh }).toString() });
    j = await res.json();
  } catch (e) { j = { error_description: e.message }; }
  if (!j.access_token) { await _note(fid, 'Google would not renew the sign-in (' + String(j.error || j.error_description || 'no answer').slice(0, 80) + ')', log); return null; }
  _tok[fid] = { at: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return _tok[fid].at;
}

async function _get(at, url) {
  try {
    const res = await fetch(url, { headers: { authorization: 'Bearer ' + at } });
    const j = await res.json().catch(function () { return {}; });
    return { ok: res.ok, status: res.status, j: j };
  } catch (e) { return { ok: false, status: 0, j: { error: { message: e.message } } }; }
}
async function _post(at, url, bodyObj) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' }, body: JSON.stringify(bodyObj) });
    const j = await res.json().catch(function () { return {}; });
    return { ok: res.ok, status: res.status, j: j };
  } catch (e) { return { ok: false, status: 0, j: { error: { message: e.message } } }; }
}
/* Google's "not switched on yet" signals: 403 (app not allowlisted) or a 0-quota rejection (429 / RESOURCE_EXHAUSTED / "Quota exceeded ...
   service 'myb'") that stands until the Business Profile API access request is approved. Treated as gated - the poller holds quietly. */
function _gatedStatus(r) {
  if (!r) return false;
  if (r.status === 403 || r.status === 429) return true;
  return /quota exceeded|RESOURCE_EXHAUSTED/i.test(String((r.j && r.j.error && r.j.error.message) || ''));
}

/* the account resource (accounts/{aid}); stored at connect, re-fetched and saved if missing */
async function _accountName(fid, at, log) {
  const r = await _row(fid);
  if (r && r.account_name) return r.account_name;
  const a = await _get(at, ACCOUNTS_URL + '?pageSize=20');
  const name = a.ok && Array.isArray(a.j.accounts) && a.j.accounts[0] ? a.j.accounts[0].name : null;
  if (name) { try { await pool().query('UPDATE google_business_tokens SET account_name = $2 WHERE franchise_id = $1', [fid, name]); } catch (_) {} }
  else if (!a.ok && !_gatedStatus(a)) await _note(fid, 'could not read the Business Profile account (' + String((a.j.error && a.j.error.message) || a.status) + ')', log);
  return name;
}

/* the account's locations: [{ name: 'locations/123', title }] */
async function listLocations(fid, log) {
  const at = await _access(fid, log); if (!at) return { ok: false, error: 'not connected' };
  const account = await _accountName(fid, at, log); if (!account) return { ok: false, error: 'no account' };
  const out = []; let pageToken = '';
  for (let guard = 0; guard < 20; guard++) {
    const url = BIZINFO + '/' + account + '/locations?readMask=name,title&pageSize=100' + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : '');
    const r = await _get(at, url);
    if (_gatedStatus(r)) return { ok: false, gated: true, error: 'business profile access not switched on yet' };
    if (!r.ok) { await _note(fid, 'locations could not be read (' + String((r.j.error && r.j.error.message) || r.status) + ')', log); return { ok: false, error: 'locations ' + r.status }; }
    for (const l of (r.j.locations || [])) out.push({ name: l.name, title: l.title || '' });
    pageToken = r.j.nextPageToken || '';
    if (!pageToken) break;
  }
  try { await pool().query('UPDATE google_business_tokens SET location_count = $2, last_used_at = now() WHERE franchise_id = $1', [fid, out.length]); } catch (_) {}
  return { ok: true, locations: out };
}

/* one location's reviews. locName is 'locations/{lid}'; the v4 reviews parent needs the account too. */
async function listReviews(fid, locName, log) {
  const at = await _access(fid, log); if (!at) return { ok: false, error: 'not connected' };
  const account = await _accountName(fid, at, log); if (!account) return { ok: false, error: 'no account' };
  const lid = String(locName).replace(/^locations\//, '');
  const parent = account + '/locations/' + lid;   /* accounts/{aid}/locations/{lid} */
  const out = []; let pageToken = '';
  for (let guard = 0; guard < 40; guard++) {
    const url = MYBUSINESS_V4 + '/' + parent + '/reviews?pageSize=50&orderBy=updateTime%20desc' + (pageToken ? ('&pageToken=' + encodeURIComponent(pageToken)) : '');
    const r = await _get(at, url);
    if (_gatedStatus(r)) return { ok: false, gated: true, error: 'reviews access not switched on yet' };   /* app not allowlisted / quota 0 yet - not an error to the owner */
    if (!r.ok) { await _note(fid, 'reviews could not be read (' + String((r.j.error && r.j.error.message) || r.status) + ')', log); return { ok: false, error: 'reviews ' + r.status }; }
    for (const rv of (r.j.reviews || [])) out.push(rv);
    pageToken = r.j.nextPageToken || '';
    if (!pageToken) break;
  }
  return { ok: true, reviews: out };
}

/* every connected location's reviews, flattened: [{ locationName, review }] */
async function pullAll(fid, log) {
  const locs = await listLocations(fid, log);
  if (!locs.ok) return { ok: false, gated: !!locs.gated, error: locs.error };
  const flat = []; let gated = false;
  for (const l of locs.locations) {
    const rv = await listReviews(fid, l.name, log);
    if (rv.gated) { gated = true; continue; }
    if (!rv.ok) continue;
    for (const review of rv.reviews) flat.push({ locationName: l.name, locationTitle: l.title, review: review });
  }
  if (!flat.length && gated) return { ok: false, gated: true, error: 'reviews access not switched on yet' };
  try { await pool().query('UPDATE google_business_tokens SET last_used_at = now(), last_error = NULL WHERE franchise_id = $1', [fid]); } catch (_) {}
  return { ok: true, locations: locs.locations.length, reviews: flat };
}

/* create one Google Business Profile post on a location. locName is 'locations/{lid}'. post = { summary, cta:'CALL'|'LEARN_MORE', link }.
   Same v4 API (ACCESS-GATED) as reviews - returns { gated:true } until Business Profile API access is granted. */
async function createLocalPost(fid, locName, post, log) {
  const at = await _access(fid, log); if (!at) return { ok: false, error: 'not connected' };
  const account = await _accountName(fid, at, log); if (!account) return { ok: false, error: 'no account' };
  const lid = String(locName).replace(/^locations\//, '');
  const parent = account + '/locations/' + lid;   /* accounts/{aid}/locations/{lid} */
  const body = { languageCode: 'en-US', summary: String(post && post.summary || '').slice(0, 1500), topicType: 'STANDARD' };
  if (post && post.cta === 'LEARN_MORE' && post.link) body.callToAction = { actionType: 'LEARN_MORE', url: post.link };
  else body.callToAction = { actionType: 'CALL' };
  const r = await _post(at, MYBUSINESS_V4 + '/' + parent + '/localPosts', body);
  if (_gatedStatus(r)) return { ok: false, gated: true, error: 'post access not switched on yet' };
  if (!r.ok) { await _note(fid, 'post could not be created (' + String((r.j.error && r.j.error.message) || r.status) + ')', log); return { ok: false, error: 'post ' + r.status + ' ' + String((r.j.error && r.j.error.message) || '').slice(0, 120) }; }
  return { ok: true, name: r.j.name || null };
}

/* star word -> number; Google gives starRating as FIVE/FOUR/THREE/TWO/ONE */
function starNumber(word) {
  return { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }[String(word || '').toUpperCase()] || null;
}

module.exports = { connected, listLocations, listReviews, pullAll, createLocalPost, starNumber };
