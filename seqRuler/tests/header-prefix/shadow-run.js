/*
 * Shadow run for the Header prefix box. Opens the samples with different prefixes and checks
 * the records found, the header rows, what Save as .txt / .fasta write, and which characters
 * are refused in a sequence.
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/header-prefix/shadow-run.js
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const here = __dirname;
const web = 'file://' + path.join(here, '..', '..', 'web', 'index.html');
const sample = n => path.join(here, 'samples', n);
const fastaSample = path.join(here, '..', 'line-endings', 'samples', '01_lf.fasta');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seqruler-prefix-'));

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failures++; };
  const fresh = async () => {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.dialogs = [];
    page.answer = true;
    page.on('dialog', d => { page.dialogs.push(d.message()); page.answer ? d.accept() : d.dismiss(); });
    await page.goto(web);
    return { ctx, page };
  };
  const open = async (page, file) => { await page.setInputFiles('#fileInput', file); await page.waitForTimeout(250); };
  const setPrefix = async (page, p) => { await page.fill('#prefixInput', p); await page.press('#prefixInput', 'Enter'); await page.waitForTimeout(250); };
  const records = page => page.$$eval('#recordSelect option', o => o.map(x => x.textContent));
  const firstRow = page => page.textContent('#layer .row');
  const save = async (page, sel) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
    const p = path.join(out, Date.now() + d.suggestedFilename());
    await d.saveAs(p);
    return fs.readFileSync(p, 'utf8');
  };
  const typeInSeq = async (page, ch) => {
    await page.click('#layer .row:nth-child(2) .seq');
    const before = await page.textContent('#status');
    await page.keyboard.type(ch);
    await page.waitForTimeout(100);
    return { msg: await page.textContent('#message'), changed: before !== await page.textContent('#status') };
  };

  // 1. Default is '>' (FASTA)
  {
    const { ctx, page } = await fresh();
    check(await page.inputValue('#prefixInput') === '>', 'default header prefix is ">"');
    await open(page, fastaSample);
    check((await records(page)).length === 5, 'FASTA file with ">" gives 5 records');
    check((await firstRow(page)).startsWith('>chr1'), 'header row shows ">chr1 ..."');
    check(!(await save(page, '#saveTxt')).includes('\r'), 'Save as .txt still writes LF');
    const t = await typeInSeq(page, '>');
    check(t.msg.includes("cannot contain '>'"), 'typing ">" in a FASTA sequence is refused');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }
  // 2. '@' prefix
  {
    const { ctx, page } = await fresh();
    await open(page, sample('10_at_prefix.txt'));
    check(await page.isHidden('#recordWrap'), 'with ">" the @ file opens as plain text');
    await setPrefix(page, '@');
    const recs = await records(page);
    check(recs.length === 2 && recs[0].includes('read1 sample one'), 'with "@" it gives 2 records: ' + recs.join(' | '));
    check((await firstRow(page)).startsWith('@read1'), 'header row shows "@read1 ..."');
    check((await page.textContent('#message')).includes('header lines start with "@"'), 'message names the prefix');
    check(!(await page.textContent('#status')).includes('edited') && await page.isDisabled('#undoBtn'),
      'changing the prefix (Enter) does not count as an edit');
    const txt = await save(page, '#saveTxt');
    check(txt === '@read1 sample one\nACGTACGTACGGTTAACC\n@read2\nTTTTGGGGCC\n', 'Save as .txt keeps "@" headers');
    const fa = await save(page, '#saveFasta');
    check(fa === '>read1 sample one\nACGTACGTACGGTTAACC\n>read2\nTTTTGGGGCC\n', 'Save as .fasta writes ">" headers (converts to FASTA)');
    check((await typeInSeq(page, '@')).msg.includes("cannot contain '@'"), 'typing "@" in a sequence is refused');
    check((await typeInSeq(page, '>')).msg.includes("cannot contain '>'"), 'typing ">" in a sequence is refused');
    const typed = await typeInSeq(page, 'N');
    check(typed.changed, 'typing "N" in a sequence works');
    // dirty now: changing the prefix asks first; dismiss keeps everything
    page.answer = false;
    await setPrefix(page, ';');
    check(page.dialogs.length === 1 && await page.inputValue('#prefixInput') === '@', 'with unsaved edits, changing the prefix asks; Cancel keeps "@"');
    check((await records(page)).length === 2, 'records unchanged after Cancel');
    page.answer = true;
    await setPrefix(page, '');
    check(await page.inputValue('#prefixInput') === '>', 'an empty prefix goes back to ">"');
    check(await page.isHidden('#recordWrap'), 'back to ">": the @ file is plain text again');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }
  // 3. ';' set before opening, and a two-character prefix
  {
    const { ctx, page } = await fresh();
    await setPrefix(page, ';');
    await open(page, sample('11_semicolon.txt'));
    check((await records(page)).length === 2, 'prefix ";" set before opening: 2 records');
    await open(page, sample('12_double_hash.txt'));
    check((await records(page)).length === 1, '";" on the ## file: no ";" lines, so plain text');
    await setPrefix(page, '##');
    const recs = await records(page);
    check(recs.length === 2, '"##" gives 2 records (the "#not a header" line stays in the sequence): ' + recs.join(' | '));
    const txt = await save(page, '#saveTxt');
    check(txt === '##id1\nACGTAC\n##id2\nGGCCTT#not a headerAAAA\n', 'Save as .txt with "##": ' + JSON.stringify(txt));
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }
  await browser.close();
  console.log(failures ? `${failures} check(s) failed.` : 'All checks passed.');
  process.exit(failures ? 1 : 0);
})();
