'use strict';
// _seo_seed.cjs - seed a franchise's SEO keywords (per-brand, from its own services x service-area cities),
// weekly core + monthly long-tail, and enable SEO for it. Idempotent (unique on franchise+keyword+city).
// Run: cd ~/newmark && doppler run -- node _seo_seed.cjs <slug> [--no-enable]
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
if (!process.env.DATABASE_URL) { console.error('no DATABASE_URL'); process.exit(1); }
const SLUG = process.argv[2];
const ENABLE = !process.argv.includes('--no-enable');
if (!SLUG) { console.error('USAGE: node _seo_seed.cjs <slug> [--no-enable]'); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

const ST = { AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',CT:'Connecticut',DE:'Delaware',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming',DC:'District of Columbia' };

// per-brand: the core "what we are" term + a sensible default service list (used only if the dashboard has none)
const BRAND = {
  'mr. handyman': { term: 'handyman', svcs: ['drywall repair','deck repair','fence repair','door repair','cabinet repair','tile repair','flooring installation','interior painting','window repair','siding repair','grab bar installation','caulking','gate repair','ceiling fan installation','tv mounting','wood rot repair','bathroom remodeling','kitchen remodeling'] },
  'mr. electric': { term: 'electrician', svcs: ['panel upgrade','ev charger installation','ceiling fan installation','lighting installation','outlet installation','electrical repair','generator installation','wiring repair'] },
  'mr. rooter': { term: 'plumber', svcs: ['drain cleaning','water heater repair','leak repair','toilet repair','sewer line repair','faucet installation','garbage disposal installation'] },
  'aire serv': { term: 'hvac', svcs: ['ac repair','furnace repair','hvac installation','ac installation','heating repair','duct cleaning'] },
  'precision garage door': { term: 'garage door repair', svcs: ['garage door repair','garage door opener repair','garage door spring repair','garage door installation'] },
  'precision door service': { term: 'garage door repair', svcs: ['garage door repair','garage door opener repair','garage door spring repair','garage door installation'] },
};

(async () => {
  const fr = (await pool.query('SELECT id, dba_name, brand, city, state FROM franchises WHERE slug=$1', [SLUG])).rows[0];
  if (!fr) throw new Error('no franchise ' + SLUG);
  const brandKey = String(fr.brand || '').trim().toLowerCase();
  const b = BRAND[brandKey] || BRAND['mr. handyman'];
  const stAbbr = String(fr.state || '').trim().toUpperCase();
  const stFull = ST[stAbbr] || fr.state || '';
  const primary = String(fr.city || '').trim();
  console.log('office: ' + fr.dba_name + '  brand=' + (fr.brand || '(none)') + '  term=' + b.term + '  primary=' + primary + ', ' + stFull);

  // real services from the dashboard if present, else the per-brand defaults
  let svcs = b.svcs;
  try {
    const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='franchise_services'")).rows.map(r => r.column_name);
    const nameCol = ['service_name','name','title','label','service'].find(c => cols.includes(c));
    if (nameCol) {
      const rows = (await pool.query('SELECT DISTINCT ' + nameCol + ' AS n FROM franchise_services WHERE franchise_id=$1 AND ' + nameCol + " IS NOT NULL AND length(trim(" + nameCol + "))>2 LIMIT 40", [fr.id])).rows;
      const real = rows.map(r => String(r.n).trim().toLowerCase()).filter(Boolean);
      if (real.length >= 4) { svcs = real; console.log('using ' + real.length + ' services from the dashboard'); }
      else console.log('dashboard services thin (' + real.length + ') - using per-brand defaults');
    } else console.log('no franchise_services name column - using per-brand defaults');
  } catch (e) { console.log('franchise_services not read (' + e.message + ') - using per-brand defaults'); }

  // service-area cities (ordered); fall back to primary city only
  let cities = (await pool.query('SELECT city FROM franchise_service_area WHERE franchise_id=$1 AND city IS NOT NULL ORDER BY sort_order', [fr.id])).rows.map(r => String(r.city).trim()).filter(Boolean);
  if (!cities.length && primary) cities = [primary];
  // make sure the primary city is first
  cities = [primary].concat(cities.filter(c => c.toLowerCase() !== primary.toLowerCase())).filter(Boolean);
  const loc = city => city + ', ' + stFull + ', United States';

  const core = [], longtail = [];
  const add = (arr, keyword, city) => arr.push({ keyword: keyword.replace(/\s+/g, ' ').trim().toLowerCase(), city: city });
  // CORE (weekly): brand term in primary + top cities, "near me", top services in primary
  add(core, b.term + ' ' + primary, primary);
  add(core, b.term + ' near me', primary);
  if (stAbbr) add(core, b.term + ' ' + primary + ' ' + stAbbr.toLowerCase(), primary);
  add(core, primary + ' ' + b.term, primary);
  for (const c of cities.slice(0, 6)) add(core, b.term + ' ' + c, c);
  for (const s of svcs.slice(0, 12)) add(core, s + ' ' + primary, primary);
  // LONG-TAIL (monthly): top services across secondary cities, capped
  for (const c of cities.slice(1, 5)) for (const s of svcs.slice(0, 10)) { if (longtail.length < 35) add(longtail, s + ' ' + c, c); }

  const seen = new Set();
  const rows = [];
  for (const [list, cad, src] of [[core, 'weekly', 'seed-core'], [longtail, 'monthly', 'seed-longtail']]) {
    for (const k of list) {
      const key = k.keyword + '|' + k.city.toLowerCase();
      if (seen.has(key) || !k.keyword || !k.city) continue; seen.add(key);
      rows.push([fr.id, k.keyword, k.city, stAbbr, loc(k.city), cad, src]);
    }
  }
  let ins = 0;
  for (const r of rows) {
    const res = await pool.query(
      'INSERT INTO seo_keywords (franchise_id, keyword, city, state, location, cadence, source) VALUES ($1,$2,$3,$4,$5,$6,$7) ' +
      'ON CONFLICT (franchise_id, lower(keyword), lower(coalesce(city,\'\'))) DO NOTHING', r);
    ins += res.rowCount;
  }
  await pool.query(
    'INSERT INTO seo_franchise (franchise_id, enabled, updated_at) VALUES ($1,$2,now()) ' +
    'ON CONFLICT (franchise_id) DO UPDATE SET enabled=$2, updated_at=now()', [fr.id, ENABLE]);

  const tot = (await pool.query('SELECT cadence, count(*)::int n FROM seo_keywords WHERE franchise_id=$1 GROUP BY cadence ORDER BY cadence', [fr.id])).rows;
  console.log('\ninserted ' + ins + ' new keyword(s). totals now:');
  tot.forEach(t => console.log('  ' + t.cadence + ': ' + t.n));
  console.log('enabled=' + ENABLE);
  await pool.end();
  console.log('\nSEO_SEED_DONE');
})().catch(e => { console.error('STOPPED ' + e.message); process.exit(1); });
