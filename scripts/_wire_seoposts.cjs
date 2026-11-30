'use strict';
// _wire_seoposts.cjs - start the SEOPOSTS_V1 worker on boot, right after the SEORANK_V1 start in src/mark.cjs.
// Idempotent; backs up; aborts if the anchor isn't a clean single match. Run: cd ~/newmark && node _wire_seoposts.cjs
const fs = require('fs');
const FILE = 'src/mark.cjs';
if (!fs.existsSync(FILE)) { console.log('ERR not found: ' + FILE); process.exit(1); }
let src = fs.readFileSync(FILE, 'utf8');
if (src.includes('SEOPOSTS_V1')) { console.log('= already wired - nothing to do'); process.exit(0); }
const ANCHOR = String.raw`require('./seoRank.cjs').start({ log: log });`;
const ADD = String.raw` if (!process.env.MARK_BENCH) require('./seoPosts.cjs').start({ log: log }); /* SEOPOSTS_V1: weak-rank keywords -> localized GBP post drafts (generate-and-hold), every 3h */`;
const n = src.split(ANCHOR).length - 1;
if (n !== 1) { console.log('ERR anchor matched ' + n + ' times (need exactly 1) - aborting, no change'); process.exit(1); }
fs.copyFileSync(FILE, FILE + '.bak-seoposts');
fs.writeFileSync(FILE, src.replace(ANCHOR, ANCHOR + ADD));
console.log('PATCHED ' + FILE + ' (backup ' + FILE + '.bak-seoposts)');
console.log('Next: node --check ' + FILE + '  then  pm2 reload all --update-env');
