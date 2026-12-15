/*
 * Shadow run for Reverse complement. Checks the core function on its own (DNA, RNA, case, IUPAC
 * codes, line breaks), then drives the sheet in the browser version: which sequences it lists and
 * allows, the preview, Apply on chosen sequences and on all, Read as DNA / RNA, headers, Undo and
 * Redo, plain text, and what Save writes.
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/reverse-complement/shadow-run.js
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const here = __dirname;
const web = 'file://' + path.join(here, '..', '..', 'web', 'index.html');
const sample = n => path.join(here, 'samples', n);
const bigSample = path.join(here, '..', 'line-endings', 'samples', '01_lf.fasta');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seqruler-rc-'));

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what, got) => {
    console.log((ok ? 'PASS ' : 'FAIL ') + what + (!ok && got !== undefined ? '  GOT ' + JSON.stringify(got) : ''));
    if (!ok) failures++;
  };
  const fresh = async () => {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(web);
    return { ctx, page };
  };
  const open = async (page, file) => { await page.setInputFiles('#fileInput', file); await page.waitForTimeout(250); };
  const save = async (page, sel) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
    const p = path.join(out, Date.now() + d.suggestedFilename());
    await d.saveAs(p);
    return fs.readFileSync(p, 'utf8');
  };
  const message = page => page.textContent('#message');
  const rcMessage = page => page.textContent('#rcMessage');
  const pick = (page, indexes) => page.$$eval('#rcList input', (boxes, want) => {
    boxes.forEach(b => { if (!b.disabled) b.checked = want.includes(Number(b.value)); });
    boxes[0].dispatchEvent(new Event('change', { bubbles: true }));
  }, indexes);

  // 1. The core function on its own
  {
    const { ctx, page } = await fresh();
    const r = await page.evaluate(() => {
      const C = window.SeqRulerCore;
      return {
        dna: C.reverseComplement('ACGTacgtNNRYKMBVDHSW-', 'dna'),
        rna: C.reverseComplement('AUGGCUuacg', 'rna'),
        dnaAsRna: C.reverseComplement('ATGC', 'rna'),
        rnaAsDna: C.reverseComplement('AUGC', 'dna'),
        lines: C.reverseComplement('ACGTT\nGGCA\nTTT\n', 'dna'),
        twice: C.reverseComplement(C.reverseComplement('GATTACAnnrykm', 'dna'), 'dna'),
        protein: C.reverseComplement('MKTLLEEF', 'dna'),
        empty: C.reverseComplement('', 'dna'),
        types: ['ACGT', 'ACGU', 'ACGTU', 'ACGN', 'MKTLLEEF', '', 'acg u\n'].map(t => C.nucleicType(t).type),
        bad: C.nucleicType('MKTLLEEFPQ').bad
      };
    });
    check(r.dna === '-WSDHBVKMRYNNacgtACGT', 'DNA: reversed, complemented, case and IUPAC codes kept', r.dna);
    check(r.rna === 'cguaAGCCAU', 'RNA: A pairs with U, lower case kept', r.rna);
    check(r.dnaAsRna === 'GCAU', 'DNA read as RNA writes U', r.dnaAsRna);
    check(r.rnaAsDna === 'GCAT', 'RNA read as DNA writes T', r.rnaAsDna);
    check(r.lines === 'AAATG\nCCAA\nCGT\n', 'line breaks stay where they were (line lengths kept)', r.lines);
    check(r.twice === 'GATTACAnnrykm', 'doing it twice gives the original back', r.twice);
    check(r.protein === null, 'a protein sequence is refused (null)', r.protein);
    check(r.empty === '', 'an empty sequence stays empty', r.empty);
    check(JSON.stringify(r.types) === JSON.stringify(['dna', 'rna', 'mixed', 'dna', 'none', 'empty', 'rna']),
      'sequence types: DNA, RNA, mixed, DNA (no T or U), not DNA/RNA, empty, RNA', r.types);
    check(r.bad.join('') === 'LEFPQ', 'the characters that are not nucleotide codes are named', r.bad.join(''));
    await ctx.close();
  }

  // 2. Multi-FASTA: the list, chosen sequences, undo and redo
  {
    const { ctx, page } = await fresh();
    await open(page, sample('20_mixed_types.fasta'));
    check(await page.isEnabled('#rcBtn'), 'Reverse complement… is enabled once a file is loaded');
    await page.click('#rcBtn');
    check(await page.isVisible('#rcOverlay'), 'the sheet opens');
    const list = await page.$$eval('#rcList label', ls => ls.map(l => ({
      t: l.textContent, off: l.querySelector('input').disabled, on: l.querySelector('input').checked })));
    check(list.length === 6, 'it lists all 6 records', list.length);
    check(list[0].t.includes('DNA') && list[1].t.includes('RNA') && list[3].t.includes('T and U both found'),
      'each sequence shows DNA, RNA or "T and U both found"', list.map(l => l.t));
    check(list[2].off && list[2].t.includes('not DNA or RNA: L E F P Q') && list[4].off,
      'the protein and the empty record cannot be checked', list.map(l => l.t + (l.off ? ' (off)' : '')));
    check(list[0].on && list.filter(l => l.on).length === 1, 'only the record on screen is checked at first');
    check((await rcMessage(page)) === 'Will reverse complement 1 sequence (1 as DNA).', 'preview for one sequence', await rcMessage(page));
    await pick(page, [1, 5]);
    check((await rcMessage(page)) === 'Will reverse complement 2 sequences (1 as DNA, 1 as RNA).', 'preview for two chosen', await rcMessage(page));
    await page.click('#rcApply');
    check(await page.isHidden('#rcOverlay'), 'Apply closes the sheet');
    check((await message(page)) === 'Reverse complemented 2 sequences (1 as DNA, 1 as RNA). Undo reverses it.', 'status message', await message(page));
    let txt = await save(page, '#saveTxt');
    check(txt === '>dna1 mixed case\nACGTacgtNNRYKMBVDHSW-\n>rna1\ncguaAGCCAU\n>protein1\nMKTLLEEFPQ\n>both TU\nACGTU\n>empty\n>dna2\nCCGGGTTTT\n',
      'only the two chosen sequences changed; headers unchanged', txt);
    await page.click('#undoBtn');
    txt = await save(page, '#saveTxt');
    check(txt === fs.readFileSync(sample('20_mixed_types.fasta'), 'utf8'), 'one Undo brings both back');
    await page.click('#redoBtn');
    txt = await save(page, '#saveTxt');
    check(txt.includes('>rna1\ncguaAGCCAU\n') && txt.includes('>dna2\nCCGGGTTTT\n'), 'Redo applies it again');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 3. All sequences, the mixed one, Read as, headers
  {
    const { ctx, page } = await fresh();
    await open(page, sample('20_mixed_types.fasta'));
    await page.click('#rcBtn');
    await page.click('#rcPickAll');
    const checked = await page.$$eval('#rcList input', b => b.filter(x => x.checked).map(x => Number(x.value)));
    check(JSON.stringify(checked) === '[0,1,3,5]', 'Select all checks the 4 that can be done', checked);
    check((await rcMessage(page)).startsWith('Will reverse complement 3 sequences (2 as DNA, 1 as RNA). 1 sequence will be skipped: 4. both TU has both T and U'),
      'Auto skips the sequence with both T and U and says why', await rcMessage(page));
    await page.selectOption('#rcAs', 'dna');
    check((await rcMessage(page)) === 'Will reverse complement 4 sequences (4 as DNA).', 'Read as DNA includes it', await rcMessage(page));
    await page.check('#rcMark');
    await page.click('#rcApply');
    const txt = await save(page, '#saveTxt');
    check(txt === '>dna1 mixed case reverse complement\n-WSDHBVKMRYNNacgtACGT\n>rna1 reverse complement\ncgtaAGCCAT\n' +
      '>protein1\nMKTLLEEFPQ\n>both TU reverse complement\nAACGT\n>empty\n>dna2 reverse complement\nCCGGGTTTT\n',
      'all four done as DNA (RNA gets T); changed headers marked; protein and empty untouched', txt);
    const opts = await page.$$eval('#recordSelect option', o => o.map(x => x.textContent));
    check(opts[1].startsWith('2. rna1 reverse comp'), 'the Header list shows the new header', opts[1]);
    await page.click('#undoBtn');
    const back = await page.$$eval('#recordSelect option', o => o.map(x => x.textContent));
    check(back[1] === '2. rna1', 'Undo puts the header back', back[1]);
    await page.click('#rcBtn');
    await page.selectOption('#rcAs', 'rna');
    await pick(page, [3]);
    await page.click('#rcApply');
    check((await save(page, '#saveTxt')).includes('>both TU reverse complement\nAACGU\n'), 'Read as RNA writes U for the mixed sequence (header box stays ticked)');
    await page.click('#rcBtn');
    await page.click('#rcPickNone');
    check((await rcMessage(page)) === 'Check at least one sequence.', 'Clear unchecks all and says so');
    await page.click('#rcApply');
    check(await page.isVisible('#rcOverlay') && await page.$eval('#rcMessage', e => e.classList.contains('error')), 'Apply with none checked is refused');
    await page.keyboard.press('Escape');
    check(await page.isHidden('#rcOverlay'), 'Escape closes the sheet');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 4. Plain text
  {
    const { ctx, page } = await fresh();
    await open(page, sample('21_plain_dna.txt'));
    await page.click('#rcBtn');
    check(await page.textContent('#rcTitle') === 'Reverse complement the text' && await page.isHidden('#rcPicks') && await page.isHidden('#rcMarkWrap'),
      'plain text: no list and no header option');
    check((await rcMessage(page)) === 'Will reverse complement the text (1 as DNA).', 'plain text preview', await rcMessage(page));
    await page.click('#rcApply');
    check((await save(page, '#saveTxt')) === 'AAATG\nCCAA\nCGT\n', 'Save as .txt keeps the line lengths of the file');
    check((await save(page, '#saveFasta')) === '>sequence\nAAATGCCAACGT\n', 'Save as .fasta writes the reverse complement');
    await ctx.close();
  }
  {
    const { ctx, page } = await fresh();
    await open(page, sample('22_plain_prose.txt'));
    await page.click('#rcBtn');
    check((await rcMessage(page)).startsWith('This text cannot be reverse complemented: it has characters that are not nucleotide codes'),
      'prose is refused with a reason', await rcMessage(page));
    await page.click('#rcApply');
    check(await page.isDisabled('#undoBtn'), 'nothing was changed');
    await ctx.close();
  }

  // 5. The 5-record sample from the earlier tests, all sequences, twice
  {
    const { ctx, page } = await fresh();
    await open(page, bigSample);
    const before = await save(page, '#saveFasta');
    for (let k = 0; k < 2; k++) {
      await page.click('#rcBtn');
      await page.click('#rcPickAll');
      await page.click('#rcApply');
    }
    check((await message(page)).startsWith('Reverse complemented 5 sequences (5 as DNA)'), '5 sequences done', await message(page));
    check((await save(page, '#saveFasta')) === before, 'reverse complementing all five twice gives the file back');
    const t0 = Date.now();
    const big = await page.evaluate(() => {
      const s = 'ACGTN'.repeat(2000000);
      const t = performance.now();
      const r = window.SeqRulerCore.reverseComplement(s, 'dna');
      return { ms: performance.now() - t, ok: r.length === s.length && r.startsWith('NACGT') };
    });
    check(big.ok && big.ms < 3000, `10 million residues in ${Math.round(big.ms)} ms`);
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
  process.exit(failures ? 1 : 0);
})();
