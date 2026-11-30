'use strict';
// _seo_probe.cjs - READ ONLY proof that SerpAPI google_local gives us local-pack rank for a business.
// Runs a few real queries for Folsom and prints each local result's position/title/place_id, then the
// rank of "Mr. Handyman". Confirms the engine, the fields we'll match on, and that rank detection works.
// Run on the droplet:  cd ~/newmark && doppler run -- node _seo_probe.cjs
const KEY = process.env.SERPAPI_KEY || process.env.SERPAPI_API_KEY || process.env.SERP_API_KEY;
if (!KEY) { console.error('no SerpAPI key in env (SERPAPI_KEY)'); process.exit(1); }

const TESTS = [
  { q: 'handyman folsom', location: 'Folsom, California, United States' },
  { q: 'drywall repair folsom', location: 'Folsom, California, United States' },
  { q: 'handyman near me', location: 'Folsom, California, United States' },
];
const TARGET = /mr\.?\s*handyman/i;   // how we'd match "us" by name when there's no place_id

(async () => {
  for (const t of TESTS) {
    const p = new URLSearchParams({ engine: 'google_local', q: t.q, location: t.location, hl: 'en', gl: 'us', api_key: KEY });
    let r, j = {};
    try { r = await fetch('https://serpapi.com/search?' + p.toString()); j = await r.json().catch(() => ({})); }
    catch (e) { console.log('\n=== "' + t.q + '"  FETCH ERROR ' + e.message); continue; }
    console.log('\n=== "' + t.q + '" @ ' + t.location + '   (http ' + r.status + ') ===');
    if (j.error) { console.log('  ERROR: ' + j.error); continue; }
    const arr = Array.isArray(j.local_results) ? j.local_results : ((j.local_results && j.local_results.places) || []);
    console.log('  local_results returned: ' + arr.length);
    arr.slice(0, 20).forEach(x => {
      const hit = TARGET.test(x.title || '') ? '   <<< US' : '';
      console.log('   #' + (x.position != null ? x.position : '?') + '  ' + (x.title || '(no title)') + '  place_id=' + (x.place_id || '-') + hit);
    });
    const mine = arr.find(x => TARGET.test(x.title || ''));
    console.log('  => Mr. Handyman rank: ' + (mine ? ('#' + mine.position + '   place_id=' + mine.place_id) : 'NOT in local pack (would log as "not found")'));
  }
  console.log('\nSEO_PROBE_DONE');
})().catch(e => { console.error('STOPPED: ' + (e && e.message ? e.message : e)); process.exit(1); });
