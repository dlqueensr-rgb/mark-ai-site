'use strict';
// _gen_sms_pages.cjs - generate an office's SMS privacy + terms pages from an approved template office,
// so the per-office legal URLs the A2P campaign points at actually resolve (carriers verify them).
// Clones <template>'s two pages, swaps the DBA (prose + &amp; variants) and the Business-Information
// values (name/service area/address/phone) and the date, writes sms-{privacy,terms}-<slug>.html next to
// the other office pages. Review the output, then commit + push (Vercel deploys getmarkaioffice.com).
//
//   cd ~/newmark && doppler run -- node /path/to/mark-ai-site/scripts/_gen_sms_pages.cjs <slug> [--template <slug>]
// Default template: southwest-minneapolis-southwest-suburbs (VERIFIED campaign).
const fs = require('fs');
const path = require('path');
try { require('/root/newmark/node_modules/dotenv').config({ path: '/root/newmark/.env' }); } catch (e) {}
const { Pool } = require('/root/newmark/node_modules/pg');
const SITE = path.join(__dirname, '..');
const KEY = process.env.MARK_CRED_ENC_KEY || '';

const args = process.argv.slice(2);
const SLUG = args[0];
const ti = args.indexOf('--template');
const TEMPLATE = ti > -1 ? args[ti + 1] : 'southwest-minneapolis-southwest-suburbs';
if (!SLUG || SLUG.startsWith('--')) { console.error('USAGE: node _gen_sms_pages.cjs <slug> [--template <slug>]'); process.exit(1); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, ssl: { rejectUnauthorized: false } });
const enc = function (s) { return String(s || '').replace(/&/g, '&amp;'); };
const fmtPhone = function (v) { const d = String(v || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : String(v || ''); };
async function office(slug) {
  const f = (await pool.query("SELECT slug, dba_name, address_line1, address_line2, city, state, zip, phone FROM franchises WHERE slug=$1", [slug])).rows[0];
  if (!f) throw new Error('no franchise with slug ' + slug);
  const num = (await pool.query("SELECT phone_number FROM franchise_phone_numbers WHERE franchise_id=(SELECT id FROM franchises WHERE slug=$1) AND purpose IN ('customer_inbound','customer_sms') AND is_active IS NOT FALSE ORDER BY purpose DESC LIMIT 1", [slug]).catch(function () { return { rows: [] }; })).rows[0];
  const addr = [f.address_line1, f.address_line2].filter(Boolean).join(', ') + (f.city ? ', ' + f.city : '') + (f.state ? ', ' + f.state : '') + (f.zip ? ' ' + f.zip : '');
  return { slug: f.slug, dba: f.dba_name || '', addr: addr.replace(/^,\s*/, ''), phone: fmtPhone((num && num.phone_number) || f.phone), area: (f.city ? f.city + ', ' + (f.state || '') : '') };
}

function transform(html, tpl, off) {
  let s = html;
  // DBA throughout (prose, title, description) - raw, &, and &amp; variants (the page may use & where the DB has "and")
  if (tpl.dba) {
    const variants = [tpl.dba, tpl.dba.replace(/ and /gi, ' & '), tpl.dba.replace(/ & /g, ' and ')];
    for (const v of variants) { s = s.split(enc(v)).join(enc(off.dba)); s = s.split(v).join(off.dba); }
  }
  // Business Information values, by label (template-agnostic)
  s = s.replace(/(<strong>Business Name:<\/strong>\s*)([^<]*)/i, '$1' + enc(off.dba));
  s = s.replace(/(<strong>Service Area:<\/strong>\s*)([^<]*)/i, '$1' + enc(off.area) + ' and the surrounding area');
  s = s.replace(/(<strong>Address:<\/strong>\s*)([^<]*)/i, '$1' + enc(off.addr));
  s = s.replace(/(<strong>Business Phone:<\/strong>\s*)([^<]*)/i, '$1' + off.phone);
  // Last updated date
  const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  s = s.replace(/(Last updated:\s*)([^<]*)/i, '$1' + today);
  return s;
}

(async function () {
  const tpl = await office(TEMPLATE);
  const off = await office(SLUG);
  const kinds = ['privacy', 'terms'];
  const written = [];
  for (const kind of kinds) {
    const src = path.join(SITE, 'sms-' + kind + '-' + TEMPLATE + '.html');
    if (!fs.existsSync(src)) { console.error('template missing: ' + src); process.exit(1); }
    const out = path.join(SITE, 'sms-' + kind + '-' + SLUG + '.html');
    fs.writeFileSync(out, transform(fs.readFileSync(src, 'utf8'), tpl, off));
    written.push('sms-' + kind + '-' + SLUG + '.html');
  }
  console.log('Generated for ' + off.dba + ':');
  written.forEach(function (w) { console.log('  ' + w); });
  console.log('\nValues: name="' + off.dba + '"  phone=' + off.phone + '  addr="' + off.addr + '"');
  console.log('\nReview the two files, then from the mark-ai-site repo:');
  console.log('  git add ' + written.join(' ') + ' && git commit -m "SMS pages: ' + off.dba + '" && git push');
  console.log('They go live at getmarkaioffice.com/sms-privacy-' + SLUG + '.html once Vercel deploys.');
  await pool.end();
})().catch(function (e) { console.error('STOPPED: ' + (e && e.message)); process.exit(1); });
