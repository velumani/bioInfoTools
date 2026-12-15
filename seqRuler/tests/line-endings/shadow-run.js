/*
 * Shadow run for line endings in the file check. Opens every file in samples/ in web/index.html
 * with a headless browser, checks the file check bar, clicks Fix all and Save cleaned file,
 * Save as .txt and Save as .fasta, and checks that no saved file contains "\r".
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/line-endings/shadow-run.js
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const here = __dirname;
const web = path.join(here, '..', '..', 'web', 'index.html');
const samples = path.join(here, 'samples');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seqruler-eol-'));

// What the file check bar should say for each sample.
const CLEAN = 'no unexpected markings found';
const expected = {
  '01_lf.fasta': CLEAN,
  '02_crlf.fasta': 'Windows line endings (\\r\\n): 29',
  '03_cr_oldmac.fasta': 'Old Mac line endings (lone \\r): 29',
  '04_mixed.fasta': 'Windows line endings (\\r\\n): 10',
  '05_bom_crlf.fasta': 'Byte-order mark at the start of the file: 1',
  '06_crlf_plain.txt': 'Windows line endings (\\r\\n): 3',
  '07_bom_only_lf.fasta': 'Byte-order mark at the start of the file: 1',
  '08_empty.txt': CLEAN
};

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures++; };
  for (const name of Object.keys(expected)) {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto('file://' + web);
    await page.setInputFiles('#fileInput', path.join(samples, name));
    await page.waitForTimeout(300);
    const bar = await page.isVisible('#checkBar') ? (await page.textContent('#checkText')).trim() : '(bar hidden)';
    check(bar.includes(expected[name]), `${name}: bar "${bar}"`);
    const save = async sel => {
      const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
      const p = path.join(out, name + '.' + sel.slice(1));
      await d.saveAs(p);
      return fs.readFileSync(p);
    };
    for (const sel of ['#saveTxt', '#saveFasta']) check(!(await save(sel)).includes(13), `${name}: ${sel.slice(1)} writes LF only`);
    if (expected[name] !== CLEAN) {
      await page.click('#checkFixAll');
      check((await page.textContent('#checkText')).includes(CLEAN), `${name}: Fix all leaves no markings`);
      const fixed = await save('#checkSave');
      const original = fs.readFileSync(path.join(samples, name), 'utf8');
      let want = original.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
      if (!want.endsWith('\n')) want += '\n';
      check(fixed.toString('utf8') === want, `${name}: cleaned file equals the original with LF line endings only`);
    }
    check(errors.length === 0, `${name}: no page errors ${errors.join('; ')}`);
    await ctx.close();
  }
  await browser.close();
  console.log(failures ? `${failures} check(s) failed.` : 'All checks passed.');
  process.exit(failures ? 1 : 0);
})();
