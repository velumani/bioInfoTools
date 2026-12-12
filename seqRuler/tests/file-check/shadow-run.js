/*
 * Shadow run for the file check: the bar under the toolbar, the Review sheet, case-by-case
 * and full fixes, Undo fix and Save cleaned file.
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/file-check/shadow-run.js [large-crlf-file.fasta]
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const here = __dirname;
const web = 'file://' + path.join(here, '..', '..', 'web', 'index.html');
const sample = n => path.join(here, 'samples', n);
const lf = path.join(here, '..', 'line-endings', 'samples', '01_lf.fasta');
const large = process.argv[2];
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seqruler-check-'));

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures++; };
  const fresh = async () => {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.dialogs = [];
    page.on('dialog', d => { page.dialogs.push(d.message()); d.accept(); });
    await page.goto(web);
    return { ctx, page };
  };
  const open = async (page, file) => { await page.setInputFiles('#fileInput', file); await page.waitForTimeout(300); };
  const bar = page => page.textContent('#checkText');
  const save = async (page, sel) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
    const p = path.join(out, Date.now() + '_' + d.suggestedFilename());
    await d.saveAs(p);
    return { name: d.suggestedFilename(), text: fs.readFileSync(p, 'utf8') };
  };

  // 1. A clean file says so
  {
    const { ctx, page } = await fresh();
    await open(page, lf);
    check(await page.isVisible('#checkBar') && (await bar(page)).includes('no unexpected markings found'),
      'clean LF file: bar says "no unexpected markings found"');
    check(await page.isHidden('#checkReview') && await page.isHidden('#checkFixAll') && await page.isHidden('#checkSave'),
      'clean file: no Review, Fix all or Save cleaned buttons');
    await page.click('#closeBtn');
    check(await page.isHidden('#checkBar'), 'Close file hides the bar');
    await ctx.close();
  }

  // 2. Messy file: summary, review, show, case-by-case, undo, fix all, save
  {
    const { ctx, page } = await fresh();
    await open(page, sample('13_messy.fasta'));
    const b = await bar(page);
    check(b.includes('17 unexpected markings found'), 'messy file: bar counts 17 markings: ' + b);
    check(b.includes('Windows line endings (\\r\\n): 3') && !b.includes('\r'), 'labels show \\r\\n as text, not as real line breaks');
    for (const k of ['Windows line endings', 'Old Mac', 'Byte-order mark', 'Non-breaking', 'Zero-width', 'Control', 'end of a line',
      'inside sequence lines', 'Empty lines', 'non-ASCII', 'No line break at the end']) check(b.includes(k), `bar lists "${k}"`);
    await page.click('#checkReview');
    check(await page.isVisible('#checkOverlay'), 'Review opens the sheet');
    check((await page.$$('#checkList details')).length === 11, 'sheet has 11 kinds');
    const zw = await page.$eval('#checkList details:has(input[data-kind="zerowidth"]) li', li => li.textContent);
    check(zw.includes('Line 2, column 10') && zw.includes('record 1') && zw.includes('position 10') && zw.includes('U+200B'),
      'zero-width listed at line 2, column 10, record 1 position 10, shown as U+200B: ' + zw.replace(/\s+/g, ' '));
    const crs = await page.$$eval('#checkList details:has(input[data-kind="crlf"]) li label', l => l.map(x => x.textContent.trim()));
    check(crs.join('|') === 'Line 1, column 18|Line 2, column 13|Line 3, column 1', 'CRLF places: ' + crs.join(' | '));
    await page.click('#checkList details:has(input[data-kind="zerowidth"]) button.show');
    check(await page.isHidden('#checkOverlay') && (await page.textContent('#status')).includes('from position 10'),
      'Show closes the sheet and selects position 10: ' + await page.textContent('#status'));
    await page.click('#checkReview');
    await page.check('#checkList input[data-kind="crlf"]');
    check((await page.textContent('#checkMessage')).includes('3 markings selected'), 'ticking a kind selects its 3 markings');
    await page.waitForTimeout(50);
    const open1 = await page.$eval('#checkList details:has(input[data-kind="crlf"])', d => d.open);
    check(open1, 'ticking a kind does not fold its list');
    await page.click('#checkFixSel');
    const b2 = await bar(page);
    check(b2.includes('14 unexpected markings') && !b2.includes('Windows line endings') && b2.includes('3 markings fixed (not saved yet)'),
      'after fixing CRLF only: 14 left, CRLF gone, "not saved yet": ' + b2);
    check((await page.textContent('#status')).includes('edited'), 'unsaved fix marks the file as edited');
    const partial = await save(page, '#checkSave');
    check(!partial.text.includes('\r\n') && partial.text.includes('\r') && partial.text.startsWith('﻿'),
      'case-by-case save: no \\r\\n, lone \\r and BOM untouched');
    check(partial.name === '13_messy.fasta', 'saved under the file\'s own name');
    // one occurrence: fix only the second non-ASCII character
    await page.click('#checkReview');
    await page.check('#checkList details:has(input[data-kind="nonascii"]) li:nth-child(2) input.pick');
    await page.click('#checkFixSel');
    check((await bar(page)).includes('13 unexpected markings'), 'fixing one occurrence leaves 13');
    await page.click('#checkUndo');
    check((await bar(page)).includes('14 unexpected markings'), 'Undo fix brings it back (14)');
    await page.click('#checkUndo');
    check((await bar(page)).includes('17 unexpected markings'), 'second Undo fix goes back to the file as opened (17)');
    await page.click('#checkFixAll');
    const b3 = await bar(page);
    check(b3.includes('no unexpected markings found'), 'Fix all: bar says no unexpected markings: ' + b3);
    const clean = await save(page, '#checkSave');
    const want = '>chr1 sample one\nACGTACGTAC\nGGCCTTA\n>chr2 quoted\nTTGGAA\nCCAA\n';
    check(clean.text === want, 'cleaned file is exactly as expected: ' + JSON.stringify(clean.text));
    check((await bar(page)).includes('and saved') && !(await page.textContent('#status')).includes('edited'),
      'after saving: bar says saved, file no longer edited');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 3. Plain text, and an edit before fixing
  {
    const { ctx, page } = await fresh();
    await open(page, sample('14_plain_nbsp.txt'));
    const b = await bar(page);
    check(b.includes('Non-breaking spaces: 1') && b.includes('Windows line endings') && !b.includes('inside sequence'),
      'plain text: NBSP and CRLF found, tabs allowed: ' + b);
    await page.click('#layer .row .seq');
    await page.keyboard.type('X');
    await page.click('#checkFixAll');
    check(page.dialogs.some(m => m.includes('edits you made in SeqRuler are lost')), 'fixing after an edit asks first');
    const t = await save(page, '#checkSave');
    check(t.text === 'Primer F\tACGTACGT\nPrimer R\tTTGACC\n', 'plain text cleaned: ' + JSON.stringify(t.text));
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 4. Large file (optional)
  if (large) {
    const { ctx, page } = await fresh();
    let t0 = Date.now();
    await open(page, large);
    const openMs = Date.now() - t0;
    check((await bar(page)).includes('60,000'), `large file: 60,000 markings found (open + check ${openMs} ms)`);
    t0 = Date.now();
    await page.click('#checkReview');
    check((await page.textContent('#checkList')).includes('Showing the first 200 of 60,000'), `review lists the first 200 of 60,000 (${Date.now() - t0} ms)`);
    await page.click('#checkClose');
    t0 = Date.now();
    await page.click('#checkFixAll');
    check((await bar(page)).includes('no unexpected markings found'), `large file: Fix all (${Date.now() - t0} ms)`);
    const big = await save(page, '#checkSave');
    check(big.text === fs.readFileSync(large, 'utf8').replace(/\r\n/g, '\n'), 'large file: cleaned = original with \\r\\n -> \\n');
    await ctx.close();
  }
  await browser.close();
  console.log(failures ? `${failures} check(s) failed.` : 'All checks passed.');
  process.exit(failures ? 1 : 0);
})();
