'use strict';
// _wire_seorank.cjs - start the SEORANK_V1 worker on boot, appended to the existing worker-start chain in
// src/mark.cjs. Idempotent; backs up; aborts if the anchor isn't a clean single match. Run in repo root:
// cd ~/newmark && node _wire_seorank.cjs
const fs = require('fs');
const FILE = 'src/mark.cjs';
if (!fs.existsSync(FILE)) { console.log('ERR not found: ' + FILE); process.exit(1); }
let src = fs.readFileSync(FILE, 'utf8');
if (src.includes('SEORANK_V1')) { console.log('= already wired - nothing to do'); process.exit(0); }
const ANCHOR = String.raw`require('./morningBriefing.cjs').start({ sendSms: sendSms, log: log });`;
const ADD = String.raw` if (!process.env.MARK_BENCH) require('./seoRank.cjs').start({ log: log }); /* SEORANK_V1: each enabled office's local map-pack rank for its own keywords from SerpAPI google_local - weekly core + monthly long-tail, every 6h (cadence-gated) */`;
const n = src.split(ANCHOR).length - 1;
if (n !== 1) { console.log('ERR anchor matched ' + n + ' times (need exactly 1) - aborting, no change'); process.exit(1); }
fs.copyFileSync(FILE, FILE + '.bak-seorank');
fs.writeFileSync(FILE, src.replace(ANCHOR, ANCHOR + ADD));
console.log('PATCHED ' + FILE + ' (backup ' + FILE + '.bak-seorank)');
console.log('Next: node --check ' + FILE + '  then  pm2 reload all --update-env');
