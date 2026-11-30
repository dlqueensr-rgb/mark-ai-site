'use strict';
// _wire_seopublish.cjs - start the SEOPUBLISH_V1 worker on boot, right after SEOPOSTS_V1 in src/mark.cjs.
// Idempotent; backs up; aborts if the anchor isn't a clean single match. Run: cd ~/newmark && node _wire_seopublish.cjs
const fs = require('fs');
const FILE = 'src/mark.cjs';
if (!fs.existsSync(FILE)) { console.log('ERR not found: ' + FILE); process.exit(1); }
let src = fs.readFileSync(FILE, 'utf8');
if (src.includes('SEOPUBLISH_V1')) { console.log('= already wired - nothing to do'); process.exit(0); }
const ANCHOR = String.raw`require('./seoPosts.cjs').start({ log: log });`;
const ADD = String.raw` if (!process.env.MARK_BENCH) require('./seoPublish.cjs').start({ log: log }); /* SEOPUBLISH_V1: approved GBP post drafts posted to each office's own profile via the GBP API (holds until access granted), ~1/office/day */`;
const n = src.split(ANCHOR).length - 1;
if (n !== 1) { console.log('ERR anchor matched ' + n + ' times (need exactly 1) - aborting, no change'); process.exit(1); }
fs.copyFileSync(FILE, FILE + '.bak-seopublish');
fs.writeFileSync(FILE, src.replace(ANCHOR, ANCHOR + ADD));
console.log('PATCHED ' + FILE + ' (backup ' + FILE + '.bak-seopublish)');
console.log('Next: node --check ' + FILE + '  then  pm2 reload all --update-env');
