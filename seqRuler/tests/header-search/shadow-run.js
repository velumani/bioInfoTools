/*
 * Shadow run for the header search in the sequence lists (Edit across sequences, Reverse
 * complement, Reverse, Complement) and for the separate Reverse… and Complement… buttons.
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/header-search/shadow-run.js
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const here = __dirname;
const web = 'file://' + path.join(here, '..', '..', 'web', 'index.html');
const sample = path.join(here, 'samples', '23_headers.fasta');
const plain = path.join(here, '..', 'reverse-complement', 'samples', '21_plain_dna.txt');
const prose = path.join(here, '..', 'reverse-complement', 'samples', '22_plain_prose.txt');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'seqruler-hs-'));

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what, got) => {
    console.log((ok ? 'PASS ' : 'FAIL ') + what + (!ok && got !== undefined ? '  GOT ' + JSON.stringify(got) : ''));
    if (!ok) failures++;
  };
  const fresh = async (width) => {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: width || 1280, height: 800 } });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(web);
    return { ctx, page };
  };
  const open = async (page, file) => { await page.setInputFiles('#fileInput', file); await page.waitForTimeout(250); };
  const save = async page => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('#saveTxt')]);
    const p = path.join(out, Date.now() + d.suggestedFilename());
    await d.saveAs(p);
    return fs.readFileSync(p, 'utf8');
  };
  const txt = s => s.trim();
  const shownRows = (page, list) => page.$$eval(`#${list} label`, ls => ls.filter(l => l.getClientRects().length > 0).map(l => l.textContent.split('  (')[0].trim()));
  const checked = (page, list) => page.$$eval(`#${list} input`, b => b.filter(x => x.checked).map(x => Number(x.value)));
  const type = async (page, sel, v) => { await page.fill(sel, v); await page.waitForTimeout(50); };

  // 1. Header search in the Reverse complement dialog
  {
    const { ctx, page } = await fresh();
    await open(page, sample);
    await page.click('#rcBtn');
    check(await page.isVisible('#rcSearch') && await page.isHidden('#rcSearchCount') && await page.isHidden('#rcSearchAll'),
      'search box shown; no count and no Show all before typing');
    await type(page, '#rcSearch', 'brca1');
    check(txt(await page.textContent('#rcSearchCount')) === '3 matches', 'typing shows the number of matches beside the box (case ignored)', await page.textContent('#rcSearchCount'));
    check((await shownRows(page, 'rcList')).length === 5, 'typing alone does not hide anything yet');
    await page.press('#rcSearch', 'Enter');
    let rows = await shownRows(page, 'rcList');
    check(rows.length === 3 && rows[0].startsWith('1. gene1') && rows[2].startsWith('4. prot1'), 'Enter shows only the 3 matching sequences', rows);
    check(txt(await page.textContent('#rcList .filter-note')) === 'Showing 3 of 5 sequences whose header contains "brca1".', 'a line says what is shown', await page.textContent('#rcList .filter-note'));
    check((await page.$$eval('#rcList mark', m => m.map(x => x.textContent))).join() === 'BRCA1,Brca1,BRCA1', 'the matching text is highlighted');
    check(txt(await page.textContent('#rcPickAll')) === 'Select shown' && txt(await page.textContent('#rcPickNone')) === 'Clear shown' && await page.isVisible('#rcSearchAll'),
      'buttons read Select shown / Clear shown, and Show all appears');
    await page.click('#rcPickAll');
    check(JSON.stringify(await checked(page, 'rcList')) === '[0,1]', 'Select shown ticks the shown DNA sequences (the protein cannot be ticked)', await checked(page, 'rcList'));
    check(txt(await page.textContent('#rcMessage')) === 'Will reverse complement 2 sequences (2 as DNA).', 'preview', await page.textContent('#rcMessage'));
    await type(page, '#rcSearch', 'sapiens');
    rows = await shownRows(page, 'rcList');
    check(rows.length === 3 && rows[1].startsWith('3. gene3'), 'changing the text updates the shown list at once', rows);
    check((await page.textContent('#rcMessage')).includes('1 checked sequence not shown by the search is included.'), 'the preview counts checked sequences that the search hides', await page.textContent('#rcMessage'));
    await page.click('#rcPickNone');
    check(JSON.stringify(await checked(page, 'rcList')) === '[1]', 'Clear shown leaves the hidden checked sequence ticked', await checked(page, 'rcList'));
    await page.click('#rcSearchAll');
    check((await shownRows(page, 'rcList')).length === 5 && await page.$$eval('#rcList mark', m => m.length) === 0 && await page.isHidden('#rcSearchCount')
      && txt(await page.textContent('#rcPickAll')) === 'Select all' && await page.inputValue('#rcSearch') === '',
      'Show all brings everything back and empties the search');
    await type(page, '#rcSearch', 'zebrafish');
    check(txt(await page.textContent('#rcSearchCount')) === 'No matches' && await page.$eval('#rcSearchCount', e => e.classList.contains('none')), 'no match is shown in red');
    await page.click('#rcSearchGo');
    check(txt(await page.textContent('#rcList .filter-note')) === 'No header contains "zebrafish".' && (await shownRows(page, 'rcList')).length === 0, 'Show matches with nothing found says so');
    await page.keyboard.press('Escape');
    await page.click('#rcBtn');
    check(await page.inputValue('#rcSearch') === '' && (await shownRows(page, 'rcList')).length === 5, 'reopening starts with an empty search');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 2. Header search in Edit across sequences
  {
    const { ctx, page } = await fresh();
    await open(page, sample);
    await page.click('#batchBtn');
    await type(page, '#batchSearch', 'TP53');
    check(txt(await page.textContent('#batchSearchCount')) === '2 matches', 'count in Edit across sequences', await page.textContent('#batchSearchCount'));
    await page.click('#batchSearchGo');
    await page.click('#batchPickAll');
    await type(page, '#batchPos', '1');
    await type(page, '#batchText', 'N');
    check((await page.textContent('#batchMessage')) === 'Will change position 1 in 3 sequences. 1 checked sequence not shown by the search is included.',
      'preview counts the record on screen that the search hides', await page.textContent('#batchMessage'));
    await page.click('#batchApply');
    check((await page.textContent('#message')) === 'Replaced position 1 with "N" in 3 sequences.', 'applied to 3', await page.textContent('#message'));
    const t = await save(page);
    check(t.includes('BRCA1\nNCGTAC') && t.includes('mRNA\nNUGGCU') && t.includes('tp53\nNTTAAA') && t.includes('Brca1\nGGCATT'), 'the right sequences changed', t);
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 3. Reverse… and Complement…
  {
    const { ctx, page } = await fresh();
    await open(page, sample);
    check(await page.isEnabled('#revBtn') && await page.isEnabled('#compBtn'), 'Reverse… and Complement… are enabled once a file is loaded');
    await page.click('#revBtn');
    check(txt(await page.textContent('#rcTitle')) === 'Reverse sequences' && await page.isHidden('#rcAsWrap') && txt(await page.textContent('#rcMarkWord')) === 'reversed',
      'Reverse: its own title, no Read as, header word "reversed"');
    check(await page.$eval('#rcList input[value="3"]', b => !b.disabled), 'Reverse: the protein can be ticked');
    await page.click('#rcPickAll');
    check(txt(await page.textContent('#rcMessage')) === 'Will reverse 5 sequences.', 'Reverse preview', await page.textContent('#rcMessage'));
    await page.check('#rcMark');
    await page.click('#rcApply');
    check((await page.textContent('#message')) === 'Reversed 5 sequences. Undo reverses it.', 'Reverse message', await page.textContent('#message'));
    let t = await save(page);
    check(t === '>gene1 Homo sapiens BRCA1 reversed\nCATGCA\n>gene2 Mus musculus Brca1 reversed\nTTACGG\n>gene3 Homo sapiens TP53 mRNA reversed\nUCGGUA\n' +
      '>prot1 Homo sapiens BRCA1 protein reversed\nELLTKM\n>gene4 Danio rerio tp53 reversed\nAAATTT\n', 'Reverse: letters reversed, not complemented; headers marked', t);
    await page.click('#undoBtn');
    await page.click('#compBtn');
    check(txt(await page.textContent('#rcTitle')) === 'Complement sequences' && await page.isVisible('#rcAsWrap') && txt(await page.textContent('#rcMarkWord')) === 'complement',
      'Complement: its own title, Read as shown');
    check(await page.$eval('#rcList input[value="3"]', b => b.disabled), 'Complement: the protein cannot be ticked');
    await page.uncheck('#rcMark');
    await page.click('#rcPickAll');
    check(txt(await page.textContent('#rcMessage')) === 'Will complement 4 sequences (3 as DNA, 1 as RNA).', 'Complement preview', await page.textContent('#rcMessage'));
    await page.click('#rcApply');
    t = await save(page);
    check(t.includes('BRCA1\nTGCATG') && t.includes('Brca1\nCCGTAA') && t.includes('mRNA\nUACCGA') && t.includes('protein\nMKTLLE') && t.includes('tp53\nAAATTT'),
      'Complement: each base replaced, order kept; RNA gets U; protein untouched', t);
    // Reverse after Complement is the same as Reverse complement of the original.
    await page.click('#revBtn');
    await page.click('#rcPickAll');
    await page.uncheck('#rcList input[value="3"]');   // the protein, which Reverse complement skips
    await page.click('#rcApply');
    const both = await save(page);
    await page.click('#undoBtn');
    await page.click('#undoBtn');
    await page.click('#rcBtn');
    await page.click('#rcPickAll');
    await page.click('#rcApply');
    check(await save(page) === both, 'Complement then Reverse gives the same file as Reverse complement');
    check(page.errors.length === 0, 'no page errors ' + page.errors.join('; '));
    await ctx.close();
  }

  // 4. Plain text
  {
    const { ctx, page } = await fresh();
    await open(page, plain);
    await page.click('#revBtn');
    check(txt(await page.textContent('#rcTitle')) === 'Reverse the text' && await page.isHidden('#rcPicks'), 'plain text: Reverse the text, no list');
    await page.click('#rcApply');
    check((await page.textContent('#message')) === 'Reversed the text. Undo reverses it.', 'message', await page.textContent('#message'));
    check(await save(page) === 'TTTAC\nGGTT\nGCA\n', 'plain text reversed, line lengths kept');
    await page.click('#undoBtn');
    await page.click('#compBtn');
    await page.click('#rcApply');
    check(await save(page) === 'TGCAA\nCCGT\nAAA\n', 'plain text complemented');
    await ctx.close();
  }
  {
    const { ctx, page } = await fresh();
    await open(page, prose);
    await page.click('#revBtn');
    check(txt(await page.textContent('#rcMessage')) === 'Will reverse the text.', 'any text can be reversed', await page.textContent('#rcMessage'));
    await page.click('#rcApply');
    check(await save(page) === '.AND ton ,dlrow olleH\n', 'prose reversed');
    await page.click('#compBtn');
    check((await page.textContent('#rcMessage')).startsWith('This text cannot be complemented: it has characters'), 'but not complemented', await page.textContent('#rcMessage'));
    await ctx.close();
  }

  // 5. Toolbar: the three buttons sit together; rows at common window widths
  for (const w of [1200, 1440]) {
    const { ctx, page } = await fresh(w);
    await open(page, sample);
    const tops = await page.$$eval('#batchBtn, #rcBtn, #revBtn, #compBtn', b => b.map(x => Math.round(x.getBoundingClientRect().top)));
    check(new Set(tops).size === 1, `at ${w} px the four multi-sequence buttons are on one line`, tops);
    await ctx.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
  process.exit(failures ? 1 : 0);
})();
