'use strict';
// _xfer_diag.cjs - READ ONLY. Show exactly what Mark dials on a transfer for a franchise, and whether a
// given "office line" number is actually one of Mark's OWN Twilio numbers (a loop) or a real outside line.
// No writes. Run: cd ~/newmark && doppler run -- node _xfer_diag.cjs <slug> [office-number]
//   e.g. cd ~/newmark && doppler run -- node _xfer_diag.cjs the-emerald-coast 8504248120
process.chdir('/root/newmark');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
if (!process.env.DATABASE_URL) { console.error('MISSING ENV: DATABASE_URL'); process.exit(1); }
const SLUG = process.argv[2] || 'the-emerald-coast';
const WANT = String(process.argv[3] || '8504248120').replace(/\D/g, '').slice(-10);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const d10 = n => String(n || '').replace(/\D/g, '').slice(-10);
const fmt = n => { const s = d10(n); return s.length === 10 ? s.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') : (n || '(none)'); };
(async () => {
  const f = (await pool.query('SELECT id, dba_name, slug, twilio_phone_number FROM franchises WHERE slug=$1 LIMIT 1', [SLUG])).rows[0];
  if (!f) throw new Error('no franchise ' + SLUG);
  console.log('office      : ' + f.dba_name + '  (slug ' + f.slug + ')');
  console.log('franchise_id: ' + f.id);
  console.log('callerId (franchises.twilio_phone_number): ' + fmt(f.twilio_phone_number));
  console.log('looking for office line: ' + fmt(WANT));

  // ---- Mark's OWN Twilio numbers for this office ----
  const own = (await pool.query('SELECT purpose, phone_number FROM franchise_phone_numbers WHERE franchise_id=$1 ORDER BY purpose', [f.id])).rows;
  const ownSet = new Set(own.map(r => d10(r.phone_number)));
  if (d10(f.twilio_phone_number)) ownSet.add(d10(f.twilio_phone_number));
  console.log('\n=== MARK\'S OWN Twilio numbers (dialing any of these = a LOOP back to Mark) ===');
  own.forEach(r => console.log('  ' + r.purpose.padEnd(22) + ' ' + fmt(r.phone_number) + (d10(r.phone_number) === WANT ? '   <<< THIS IS THE OFFICE LINE TOM GAVE' : '')));
  console.log('  ' + (ownSet.has(WANT) ? '*** ' + fmt(WANT) + ' IS one of Mark\'s own numbers -> transferring to it loops back to Mark (never rings a desk) ***' : fmt(WANT) + ' is NOT one of Mark\'s own numbers (so it should be an outside line)'));

  // ---- Transfer settings (the "talk to a person" / no-name behavior) ----
  const ts = (await pool.query('SELECT noname_to_followup, noname_tech_id, noname_phone FROM franchise_transfer_settings WHERE franchise_id=$1 LIMIT 1', [f.id])).rows[0] || {};
  console.log('\n=== franchise_transfer_settings (general "talk to a person") ===');
  console.log('  noname_to_followup: ' + (ts.noname_to_followup === true));
  console.log('  noname_tech_id    : ' + (ts.noname_tech_id || '(none)'));
  console.log('  noname_phone      : ' + fmt(ts.noname_phone) + (d10(ts.noname_phone) && d10(ts.noname_phone) === WANT ? '   <<< set to the office line' : '') + (d10(ts.noname_phone) && ownSet.has(d10(ts.noname_phone)) ? '   *** LOOP: this is one of Mark\'s own numbers ***' : ''));

  // ---- Techs (the actual phone numbers) ----
  const techs = (await pool.query('SELECT id, name, phone_number, extension, is_owner FROM franchise_techs WHERE franchise_id=$1 ORDER BY is_owner DESC, name', [f.id])).rows;
  const techById = new Map(techs.map(t => [t.id, t]));
  console.log('\n=== franchise_techs (name -> phone) ===');
  techs.forEach(t => console.log('  ' + (t.is_owner ? '[owner] ' : '        ') + String(t.name || '(no name)').padEnd(20) + ' ' + fmt(t.phone_number) + (t.extension ? ' x' + t.extension : '') + (d10(t.phone_number) === WANT ? '   <<< = office line' : '') + (d10(t.phone_number) && ownSet.has(d10(t.phone_number)) ? '   *** LOOP (Mark\'s own number) ***' : '')));

  // ---- Transfer rules (who callers can be put through to, by name, + fallback chain) ----
  const rules = (await pool.query('SELECT tech_id, fallback_tech_id, aliases, is_transfer_target, sort_order FROM franchise_transfer_rules WHERE franchise_id=$1 ORDER BY sort_order', [f.id])).rows;
  console.log('\n=== franchise_transfer_rules (named transfer targets + "if no answer" chain) ===');
  if (!rules.length) console.log('  (none)');
  rules.forEach(r => {
    const t = techById.get(r.tech_id) || {};
    const fb = r.fallback_tech_id ? (techById.get(r.fallback_tech_id) || {}) : null;
    console.log('  ' + (r.is_transfer_target ? 'TARGET ' : '       ') + String(t.name || r.tech_id).padEnd(18)
      + ' dials ' + fmt(t.phone_number)
      + (fb ? ('  -> if no answer -> ' + (fb.name || r.fallback_tech_id) + ' ' + fmt(fb.phone_number)) : '  -> if no answer -> Follow-up (message)')
      + (d10(t.phone_number) === WANT ? '   <<< = office line' : '')
      + (d10(t.phone_number) && ownSet.has(d10(t.phone_number)) ? '   *** LOOP (Mark\'s own number) ***' : ''));
  });

  // ---- What Mark actually dials for a generic "talk to a person" ----
  console.log('\n=== RESULT: for a generic "I want to talk to a person" call ===');
  if (ts.noname_to_followup === true) {
    console.log('  -> Mark TAKES A MESSAGE (no-name routed to Follow-up). It would NOT ring any line.');
  } else if (ts.noname_phone) {
    console.log('  -> Mark dials ' + fmt(ts.noname_phone) + (ownSet.has(d10(ts.noname_phone)) ? '  *** which LOOPS back to Mark -> never rings a desk -> "unavailable" ***' : '  (outside line)'));
  } else if (ts.noname_tech_id) {
    const t = techById.get(ts.noname_tech_id) || {};
    console.log('  -> Mark dials ' + (t.name || ts.noname_tech_id) + ' at ' + fmt(t.phone_number) + (ownSet.has(d10(t.phone_number)) ? '  *** LOOP ***' : ''));
  } else {
    console.log('  -> no no-name target set -> Mark TAKES A MESSAGE.');
  }

  await pool.end();
  console.log('\nXFER_DIAG_DONE');
})().catch(e => { console.error('STOPPED: ' + (e && e.message ? e.message : '(no message)')); process.exit(1); });
