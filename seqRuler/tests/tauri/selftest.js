/*
 * Post-check of every SeqRuler feature inside the real Tauri app. Run it with tests/tauri/run.sh.
 * It runs in the app's own web view, drives the interface with events, and reads the files that
 * the app's own save command wrote. Only the answers to native dialogs are supplied (selftest.rs).
 */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  // The web view slows page timers and stops drawing frames while its window is hidden (for example
  // when the screen is locked), so the test waits in the app and draws frames on its own clock then.
  const wait = ms => window.__TAURI__.core.invoke('selftest_wait', { ms: ms });
  const realFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = f => {
    if (document.visibilityState === 'visible') return realFrame(f);
    wait(16).then(() => f(performance.now()));
    return 1;
  };
  const errors = [];
  window.addEventListener('error', e => errors.push(e.message));
  window.addEventListener('unhandledrejection', e => errors.push('promise: ' + (e.reason && e.reason.message || e.reason)));
  window.addEventListener('securitypolicyviolation', e => errors.push('CSP: ' + e.violatedDirective + ' ' + e.blockedURI));

  window.addEventListener('load', () => {
    const label = window.__TAURI_INTERNALS__.metadata.currentWindow.label;
    (label === 'seq-1' ? main() : other(label));
  });
  const call = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

  // Further windows report what they show, so the first window can check it.
  async function other(label) {
    await wait(700);
    await call('selftest_report', { name: label + '.txt', lines: [$('#status').textContent, $('#message').textContent], done: false });
  }

  async function main() {
    const lines = [];
    let failures = 0;
    let area = '';
    // Progress is written as it goes, so a run that hangs shows where.
    const progress = () => call('selftest_report', { name: 'progress.txt', lines: lines, done: false });
    const section = name => {
      area = name; lines.push('', `## ${name}  (${((Date.now() - t00) / 1000).toFixed(1)} s, window ${document.visibilityState})`);
      progress();
    };
    const check = (ok, what, got) => {
      if (!ok) failures++;
      lines.push((ok ? 'PASS ' : 'FAIL ') + what + (!ok && got !== undefined ? '  GOT ' + JSON.stringify(got) : ''));
      progress();
    };
    const until = async (test, ms) => {
      const end = Date.now() + (ms || 3000);
      for (;;) {
        const v = await test();
        if (v || Date.now() > end) return v;
        await wait(30);
      }
    };
    const status = () => $('#status').textContent;
    const message = () => $('#message').textContent;
    const bar = () => $('#checkText').textContent;
    const shown = s => Boolean($(s).offsetParent || $(s).getClientRects().length);
    const click = async s => { (typeof s === 'string' ? $(s) : s).click(); await wait(60); };
    const set = (s, v) => { $(s).value = v; $(s).dispatchEvent(new Event('input', { bubbles: true })); $(s).dispatchEvent(new Event('change', { bubbles: true })); };
    const tick = (s, on) => { const b = typeof s === 'string' ? $(s) : s; if (b.checked !== on) b.click(); };
    const key = async (k, o) => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, o)));
      await wait(15);
    };
    const type = async s => { for (const c of s) await key(c); };
    const dialogs = (yes, cancelSave) => call('selftest_dialogs', { yes: yes, cancelSave: Boolean(cancelSave) });
    const asked = () => call('selftest_asked');
    const bytes = async p => new Uint8Array(await call('selftest_read', { path: p }));
    const decode = b => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
    const textOf = async p => decode(await bytes(p));
    const dataFile = async p => { const t = new DataTransfer(); t.items.add(new File([await bytes(p)], p.split('/').pop())); return t; };
    const openInput = async p => {      // the path Open file… takes once a file is chosen
      const t = await dataFile(p);
      $('#fileInput').files = t.files;
      $('#fileInput').dispatchEvent(new Event('change'));
      await wait(250);
    };
    const paste = async (s, t) => { $('#pasteText').value = t; await click('#loadPaste'); await wait(60); };
    const load = t => paste(0, t);
    const save = async sel => { $('#message').textContent = ''; await click(sel); await until(() => /Saved/.test(message())); return message().match(/(?:Saved|as) (\S+)\.$/)[1]; };
    const seq = () => all('#layer .c').map(c => c.textContent).join('');
    const go = async n => { set('#posInput', String(n)); await click('#posGo'); };
    const clip = async (kind, text) => {
      const t = new DataTransfer(); t.setData('text/plain', text);
      const e = new ClipboardEvent(kind, { clipboardData: t, bubbles: true, cancelable: true });
      $('#sink').dispatchEvent(e); await wait(40);
    };
    const mouse = (type, el, x, o) => { const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent(type, Object.assign({ bubbles: true, cancelable: true, button: 0, clientX: b.left + b.width * x, clientY: b.top + b.height / 2 }, o))); };
    const FASTA = '>one first record\nACGTACGTAC\nGGGTTTCCCA\n>two second\nTTTTACGT\n>three a header longer than twenty characters\nAC\n';

    const t00 = Date.now();
    try {
      section('Start');
      check(window.SeqRulerNative.shell === 'tauri', 'page runs with the Tauri adapter', window.SeqRulerNative.shell);
      check(shown('#empty') && $('#saveTxt').disabled && $('#closeBtn').disabled, 'start screen shown, file buttons off');
      check(status() === 'Nothing loaded yet.', 'status says nothing loaded');
      check(getComputedStyle($('#toolbar')).display !== '' && document.styleSheets.length > 0, 'styles loaded under the security policy');

      section('Load text');
      await load(FASTA);
      check(all('#recordSelect option').length === 3, 'pasted multi-FASTA gives 3 records');
      check(message().includes('3 FASTA records'), 'message names 3 records', message());
      await load('plain text\nsecond line\n');
      check(status().startsWith('21 characters') && !shown('#recordWrap'), 'pasted plain text has no records', status());
      await openInput('sample/line-endings/samples/01_lf.fasta');
      check(all('#recordSelect option').length === 5, 'Open file… (file input) loads 5 records');
      const drop = new DragEvent('drop', { dataTransfer: await dataFile('sample/header-prefix/samples/10_at_prefix.txt'), bubbles: true, cancelable: true });
      $('#stage').dispatchEvent(drop); await wait(250);
      check(message().includes('10_at_prefix.txt'), 'dropped file opens', message());

      section('Close file');
      await click('#closeBtn');
      check(shown('#empty') && message().startsWith('Closed'), 'Close file returns to the start screen');
      await asked();
      await load(FASTA); await go(1); await type('N');
      await dialogs(false); await click('#closeBtn'); await wait(150);
      check((await asked())[0] === 'Discard your unsaved changes?' && status().includes('edited'), 'unsaved edits: asks; Cancel keeps the file');
      await dialogs(false); $('#pasteText').value = 'zzz'; await click('#loadPaste'); await wait(150);
      check((await asked()).length === 1 && seq().startsWith('NCGT'), 'Load pasted text over edits: asks; Cancel keeps');
      await openInput('sample/line-endings/samples/01_lf.fasta');
      check((await asked()).length === 1 && seq().startsWith('NCGT'), 'Open file… over edits: asks; Cancel keeps');
      await dialogs(true); await click('#closeBtn'); await wait(150);
      check((await asked()).length === 1 && shown('#empty'), 'OK closes it');

      section('Numbering and wrapping');
      await load(FASTA);
      check($('#layer .row').textContent === '>one first record', 'header row shown without a number');
      tick('#fitBox', false); set('#wrapWidth', '10'); await wait(60);
      check(all('#layer .row').length === 3, 'wrap at 10: header + 2 rows for 20 residues', all('#layer .row').length);
      const rulers = () => all('#layer .ruler').map(r => r.textContent.trim().split(/\s+/).join(' '));
      check(rulers()[0] === '1 2 3 4 5 6 7 8 9 10' && rulers()[1] === '11 12 13 14 15 16 17 18 19 20', 'numbers continue across rows', rulers());
      const c5 = all('#layer .c')[4].getBoundingClientRect(), c15 = all('#layer .c')[14].getBoundingClientRect();
      check(Math.abs(c5.left - c15.left) < 1, 'columns line up between rows');
      set('#wrapWidth', '5'); await wait(40); $('#wrapWidth').dispatchEvent(new Event('change')); await wait(40);
      check($('#wrapWidth').value === '10', 'width below 10 is corrected to 10', $('#wrapWidth').value);
      tick('#fitBox', true); await wait(60);
      check(Number($('#wrapWidth').value) > 10 && status().includes('(fit)'), 'Fit to window sets the width', status());

      section('Multi-FASTA');
      check(all('#recordSelect option')[2].textContent === '3. three a header longe…', 'dropdown shows 20 characters of the header', all('#recordSelect option')[2].textContent);
      set('#recordSelect', '1'); await wait(60);
      check(seq() === 'TTTTACGT' && status().startsWith('record 2 of 3') && rulers()[0].startsWith('1 2'), 'choosing a record shows it, numbered from 1', status());
      set('#recordSelect', '0'); await wait(40);

      section('Position and search');
      await go(13);
      check(message().startsWith('Position 13 is "G"') && status().includes('1 selected character from position 13'), 'Go selects position 13', message());
      check(document.activeElement.id === 'sink', 'cursor is in the sequence after Go');
      await go(99); check(message().includes('from 1 to 20'), 'position out of range is refused', message());
      set('#searchInput', 'acgt'); await wait(40);
      check($('#matchInfo').textContent === '1 of 2' && all('#layer .hit, #layer .cur').length === 8, 'search finds 2 matches and marks them', $('#matchInfo').textContent);
      await click('#findNext'); check($('#matchInfo').textContent === '2 of 2', 'next match');
      await click('#findPrev'); check($('#matchInfo').textContent === '1 of 2', 'previous match');
      $('#searchInput').focus(); await key('Enter'); check($('#matchInfo').textContent === '2 of 2', 'Enter goes to the next match');
      await key('Enter', { shiftKey: true }); check($('#matchInfo').textContent === '1 of 2', 'Shift+Enter goes back');
      tick('#caseBox', true); await wait(40); check($('#matchInfo').textContent === 'No matches', 'case sensitive finds none');
      tick('#caseBox', false);
      tick('#fitBox', false); set('#wrapWidth', '10'); set('#searchInput', 'ACGGG'); await wait(40);
      check($('#matchInfo').textContent === '1 of 1', 'match across two rows found');
      set('#searchInput', ''); tick('#fitBox', true); await wait(40);

      section('Cursor and selection');
      const cells = () => all('#layer .c');
      mouse('mousedown', cells()[4], 0.2); mouse('mouseup', cells()[4], 0.2); await wait(40);
      check(status().includes('cursor before position 5'), 'click on the left half puts the cursor before the residue', status());
      mouse('mousedown', cells()[4], 0.8); mouse('mouseup', cells()[4], 0.8); await wait(40);
      check(status().includes('cursor before position 6'), 'click on the right half puts it after', status());
      mouse('mousedown', cells()[2], 0.2); mouse('mousemove', cells()[6], 0.8); await wait(60); mouse('mouseup', cells()[6], 0.8); await wait(40);
      check(status().includes('5 selected characters from position 3'), 'drag selects 5 residues', status());
      check($('#sink').value === 'GTACG', 'the selected text is what Copy and Cut act on', $('#sink').value);
      await key('Escape'); check(status().includes('cursor before'), 'Escape clears the selection', status());
      await go(1); await key('Escape'); await key('ArrowRight', { shiftKey: true }); await key('ArrowRight', { shiftKey: true });
      check(status().includes('2 selected characters from position 1'), 'Shift+arrow extends the selection', status());
      await key('a', { metaKey: true }); check(status().includes('20 selected characters'), 'Cmd+A selects the record');
      await key('Escape'); await key('Home'); check(status().includes('cursor before position 1 '), 'Home', status());
      await key('End'); check(status().includes('cursor before position 21'), 'End', status());
      tick('#fitBox', false); set('#wrapWidth', '10'); $('#sink').focus();
      await key('ArrowUp', { metaKey: true }); await key('ArrowDown'); check(status().includes('cursor before position 11'), 'Arrow down moves one row', status());
      await key('ArrowDown', { metaKey: true }); check(status().includes('cursor before position 21'), 'Cmd+Down goes to the end', status());
      tick('#fitBox', true); await wait(40);

      section('Editing');
      await load(FASTA); await go(1);
      await type('NN'); check(seq().startsWith('NNCGT') && status().includes('21 characters'), 'typing replaces the selection, then inserts', seq());
      await key('Backspace'); check(seq().startsWith('NCGT'), 'Backspace');
      await key('Delete'); check(seq().startsWith('NGTA'), 'Delete');
      await key('z', { metaKey: true }); check(seq().startsWith('NNCGT'), 'Undo: a run of deletes is one step', seq());
      await key('z', { metaKey: true }); await key('z', { metaKey: true }); check(seq() === 'ACGTACGTACGGGTTTCCCA', 'Undo back to the file as opened', seq());
      await key('z', { metaKey: true, shiftKey: true }); check(seq().startsWith('NCGT'), 'Cmd+Shift+Z redoes', seq());
      await key('y', { ctrlKey: true }); check(seq().startsWith('NNCGT'), 'Ctrl+Y redoes', seq());
      await click('#undoBtn'); check(seq().startsWith('NCGT'), 'Undo button'); await click('#redoBtn'); check(seq().startsWith('NNCGT'), 'Redo button');
      await load(FASTA); await asked(); await go(2); await key('Escape'); tick('#overwriteBox', true); await type('T');
      check(seq().startsWith('TCGT') || seq().startsWith('ATGT'), 'Overwrite replaces instead of inserting', seq());
      check(status().includes('20 characters') && status().includes('overwrite'), 'Overwrite keeps the length', status());
      await key('Insert'); check(!$('#overwriteBox').checked, 'Insert key switches Overwrite off');
      const before = seq(); await type('>'); check(seq() === before && message().includes("cannot contain '>'"), '">" is refused in a FASTA sequence', message());
      await key('Enter'); check(seq() === before, 'Enter does nothing in FASTA');
      await load(FASTA); await go(1); await key('Escape'); await clip('paste', 'TT\nTT\r\n');
      check(seq().startsWith('TTTTACGT') && message() === 'Pasted 4 characters.', 'paste removes line breaks in FASTA', message());
      await load(FASTA); await go(1); $('#sink').setSelectionRange(0, 1); document.execCommand('delete'); await wait(60);
      check(seq().startsWith('CGTA') && status().includes('19 characters'), 'text removed by the web view (as Cut does) leaves the sequence', seq());
      await load('ab\ncd\n'); await go(2); await key('Escape'); await key('Enter'); await type('>');
      check(status().startsWith('5 characters') && all('#layer .row').length >= 3, 'plain text: Enter starts a line and ">" is allowed', status());

      section('Insert, Replace, Edit across sequences');
      await load(FASTA); set('#insertText', 'NNN'); set('#insertPos', '3'); await click('#insertBtn');
      check(seq().startsWith('ACNNNGT') && message() === 'Inserted 3 characters before position 3.', 'Insert before a position', message());
      set('#rangeFrom', '3'); set('#rangeTo', '5'); set('#rangeText', 'T'); await click('#rangeBtn');
      check(seq().startsWith('ACTGT'), 'Replace positions 3 to 5', seq());
      set('#rangeFrom', '3'); set('#rangeTo', '3'); set('#rangeText', ''); await click('#rangeBtn');
      check(seq() === 'ACGTACGTACGGGTTTCCCA', 'empty replacement deletes', seq());
      await click('#batchBtn'); check(shown('#batchOverlay') && all('#batchList input').length === 3, 'Edit across sequences lists 3 sequences');
      await click('#batchPickAll'); set('#batchPos', '5'); set('#batchText', 'xy'); await wait(30);
      check($('#batchMessage').textContent === 'Will change position 5 in 2 sequences. 1 sequence too short and will be skipped.', 'it says what will change', $('#batchMessage').textContent);
      await click('#batchApply');
      const first = seq(); set('#recordSelect', '1'); await wait(40);
      check(first.startsWith('ACGTxyCG') && seq() === 'TTTTxyCGT', 'it changes both sequences', [first, seq()]);
      await click('#undoBtn'); set('#recordSelect', '1'); await wait(40); check(seq() === 'TTTTACGT', 'one Undo reverts both', seq());

      section('Saving (files written by the app)');
      await load(FASTA); set('#saveWidth', '10'); let name = await save('#saveTxt');
      check(name === 'pasted_text_edited.txt', 'Save as .txt suggests a name', name);
      check(await textOf('out/' + name) === '>one first record\nACGTACGTAC\nGGGTTTCCCA\n>two second\nTTTTACGT\n>three a header longer than twenty characters\nAC\n', 'Save as .txt is byte-exact, wrapped at 10');
      set('#saveWidth', '60'); name = await save('#saveFasta');
      check(await textOf('out/' + name) === '>one first record\nACGTACGTACGGGTTTCCCA\n>two second\nTTTTACGT\n>three a header longer than twenty characters\nAC\n', 'Save as .fasta is byte-exact, wrapped at 60');
      await load('ACGT\nGG é µ'); name = await save('#saveTxt');
      check(await textOf('out/' + name) === 'ACGT\nGG é µ\n', 'plain text saved as it is, non-ASCII intact, over an existing file', await textOf('out/' + name));
      set('#fastaHeader', 'my seq'); name = await save('#saveFasta');
      check((await textOf('out/' + name)).startsWith('>my seq\nACGTGG'), 'FASTA header box is used', await textOf('out/' + name));
      await dialogs(true, true); $('#message').textContent = '-'; await click('#saveTxt'); await wait(250);
      check(message() === '-', 'cancelling the Save dialog saves nothing and says nothing', message());
      await dialogs(true);

      section('Header prefix');
      check($('#prefixInput').value === '>', 'default is ">"');
      await openInput('sample/header-prefix/samples/10_at_prefix.txt');
      check(!shown('#recordWrap'), '"@" file opens as plain text with ">"');
      set('#prefixInput', '@'); await wait(100);
      check(all('#recordSelect option').length === 2 && $('#layer .row').textContent.startsWith('@read1'), 'with "@": 2 records', message());
      check((await textOf('out/' + await save('#saveTxt'))).startsWith('@read1'), 'Save as .txt keeps "@"');
      check((await textOf('out/' + await save('#saveFasta'))).startsWith('>read1'), 'Save as .fasta writes ">"');
      await go(1); await type('@'); check(message().includes("cannot contain '@'"), '"@" refused in a sequence', message());
      await type('N'); await asked(); await dialogs(false); set('#prefixInput', ';'); await wait(200);
      check((await asked()).length === 1 && $('#prefixInput').value === '@' && status().includes('edited'), 'changing it over edits asks; Cancel keeps "@" and the edits');
      await dialogs(true); set('#prefixInput', ''); await wait(200);
      check($('#prefixInput').value === '>', 'empty goes back to ">"');

      section('File check');
      for (const [f, want] of [['01_lf.fasta', 'no unexpected markings found'], ['02_crlf.fasta', 'Windows line endings (\\r\\n): 29'],
        ['03_cr_oldmac.fasta', 'Old Mac line endings (lone \\r): 29'], ['04_mixed.fasta', 'Windows line endings (\\r\\n): 10'],
        ['05_bom_crlf.fasta', 'Byte-order mark at the start of the file: 1'], ['06_crlf_plain.txt', 'Windows line endings (\\r\\n): 3'],
        ['07_bom_only_lf.fasta', 'Byte-order mark at the start of the file: 1'], ['08_empty.txt', 'no unexpected markings found']]) {
        await openInput('sample/line-endings/samples/' + f);
        const said = bar();
        let ok = shown('#checkBar') && said.includes(want);
        if (!want.startsWith('no ')) {
          await click('#checkFixAll');
          const saved = await save('#checkSave');
          let expect = (await textOf('sample/line-endings/samples/' + f)).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
          if (!expect.endsWith('\n')) expect += '\n';
          ok = ok && saved === f && await textOf('out/' + saved) === expect && bar().includes('and saved');
        }
        check(ok, f + ': ' + want + (want.startsWith('no ') ? '' : '; Fix all and Save cleaned file are byte-exact'), said);
      }
      await openInput('sample/file-check/samples/13_messy.fasta');
      check(bar().includes('17 unexpected markings found'), 'messy file: 17 markings', bar());
      await click('#checkReview'); check(shown('#checkOverlay') && all('#checkList details').length === 11, 'Review lists 11 kinds');
      const kind = k => $('#checkList input[data-kind="' + k + '"]').closest('details');
      check(/Line 2, column 10.*record 1.*position 10.*U\+200B/.test(kind('zerowidth').querySelector('li').textContent), 'marking shows line, column, record and position');
      await click(kind('zerowidth').querySelector('button.show'));
      check(!shown('#checkOverlay') && status().includes('from position 10'), 'Show selects it in the sequence', status());
      await click('#checkReview'); await click('#checkList input[data-kind="crlf"]'); await click('#checkFixSel');
      check(bar().includes('14 unexpected markings'), 'Fix selected: one kind (3) fixed', bar());
      await click('#checkReview'); await click(kind('nonascii').querySelectorAll('input.pick')[1]); await click('#checkFixSel');
      check(bar().includes('13 unexpected markings'), 'Fix selected: one single marking fixed', bar());
      await click('#checkUndo'); await click('#checkUndo'); check(bar().includes('17 unexpected'), 'Undo fix twice goes back to 17', bar());
      await click('#checkFixAll'); name = await save('#checkSave');
      check(await textOf('out/' + name) === '>chr1 sample one\nACGTACGTAC\nGGCCTTA\n>chr2 quoted\nTTGGAA\nCCAA\n', 'messy file cleaned byte-exact');
      await openInput('sample/file-check/samples/14_plain_nbsp.txt'); await go(1); await type('X'); await asked();
      await dialogs(false); await click('#checkFixAll'); await wait(150);
      check((await asked())[0].includes('are lost') && !bar().includes('no unexpected'), 'Fix all over edits asks; Cancel changes nothing');
      await dialogs(true); await click('#checkFixAll'); await wait(150); check(bar().includes('no unexpected'), 'OK fixes');
      await go(1); await type('X'); await asked(); await dialogs(false); $('#message').textContent = '-'; await click('#checkSave'); await wait(150);
      check((await asked())[0].includes('without your other edits') && message() === '-', 'Save cleaned file over edits asks; Cancel saves nothing');
      await dialogs(true);

      section('Large file (2.7 MB, 60,000 Windows line endings)');
      await click('#closeBtn'); await wait(100);
      const many = (60000).toLocaleString();   // written the way this system writes numbers
      let t0 = performance.now(); await openInput('out/large_crlf.fasta'); await until(() => bar().includes(many), 8000);
      check(bar().includes(many), `opens and checks (${Math.round(performance.now() - t0)} ms)`, bar());
      t0 = performance.now(); await click('#checkFixAll'); check(bar().includes('no unexpected'), `Fix all (${Math.round(performance.now() - t0)} ms)`);
      const original = await textOf('out/large_crlf.fasta');
      t0 = performance.now(); name = await save('#checkSave');
      check(await textOf('out/' + name) === original.replace(/\r\n/g, '\n'), `saved copy byte-exact (${Math.round(performance.now() - t0)} ms)`);
      await load('ACGT'.repeat(5000)); $('#view').scrollTop = $('#view').scrollHeight; await wait(150);
      check(all('#layer .ruler').pop().textContent.trim().endsWith('20000'), 'scrolling to the end draws the last row (position 20,000)');
      await go(10000); check(message().startsWith('Position 10000 is "T"') && $('#view').scrollTop > 0, 'Go scrolls to position 10,000');

      section('Files opened from outside, menu and windows');
      await click('#closeBtn'); await wait(100);
      await call('selftest_open', { paths: ['sample/line-endings/samples/07_bom_only_lf.fasta'] }); await until(() => message().includes('07_bom'));
      check(message().includes('07_bom_only_lf.fasta') && bar().includes('Byte-order mark'), 'opened file goes to the active window, byte-order mark seen', message());
      await go(1); await type('N'); await asked(); await dialogs(false);
      await call('selftest_open', { paths: ['sample/line-endings/samples/01_lf.fasta'] }); await wait(400);
      check((await asked()).length === 1 && status().includes('edited'), 'over unsaved edits it asks; Cancel keeps them');
      await dialogs(true);
      await call('selftest_open', { paths: ['sample/nothing.fasta'] }); await until(() => message().includes('Could not open'));
      check(message().startsWith('Could not open nothing.fasta'), 'a file that cannot be read is reported', message());
      await call('selftest_open', { paths: ['sample/line-endings/samples/01_lf.fasta', 'sample/file-check/samples/13_messy.fasta'] });
      const second = await until(async () => { try { return await textOf('out/seq-2.txt'); } catch (e) { return ''; } }, 6000);
      check(message().includes('01_lf.fasta') && second.includes('13_messy.fasta'), 'two files: the second gets its own window', second);
      await call('selftest_menu', { id: 'new-window' });
      const third = await until(async () => { try { return await textOf('out/seq-3.txt'); } catch (e) { return ''; } }, 6000);
      check(third.startsWith('Nothing loaded yet.'), 'New Window opens an empty window', third);
      const windows = () => call('selftest_windows');
      await call('selftest_menu', { id: 'close-file' }); await until(async () => (await windows()).length === 2);
      check((await windows()).length === 2, 'Close File in an empty window closes that window', await windows());
      await window.__TAURI__.core.invoke('selftest_focus'); await wait(400);
      await call('selftest_menu', { id: 'close-file' }); await wait(300);
      check((await windows()).length === 2 && shown('#empty'), 'Close File with a file open closes the file, not the window', [await windows(), message()]);

      section('Errors');
      check(errors.length === 0, 'no page errors, failed promises or policy violations', errors);
    } catch (e) {
      failures++;
      lines.push('FAIL stopped in "' + area + '": ' + e.message + ' ' + (e.stack || ''));
    }
    const passed = lines.filter(l => l.startsWith('PASS')).length;
    lines.push('', `${passed} passed, ${failures} failed`);
    await call('selftest_report', { name: 'report.txt', lines: lines, done: true });
  }
})();
