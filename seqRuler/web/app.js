/* SeqRuler user interface: drawing, selection, editing, search, position lookup and saving. */
(function () {
  'use strict';

  const C = window.SeqRulerCore;
  const N = window.SeqRulerNative;   // save, confirm and file-open hooks of the shell (native.js)
  const ROW_H = 36;          // height of one display row in px (ruler line + sequence line); keep in sync with styles.css
  const OVERSCAN = 6;        // extra rows drawn above and below the visible area
  const MAX_HISTORY = 100;
  const MIN_WIDTH = 10;
  const MAX_WIDTH = 1000;

  const $ = id => document.getElementById(id);
  const ui = {
    view: $('view'),
    canvas: $('canvas'),
    layer: $('layer'),
    sink: $('sink'),
    empty: $('empty'),
    openBtn: $('openBtn'),
    fileInput: $('fileInput'),
    pasteBox: $('pasteBox'),
    pasteText: $('pasteText'),
    loadPaste: $('loadPaste'),
    recordWrap: $('recordWrap'),
    recordSelect: $('recordSelect'),
    posInput: $('posInput'),
    posGo: $('posGo'),
    wrapWidth: $('wrapWidth'),
    fitBox: $('fitBox'),
    overwriteBox: $('overwriteBox'),
    undoBtn: $('undoBtn'),
    redoBtn: $('redoBtn'),
    searchInput: $('searchInput'),
    caseBox: $('caseBox'),
    findPrev: $('findPrev'),
    findNext: $('findNext'),
    matchInfo: $('matchInfo'),
    insertText: $('insertText'),
    insertPos: $('insertPos'),
    insertBtn: $('insertBtn'),
    rangeFrom: $('rangeFrom'),
    rangeTo: $('rangeTo'),
    rangeText: $('rangeText'),
    rangeBtn: $('rangeBtn'),
    saveWidth: $('saveWidth'),
    fastaHeaderWrap: $('fastaHeaderWrap'),
    fastaHeader: $('fastaHeader'),
    saveTxt: $('saveTxt'),
    saveFasta: $('saveFasta'),
    closeBtn: $('closeBtn'),
    batchBtn: $('batchBtn'),
    batchOverlay: $('batchOverlay'),
    batchTitle: $('batchTitle'),
    batchPos: $('batchPos'),
    batchText: $('batchText'),
    batchPicks: $('batchPicks'),
    batchList: $('batchList'),
    batchPickAll: $('batchPickAll'),
    batchPickNone: $('batchPickNone'),
    batchMessage: $('batchMessage'),
    batchCancel: $('batchCancel'),
    batchApply: $('batchApply'),
    batchSearch: $('batchSearch'),
    batchSearchCount: $('batchSearchCount'),
    batchSearchGo: $('batchSearchGo'),
    batchSearchAll: $('batchSearchAll'),
    revBtn: $('revBtn'),
    compBtn: $('compBtn'),
    rcAsWrap: $('rcAsWrap'),
    rcMarkWord: $('rcMarkWord'),
    rcPicksTitle: $('rcPicksTitle'),
    rcSearch: $('rcSearch'),
    rcSearchCount: $('rcSearchCount'),
    rcSearchGo: $('rcSearchGo'),
    rcSearchAll: $('rcSearchAll'),
    rcBtn: $('rcBtn'),
    rcOverlay: $('rcOverlay'),
    rcTitle: $('rcTitle'),
    rcAs: $('rcAs'),
    rcMarkWrap: $('rcMarkWrap'),
    rcMark: $('rcMark'),
    rcPicks: $('rcPicks'),
    rcList: $('rcList'),
    rcPickAll: $('rcPickAll'),
    rcPickNone: $('rcPickNone'),
    rcMessage: $('rcMessage'),
    rcCancel: $('rcCancel'),
    rcApply: $('rcApply'),
    status: $('status'),
    message: $('message'),
    checkBar: $('checkBar'),
    checkText: $('checkText'),
    checkReview: $('checkReview'),
    checkFixAll: $('checkFixAll'),
    checkUndo: $('checkUndo'),
    checkSave: $('checkSave'),
    checkOverlay: $('checkOverlay'),
    checkSummary: $('checkSummary'),
    checkList: $('checkList'),
    checkMessage: $('checkMessage'),
    checkPickAll: $('checkPickAll'),
    checkPickNone: $('checkPickNone'),
    checkClose: $('checkClose'),
    checkFixSel: $('checkFixSel'),
    prefixInput: $('prefixInput')
  };

  const state = {
    doc: null,
    rec: 0,
    width: 60,           // residues per display row
    fit: true,           // when true, the width follows the window
    saveWidth: 60,       // line length used when saving
    cw: 2,               // characters per residue cell: digits of the record length + 1
    caret: 0,
    anchor: null,        // other end of the selection; null when nothing is selected
    overwrite: false,
    rows: [],
    query: '',
    matches: { starts: [], ends: [] },
    cur: -1,
    posIndex: -1,
    history: [],
    future: [],
    runKind: null,
    dirty: false,
    drag: false,
    version: 0,          // changes whenever the text changes
    mirror: '',          // text kept in the hidden editor box (the selected characters)
    mirrorKey: '',
    check: null,         // file check of state.raw (SeqRulerCore.diagnose)
    picked: new Set(),   // markings ticked in the review sheet (indexes into check.items)
    rawHistory: [],      // earlier versions of state.raw, for Undo fix
    fixedCount: 0,       // markings fixed since the file was opened
    cleanUnsaved: false, // fixes made that are not saved yet
    savePending: '',     // name of the cleaned file while the Save dialog is open
    prefix: '>',         // characters that start a header line; '>' (FASTA) by default
    raw: '',             // the text as opened, so it can be read again with another header prefix
    rawName: ''
  };

  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const current = () => state.doc.records[state.rec];
  const text = () => current().text;

  function setText(t) {
    const r = current();
    state.doc.records[state.rec] = { header: r.header, text: t };
    state.version++;
  }

  function say(msg, isError) {
    ui.message.textContent = msg;
    ui.message.classList.toggle('error', Boolean(isError));
  }

  function describe(ch) {
    if (ch === '\t') return 'TAB';
    if (ch === ' ') return 'SPACE';
    return ch;
  }

  function plural(n, word) {
    return n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
  }

  function headerLabel(h) {
    if (h === null) return '(no header)';
    if (h === '') return '(empty header)';
    return h.length > 20 ? h.slice(0, 20) + '…' : h;
  }

  function clampWidth(n) {
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n));
  }

  function selection() {
    if (state.anchor === null || state.anchor === state.caret) return null;
    return { start: Math.min(state.anchor, state.caret), end: Math.max(state.anchor, state.caret) };
  }

  function rowOf(index) {
    return state.rows[C.rowAt(state.rows, index)];
  }

  // The hidden text box (ui.sink) receives keys, paste and cut. It holds the selected
  // characters, so the browser's own Copy and Cut act on the selection.
  function selectMirror() {
    if (state.mirror !== '' && document.activeElement === ui.sink) {
      ui.sink.setSelectionRange(0, state.mirror.length);
    }
  }

  function syncSink() {
    const sel = selection();
    const key = sel ? state.version + ':' + sel.start + ':' + sel.end : '';
    if (key === state.mirrorKey) return;
    state.mirrorKey = key;
    state.mirror = sel ? text().slice(sel.start, sel.end) : '';
    ui.sink.value = state.mirror;
    selectMirror();
  }

  function focusEditor() {
    if (!state.doc) return;
    ui.sink.focus({ preventScroll: true });
    selectMirror();
  }

  /* ---------- loading ---------- */

  // Runs onYes when needed is false or the user agrees. The question may be answered later
  // (native dialogs), so everything that depends on it belongs in onYes.
  function askIf(needed, message, onYes, onNo) {
    if (needed) N.confirm(message, onYes, onNo);
    else onYes();
  }

  function confirmDiscard(onYes, onNo) {
    askIf(Boolean(state.doc && state.dirty), 'Discard your unsaved changes?', onYes, onNo);
  }

  /* ---------- file check: unexpected markings ---------- */

  const KIND = {};
  C.MARK_KINDS.forEach(k => { KIND[k.id] = k; });
  const SHOW_MAX = 200;   // occurrences listed per kind in the review sheet

  function itemsOfKind(id) {
    const out = [];
    state.check.items.forEach((it, i) => { if (it.kind === id) out.push(i); });
    return out;
  }

  function kindCounts() {
    const counts = new Map();
    state.check.items.forEach(it => counts.set(it.kind, (counts.get(it.kind) || 0) + 1));
    return C.MARK_KINDS.filter(k => counts.has(k.id)).map(k => ({ kind: k, n: counts.get(k.id) }));
  }

  function runCheck() {
    state.check = C.diagnose(state.raw, state.prefix);
    state.picked = new Set();
    renderCheckBar();
  }

  // The bar under the toolbar always says what the check found, so a clean file is visibly clean.
  function renderCheckBar() {
    if (!state.doc || !state.check) {
      ui.checkBar.classList.add('hidden');
      return;
    }
    const n = state.check.items.length;
    const fixed = state.fixedCount
      ? ` ${plural(state.fixedCount, 'marking')} fixed` + (state.cleanUnsaved ? ' (not saved yet).' : ', and saved.')
      : '';
    let html;
    if (n === 0) {
      html = '✓ <strong>File check: no unexpected markings found.</strong> Line endings are Unix (<code>\\n</code>); ' +
        'no hidden or invisible characters.' + fixed;
    } else {
      const parts = kindCounts().map(c => `${esc(c.kind.label)}: <strong>${c.n.toLocaleString()}</strong>`);
      html = `⚠ <strong>File check: ${plural(n, 'unexpected marking')} found.</strong> ` + parts.join(' · ') + '.' + fixed;
    }
    ui.checkText.innerHTML = html;
    ui.checkBar.classList.toggle('ok', n === 0);
    ui.checkBar.classList.remove('hidden');
    ui.checkReview.classList.toggle('hidden', n === 0);
    ui.checkFixAll.classList.toggle('hidden', n === 0);
    ui.checkUndo.classList.toggle('hidden', state.rawHistory.length === 0);
    ui.checkSave.classList.toggle('hidden', !state.cleanUnsaved);
  }

  // The marking as it sits in its line: a few characters either side, with the marking highlighted.
  function contextHtml(it) {
    const s = state.raw;
    const ls = it.kind === 'bom' ? 0 : it.start - (it.col - 1);
    let le = ls;
    while (le < s.length && s.charCodeAt(le) !== 10 && s.charCodeAt(le) !== 13) le++;
    if (it.kind === 'blank') {
      const inner = s.slice(ls, le).replace(/ /g, '·').replace(/\t/g, '→');
      return '<mark>' + esc(inner || '(empty line)') + '</mark>';
    }
    const a = Math.max(ls, it.start - 24);
    const b = Math.min(le, Math.max(it.end, it.start) + 24);
    const hex = ch => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    // Other invisible characters near the marking are written out too, so the context reads plainly.
    const vis = t => esc(t.replace(/[\u0000-\u0008\u000B-\u001F\u007F\u00A0\u200B-\u200D\u2060\uFEFF]/g,
      ch => (ch === '\u00A0' ? '[NBSP]' : '[' + hex(ch) + ']')));
    const raw = s.slice(it.start, it.end);
    let shown;
    switch (it.kind) {
      case 'crlf': shown = '\\r\\n'; break;
      case 'cr': shown = '\\r'; break;
      case 'bom': shown = 'BOM'; break;
      case 'nbsp': shown = 'NBSP'; break;
      case 'noeol': shown = '\\n missing'; break;
      case 'trailing':
      case 'seqspace': shown = raw.replace(/ /g, '·').replace(/\t/g, '→'); break;
      case 'nonascii': shown = raw + ' ' + hex(raw); break;
      default: shown = hex(raw);
    }
    return (a > ls ? '…' : '') + vis(s.slice(a, it.start)) + '<mark>' + esc(shown) + '</mark>' +
      vis(s.slice(Math.min(it.end, le), b)) + (b < le ? '…' : '');
  }

  function whereText(it) {
    if (!state.doc || state.doc.kind !== 'fasta') return it.idx >= 0 ? `position ${countBefore(0, it.idx) + 1}` : '';
    const r = state.doc.records[it.rec];
    if (!r) return '';
    const name = `record ${it.rec + 1} (${headerLabel(r.header).slice(0, 20)})`;
    if (it.header) return name + ', header';
    return it.idx >= 0 ? `${name}, position ${(it.idx + 1).toLocaleString()}` : name;
  }

  // Residues before text index idx in a record (line breaks are not counted).
  function countBefore(rec, idx) {
    return C.residueCount(state.doc.records[rec].text.slice(0, idx));
  }

  function openCheck() {
    if (!state.check || !state.check.items.length) return;
    ui.checkSummary.textContent = `${state.doc.name}: ${plural(state.check.items.length, 'unexpected marking')}. ` +
      'Tick the ones to fix, or tick a kind to fix all of that kind. Show jumps to the place in the sequence. ' +
      'Fixing changes only the marked characters.';
    const html = kindCounts().map(c => {
      const ids = itemsOfKind(c.kind.id);
      const rows = ids.slice(0, SHOW_MAX).map(i => {
        const it = state.check.items[i];
        return `<li><label><input type="checkbox" class="pick" data-i="${i}"> Line ${it.line.toLocaleString()}, column ${it.col}</label>` +
          `<span class="where">${esc(whereText(it))}</span><code>${contextHtml(it)}</code>` +
          `<button type="button" class="show" data-i="${i}">Show</button></li>`;
      }).join('');
      const more = ids.length > SHOW_MAX
        ? `<p class="more">Showing the first ${SHOW_MAX} of ${ids.length.toLocaleString()}. Ticking the kind above selects all ${ids.length.toLocaleString()}.</p>` : '';
      return `<details${ids.length <= 20 ? ' open' : ''}><summary><input type="checkbox" class="kindPick" data-kind="${c.kind.id}">` +
        `<strong>${esc(c.kind.label)}</strong> <span>${c.n.toLocaleString()} found</span>` +
        `<span class="fixnote">Fix: ${esc(c.kind.fix)}</span></summary>` +
        `<p class="why">${esc(c.kind.why)}</p><ol>${rows}</ol>${more}</details>`;
    }).join('');
    ui.checkList.innerHTML = html;
    syncPicks();
    ui.checkOverlay.classList.remove('hidden');
  }

  function closeCheck() {
    ui.checkOverlay.classList.add('hidden');
  }

  function syncPicks() {
    ui.checkList.querySelectorAll('input.pick').forEach(box => { box.checked = state.picked.has(Number(box.dataset.i)); });
    ui.checkList.querySelectorAll('input.kindPick').forEach(box => {
      const ids = itemsOfKind(box.dataset.kind);
      const on = ids.filter(i => state.picked.has(i)).length;
      box.checked = on > 0 && on === ids.length;
      box.indeterminate = on > 0 && on < ids.length;
    });
    const n = state.picked.size;
    ui.checkMessage.textContent = n ? `${plural(n, 'marking')} selected.` : 'Nothing selected.';
    ui.checkFixSel.disabled = n === 0;
  }

  // Selects the marking in the sequence view, or the residue just before it when it is not a residue itself.
  function showMarking(i) {
    const it = state.check.items[i];
    closeCheck();
    if (state.doc.kind === 'fasta' && it.rec !== state.rec && it.rec < state.doc.records.length) {
      ui.recordSelect.value = String(it.rec);
      ui.recordSelect.dispatchEvent(new Event('change'));
    }
    const label = `Line ${it.line.toLocaleString()}, column ${it.col}: ${KIND[it.kind].label.toLowerCase()}`;
    const moved = state.history.length ? ' (your edits may have moved it)' : '';
    const k = it.idx >= 0 ? it.idx : it.near;
    if (k >= 0 && k < text().length) {
      state.posIndex = k;
      state.anchor = k + 1;
      state.caret = k;
      state.runKind = null;
      centerOn(k);
      updateStatus();
      focusEditor();
      say(label + (it.idx >= 0 ? ' is selected' : ' comes right after the selected character') + moved + '.');
    } else {
      ui.view.scrollTop = 0;
      render();
      say(label + (it.header ? ' is in the header line' : it.kind === 'bom' ? ' is before the first character' : '') + '.');
    }
  }

  // Fixes the given markings in the text as opened and reads it again. Undo fix goes back.
  function fixMarkings(indexes) {
    if (!indexes.length) return;
    askIf(state.history.length > 0, 'Fixing reads the file again from its text as opened (with any earlier fixes), ' +
      'so the edits you made in SeqRuler are lost. Continue?', () => applyMarkingFixes(indexes));
  }

  function applyMarkingFixes(indexes) {
    const items = indexes.map(i => state.check.items[i]);
    const rec = state.rec;
    state.rawHistory.push({ raw: state.raw, fixed: state.fixedCount, unsaved: state.cleanUnsaved });
    state.fixedCount += items.length;
    state.cleanUnsaved = true;
    openText(C.applyFixes(state.raw, items), state.rawName, true);
    keepRecord(rec);
    closeCheck();
    say(`Fixed ${plural(items.length, 'marking')}. Click “Save cleaned file…” to write the file.`);
  }

  function undoFix() {
    const prev = state.rawHistory.pop();
    if (!prev) return;
    const rec = state.rec;
    state.fixedCount = prev.fixed;
    state.cleanUnsaved = prev.unsaved || state.rawHistory.length > 0;
    openText(prev.raw, state.rawName, true);
    keepRecord(rec);
    say('Last fix undone.');
  }

  function keepRecord(rec) {
    if (state.doc.kind !== 'fasta' || rec === 0 || rec >= state.doc.records.length) return;
    ui.recordSelect.value = String(rec);
    ui.recordSelect.dispatchEvent(new Event('change'));
  }

  // Saves the text as opened with the fixes, and nothing else changed (line lengths, headers, wrapping).
  function saveCleaned() {
    if (!state.doc) return;
    askIf(state.history.length > 0, 'The cleaned file is the file as opened with the fixes, without your other edits. ' +
      'To keep those edits, use Save as .txt or Save as .fasta.\n\nSave the cleaned file?', writeCleaned);
  }

  function writeCleaned() {
    const name = String(state.rawName || 'sequence.txt').split(/[\\/]/).pop();
    const filename = /\.[^.]+$/.test(name) && state.rawName !== 'pasted text' ? name : C.baseName(name) + '.txt';
    state.savePending = filename;
    N.save(filename, state.raw);
  }

  function cleanedSaved(filename) {
    state.savePending = '';
    state.cleanUnsaved = false;
    if (!state.history.length) state.dirty = false;
    renderCheckBar();
    updateStatus();
    say(`Saved the cleaned file as ${filename}.`);
  }

  // keep: the same file read again (after a fix or a new header prefix), so the fix history stays.
  function openText(raw, name, keep) {
    if (!keep) {
      state.rawHistory = [];
      state.fixedCount = 0;
      state.cleanUnsaved = false;
      state.savePending = '';
    }
    state.raw = raw;
    state.rawName = name;
    state.doc = C.parseDocument(raw, name, state.prefix);
    state.rec = 0;
    state.caret = 0;
    state.anchor = null;
    state.posIndex = -1;
    state.history = [];
    state.future = [];
    state.runKind = null;
    state.dirty = state.cleanUnsaved;
    state.version++;
    state.mirror = '';
    state.mirrorKey = '';
    ui.sink.value = '';
    ui.empty.classList.add('hidden');
    runCheck();
    ui.pasteBox.open = false;
    ui.recordWrap.classList.toggle('hidden', state.doc.kind !== 'fasta');
    ui.fastaHeaderWrap.classList.toggle('hidden', state.doc.kind !== 'text');
    fillRecordSelect();
    ui.view.scrollTop = 0;
    relayout();
    focusEditor();
    const n = state.doc.records.length;
    const fasta = state.prefix === '>';
    say(state.doc.kind === 'fasta'
      ? `Opened ${state.doc.name}: ${n} ${fasta ? 'FASTA ' : ''}record${n === 1 ? '' : 's'}${fasta ? '' : ` (header lines start with "${state.prefix}")`}.`
      : `Opened ${state.doc.name}` + (fasta ? '.' : `. No line starts with "${state.prefix}", so it is shown as plain text.`));
  }

  function openFile(file) {
    confirmDiscard(() => readFile(file));
  }

  function readFile(file) {
    const reader = new FileReader();
    // Read the bytes and decode them here, keeping any byte-order mark (readAsText drops it unseen),
    // so that the file check can report it.
    reader.onload = () => openText(new TextDecoder('utf-8', { ignoreBOM: true }).decode(reader.result), file.name);
    reader.onerror = () => say(`Could not read ${file.name}.`, true);
    reader.readAsArrayBuffer(file);
  }

  // Empties the window and returns to the start screen, so a new file can be opened or pasted.
  // report, when given, gets 'empty' (no file was open), 'closed', or 'kept' (the user kept the changes).
  function closeFile(report) {
    const tell = report || (() => {});
    if (!state.doc) return tell('empty');
    confirmDiscard(() => { emptyWindow(); tell('closed'); }, () => tell('kept'));
  }

  function emptyWindow() {
    state.doc = null;
    state.raw = '';
    state.rawName = '';
    state.check = null;
    state.rawHistory = [];
    state.fixedCount = 0;
    state.cleanUnsaved = false;
    state.savePending = '';
    renderCheckBar();
    closeCheck();
    ui.batchOverlay.classList.add('hidden');
    ui.rcOverlay.classList.add('hidden');
    state.rec = 0;
    state.caret = 0;
    state.anchor = null;
    state.posIndex = -1;
    state.history = [];
    state.future = [];
    state.runKind = null;
    state.dirty = false;
    state.rows = [];
    state.matches = { starts: [], ends: [] };
    state.cur = -1;
    state.version++;
    state.mirror = '';
    state.mirrorKey = '';
    ui.sink.value = '';
    ui.recordSelect.innerHTML = '';
    ui.pasteText.value = '';
    ui.pasteBox.open = true;
    ui.empty.classList.remove('hidden');
    ui.recordWrap.classList.add('hidden');
    ui.fastaHeaderWrap.classList.add('hidden');
    render();
    updateStatus();
    say('Closed. Open a file or paste text to start a new one.');
  }

  function fillRecordSelect() {
    ui.recordSelect.innerHTML = '';
    state.doc.records.forEach((r, i) => {
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = (i + 1) + '. ' + headerLabel(r.header);
      ui.recordSelect.appendChild(option);
    });
    ui.recordSelect.value = String(state.rec);
  }

  /* ---------- layout and drawing ---------- */

  let probe = null;

  // The number of residues per row that fills the view at the current cell width.
  function fitWidth() {
    if (!probe) {
      probe = document.createElement('span');
      probe.className = 'probe';
      probe.textContent = '0000000000';
      ui.view.appendChild(probe);
    }
    const chPx = probe.getBoundingClientRect().width / 10;
    const room = ui.view.clientWidth - 40;
    return clampWidth(Math.floor(room / (chPx * state.cw)));
  }

  function relayout() {
    const total = C.residueCount(text());
    state.cw = C.numberWidth(total) + 1;
    ui.layer.style.setProperty('--cw', String(state.cw));
    if (state.fit) {
      state.width = fitWidth();
      ui.wrapWidth.value = String(state.width);
    }
    state.rows = C.buildRows(current(), state.width);
    if (state.caret > text().length) state.caret = text().length;
    if (state.anchor !== null && state.anchor > text().length) state.anchor = text().length;
    refreshMatches(false);
    render();
    updateStatus();
  }

  // Keeps the current match unless resetToCaret is set or it no longer exists.
  function refreshMatches(resetToCaret) {
    const m = state.query
      ? C.findMatches(text(), state.query, ui.caseBox.checked)
      : { starts: [], ends: [] };
    state.matches = m;
    const n = m.starts.length;
    if (n === 0) {
      state.cur = -1;
    } else if (resetToCaret || state.cur < 0 || state.cur >= n) {
      const k = C.lowerBound(m.starts, state.caret);
      state.cur = k < n ? k : 0;
    }
  }

  let frame = 0;
  function scheduleRender() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        render();
      });
    }
  }

  // Draws only the rows near the visible part of the view, so long sequences stay fast.
  function render() {
    if (!state.doc) {
      ui.canvas.style.height = '0px';
      ui.layer.innerHTML = '';
      return;
    }
    const rows = state.rows;
    const view = ui.view;
    const first = Math.max(0, Math.floor(view.scrollTop / ROW_H) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((view.scrollTop + view.clientHeight) / ROW_H) + OVERSCAN);
    const caretRow = C.rowAt(rows, state.caret);
    const sel = selection();
    let html = '';
    for (let r = first; r < last; r++) html += rowHtml(r, caretRow, sel);
    ui.canvas.style.height = rows.length * ROW_H + 'px';
    ui.layer.style.top = first * ROW_H + 'px';
    ui.layer.innerHTML = html;
    syncSink();
  }

  function cellText(ch) {
    const code = ch.charCodeAt(0);
    if (ch === '\t') return '→';
    if (code < 32 || code === 127) return '·';
    return esc(ch);
  }

  // 0 = plain, 1 = search hit, 2 = current search hit, for each residue in [a, b).
  function markRow(a, b) {
    const marks = new Uint8Array(Math.max(0, b - a));
    const m = state.matches;
    const n = m.starts.length;
    for (let k = C.lowerBound(m.ends, a + 1); k < n && m.starts[k] < b; k++) {
      const v = k === state.cur ? 2 : 1;
      const from = Math.max(m.starts[k], a);
      const to = Math.min(m.ends[k], b);
      for (let i = from; i < to; i++) {
        if (marks[i - a] < v) marks[i - a] = v;
      }
    }
    return marks;
  }

  function rowHtml(index, caretRow, sel) {
    const row = state.rows[index];
    if (row.type === 'header') {
      return '<div class="row hdr">' + esc(state.doc.prefix + current().header) + '</div>';
    }
    const t = text();
    const marks = markRow(row.a, row.b);
    const here = index === caretRow;
    let cells = '';
    for (let i = row.a; i < row.b; i++) {
      const code = t.charCodeAt(i);
      let cls = 'c';
      const m = marks[i - row.a];
      if (m === 1) cls += ' hit';
      else if (m === 2) cls += ' cur';
      if (sel && i >= sel.start && i < sel.end) cls += ' sel';
      if (i === state.posIndex) cls += ' pos';
      if (code < 32 || code === 127) cls += ' ctl';
      if (here && i === state.caret) cls += ' caret';
      cells += '<span class="' + cls + '" data-i="' + i + '">' + cellText(t.charAt(i)) + '</span>';
    }
    let eol = '';
    if (here && state.caret >= row.b) {
      eol = '<span class="eol caret' + (row.a === row.b ? ' start' : '') + '"></span>';
    }
    return '<div class="row" data-row="' + index + '">' +
      '<div class="ruler">' + esc(C.rulerText(row, state.cw - 1)) + '</div>' +
      '<div class="seq" data-row="' + index + '">' + cells + eol + '</div></div>';
  }

  function revealCaret() {
    if (!state.doc) return;
    const top = C.rowAt(state.rows, state.caret) * ROW_H;
    const view = ui.view;
    if (top < view.scrollTop) view.scrollTop = top;
    else if (top + ROW_H > view.scrollTop + view.clientHeight) view.scrollTop = top + ROW_H - view.clientHeight;
    render();
  }

  function centerOn(index) {
    const row = C.rowAt(state.rows, index);
    ui.view.scrollTop = Math.max(0, row * ROW_H - (ui.view.clientHeight - ROW_H) / 2);
    render();
  }

  /* ---------- cursor and selection ---------- */

  function navigate(to, extend) {
    if (extend) {
      if (state.anchor === null) state.anchor = state.caret;
    } else {
      state.anchor = null;
    }
    state.caret = Math.max(0, Math.min(text().length, to));
    state.runKind = null;
    revealCaret();
    updateStatus();
  }

  function pageRows() {
    return Math.max(1, Math.floor(ui.view.clientHeight / ROW_H) - 1);
  }

  function moveRows(n, extend) {
    const rows = state.rows;
    const r = C.rowAt(rows, state.caret);
    const first = rows[0].type === 'header' ? 1 : 0;
    const t = Math.max(first, Math.min(rows.length - 1, r + n));
    if (t === r) return;
    const col = state.caret - rows[r].a;
    navigate(Math.min(rows[t].a + col, rows[t].b), extend);
  }

  function selectAll() {
    state.anchor = 0;
    state.caret = text().length;
    state.runKind = null;
    render();
    updateStatus();
  }

  // Index of the character under a point in a row: the nearest gap between two residues.
  function indexAtPoint(rowEl, clientX) {
    const row = state.rows[Number(rowEl.dataset.row)];
    const len = row.b - row.a;
    const first = rowEl.querySelector('.c');
    if (len === 0 || !first) return row.a;
    const box = first.getBoundingClientRect();
    const k = Math.max(0, Math.min(len, Math.floor((clientX - box.left) / box.width + 0.5)));
    return row.a + k;
  }

  /* ---------- editing and undo ---------- */

  function snapshot() {
    return { records: state.doc.records.slice(), rec: state.rec, caret: state.caret };
  }

  // Typing or deleting one character after another is one undo step; other edits get their own.
  function beginEdit(kind) {
    if (kind === null || state.runKind !== kind) {
      state.history.push(snapshot());
      if (state.history.length > MAX_HISTORY) state.history.shift();
    }
    state.runKind = kind;
    state.future = [];
  }

  function finishEdit() {
    state.dirty = true;
    state.posIndex = -1;
    relayout();
    revealCaret();
  }

  // Replaces the selected characters with s, or inserts s at the cursor when nothing is selected.
  function replaceSelection(s) {
    const sel = selection();
    const start = sel ? sel.start : state.caret;
    const end = sel ? sel.end : state.caret;
    const t = text();
    setText(t.slice(0, start) + s + t.slice(end));
    state.caret = start + s.length;
    state.anchor = null;
  }

  // A sequence under a header cannot hold the header prefix: at the start of a line it would
  // read as a new header. '>' is refused too, because Save as .fasta writes '>' headers.
  function greaterRefused(s) {
    if (state.doc.kind !== 'fasta') return '';
    if (s.indexOf(state.doc.prefix) !== -1) return state.doc.prefix;
    return s.indexOf('>') !== -1 ? '>' : '';
  }

  function greaterMessage(p) {
    return `A sequence cannot contain '${p}' (it would start a header line). Nothing was changed.`;
  }

  function refusesGreater(s) {
    const p = greaterRefused(s);
    if (!p) return false;
    say(greaterMessage(p), true);
    return true;
  }

  function typeText(s) {
    if (refusesGreater(s)) return;
    beginEdit(selection() ? null : 'type');
    const t = text();
    const c = state.caret;
    if (state.overwrite && !selection() && c < t.length && t.charAt(c) !== '\n') {
      setText(t.slice(0, c) + s + t.slice(c + 1));
      state.caret = c + s.length;
      state.anchor = null;
    } else {
      replaceSelection(s);
    }
    finishEdit();
  }

  function deleteKey(backward) {
    const t = text();
    const sel = selection();
    let start;
    let end;
    if (sel) {
      start = sel.start;
      end = sel.end;
    } else if (backward) {
      if (state.caret === 0) return;
      start = state.caret - 1;
      end = state.caret;
    } else {
      if (state.caret >= t.length) return;
      start = state.caret;
      end = state.caret + 1;
    }
    beginEdit(sel ? null : 'delete');
    setText(t.slice(0, start) + t.slice(end));
    state.caret = start;
    state.anchor = null;
    finishEdit();
  }

  function pasteText(raw) {
    let s = raw.replace(/\r\n?/g, '\n');
    if (state.doc.kind === 'fasta') s = s.replace(/\n/g, '');
    if (s === '' || refusesGreater(s)) return;
    beginEdit(null);
    replaceSelection(s);
    finishEdit();
    say(`Pasted ${plural(s.replace(/\n/g, '').length, 'character')}.`);
  }

  function undo() {
    if (!state.doc) return;
    if (state.history.length === 0) return say('Nothing to undo.');
    state.future.push(snapshot());
    restore(state.history.pop());
    say('Undone.');
  }

  function redo() {
    if (!state.doc) return;
    if (state.future.length === 0) return say('Nothing to redo.');
    state.history.push(snapshot());
    restore(state.future.pop());
    say('Redone.');
  }

  function restore(snap) {
    state.doc.records = snap.records;
    state.version++;
    state.rec = snap.rec;
    state.caret = snap.caret;
    state.anchor = null;
    state.runKind = null;
    state.posIndex = -1;
    state.dirty = true;
    fillRecordSelect();
    relayout();
    revealCaret();
    focusEditor();
  }

  function insertFromBox() {
    if (!state.doc) return;
    const s = ui.insertText.value.replace(/[\r\n]/g, '');
    if (s === '') return say('Type the characters to insert.', true);
    if (refusesGreater(s)) return;
    const total = C.residueCount(text());
    const raw = ui.insertPos.value.trim();
    let index = state.caret;
    let n = C.positionAt(state.rows, state.caret);
    if (raw !== '') {
      n = parseInt(raw, 10);
      if (!(n >= 1 && n <= total + 1)) return say(`Type a position from 1 to ${(total + 1).toLocaleString()}.`, true);
      index = n === total + 1 ? text().length : C.indexOfPosition(state.rows, n);
    }
    beginEdit(null);
    const t = text();
    setText(t.slice(0, index) + s + t.slice(index));
    state.caret = index + s.length;
    state.anchor = null;
    finishEdit();
    say(`Inserted ${plural(s.length, 'character')} before position ${n}.`);
    focusEditor();
  }

  // Replaces residues from position `from` to `to` (both included) with the typed text.
  // An empty text deletes them. Line breaks inside the range are kept.
  function replaceRange() {
    if (!state.doc) return;
    const total = C.residueCount(text());
    if (total === 0) return say('This record is empty.', true);
    const from = parseInt(ui.rangeFrom.value, 10);
    const to = parseInt(ui.rangeTo.value, 10);
    if (!(from >= 1 && from <= total)) return say(`Type a start position from 1 to ${total.toLocaleString()}.`, true);
    if (!(to >= from && to <= total)) return say(`Type an end position from ${from} to ${total.toLocaleString()}.`, true);
    const s = ui.rangeText.value.replace(/[\r\n]/g, '');
    if (refusesGreater(s)) return;
    const start = C.indexOfPosition(state.rows, from);
    const end = C.indexOfPosition(state.rows, to) + 1;
    const t = text();
    const kept = t.slice(start, end).replace(/[^\n]/g, '');
    beginEdit(null);
    setText(t.slice(0, start) + s + kept + t.slice(end));
    state.caret = start + s.length;
    state.anchor = null;
    finishEdit();
    say(s === ''
      ? `Deleted positions ${from} to ${to}.`
      : `Replaced positions ${from} to ${to} with ${plural(s.length, 'character')}.`);
    focusEditor();
  }

  /* ---------- sequence lists with a header search (Edit across sequences, Reverse / Complement) ---------- */

  function listHeader(h) {
    if (h === null) return '(no header)';
    if (h === '') return '(empty header)';
    return h.length > 60 ? h.slice(0, 60) + '…' : h;
  }

  // Fills a list with one checkbox per record. info(i) may return { disabled, kind, warn } to
  // grey a record out or show what it looks like beside it.
  function fillPickList(list, checked, info) {
    list.innerHTML = '';
    state.doc.records.forEach((r, i) => {
      const extra = info ? info(i) : {};
      const label = document.createElement('label');
      label.dataset.header = r.header === null ? '' : r.header;
      label.dataset.shown = listHeader(r.header);
      if (r.header) label.title = r.header;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = String(i);
      box.disabled = Boolean(extra.disabled);
      box.checked = checked.has(i) && !box.disabled;
      label.classList.toggle('off', box.disabled);
      label.appendChild(box);
      label.appendChild(document.createTextNode(` ${i + 1}. `));
      const hdr = document.createElement('span');
      hdr.className = 'hdr';
      hdr.textContent = listHeader(r.header);
      label.appendChild(hdr);
      label.appendChild(document.createTextNode(`  (${plural(C.residueCount(r.text), 'residue')})`));
      if (extra.kind) {
        const kind = document.createElement('span');
        kind.className = 'kind' + (extra.warn ? ' warn' : '');
        kind.textContent = extra.kind;
        label.appendChild(kind);
      }
      list.appendChild(label);
    });
  }

  // Header search above a list. Typing shows the number of matching headers beside the box;
  // Show matches (or Enter) shows only those sequences, with the match highlighted; Show all
  // brings the others back. While a search is shown, Select all and Clear act on the shown ones.
  function makeHeaderSearch(p) {
    let shown = false;
    const labels = () => [...p.list.querySelectorAll('label')];
    const query = () => p.input.value.trim().toLowerCase();
    const matching = q => labels().filter(l => l.dataset.header.toLowerCase().includes(q));

    function count() {
      const q = query();
      p.count.classList.toggle('hidden', q === '');
      if (q === '') return;
      const n = matching(q).length;
      p.count.textContent = n === 0 ? 'No matches' : `${n.toLocaleString()} ${n === 1 ? 'match' : 'matches'}`;
      p.count.classList.toggle('none', n === 0);
    }

    function highlight(label, q) {
      const hdr = label.querySelector('.hdr');
      const t = label.dataset.shown;
      const at = q ? t.toLowerCase().indexOf(q) : -1;
      hdr.innerHTML = at === -1 ? esc(t)
        : esc(t.slice(0, at)) + '<mark>' + esc(t.slice(at, at + q.length)) + '</mark>' + esc(t.slice(at + q.length));
    }

    function note(text) {
      let el = p.list.querySelector('.filter-note');
      if (!text) { if (el) el.remove(); return; }
      if (!el) {
        el = document.createElement('div');
        el.className = 'filter-note';
        p.list.insertBefore(el, p.list.firstChild);
      }
      el.textContent = text;
    }

    function setShown(on) {
      shown = on;
      p.all.classList.toggle('hidden', !on);
      p.pickAll.textContent = on ? 'Select shown' : 'Select all';
      p.pickNone.textContent = on ? 'Clear shown' : 'Clear';
    }

    function show() {
      const q = query();
      if (q === '') return showAll();
      const hits = new Set(matching(q));
      labels().forEach(l => {
        l.hidden = !hits.has(l);
        highlight(l, hits.has(l) ? q : '');
      });
      note(hits.size === 0
        ? `No header contains "${p.input.value.trim()}".`
        : `Showing ${hits.size.toLocaleString()} of ${labels().length.toLocaleString()} sequences whose header contains "${p.input.value.trim()}".`);
      setShown(true);
      p.changed();
    }

    function showAll() {
      labels().forEach(l => { l.hidden = false; highlight(l, ''); });
      note('');
      setShown(false);
      p.changed();
    }

    p.input.addEventListener('input', () => {
      count();
      if (shown) show();
    });
    p.input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); show(); }
    });
    p.go.addEventListener('click', show);
    p.all.addEventListener('click', () => { p.input.value = ''; count(); showAll(); });

    return {
      reset() { p.input.value = ''; count(); note(''); setShown(false); },
      // Ticks or clears the boxes that can be changed; only the shown ones while a search is shown.
      pick(on) {
        labels().forEach(l => {
          const box = l.querySelector('input');
          if (!box.disabled && !l.hidden) box.checked = on;
        });
      },
      // Checked sequences that the search hides at the moment.
      hiddenChecked() {
        return labels().filter(l => l.hidden && l.querySelector('input').checked).length;
      }
    };
  }

  function hiddenNote(search) {
    const n = search.hiddenChecked();
    return n ? ` ${plural(n, 'checked sequence')} not shown by the search ${n === 1 ? 'is' : 'are'} included.` : '';
  }

  /* ---------- one position across several sequences ---------- */

  function batchSay(msg, isError) {
    ui.batchMessage.textContent = msg;
    ui.batchMessage.classList.toggle('error', Boolean(isError));
  }

  // The records the batch edit applies to: the checked sequences, or the text itself.
  function batchTargets() {
    if (state.doc.kind !== 'fasta') return [0];
    return [...ui.batchList.querySelectorAll('input')]
      .filter(box => box.checked)
      .map(box => Number(box.value));
  }

  // Says how many sequences the edit would change, before the user applies it.
  function batchPreview() {
    const n = parseInt(ui.batchPos.value, 10);
    const targets = batchTargets();
    if (!(n >= 1)) return batchSay('Type the position to change.');
    if (targets.length === 0) return batchSay('Check at least one sequence.');
    const hit = targets.filter(i => C.indexOfResidue(state.doc.records[i].text, n) !== -1).length;
    if (hit === 0) return batchSay(`No selected sequence has a position ${n}.`);
    const where = state.doc.kind === 'fasta' ? ` in ${plural(hit, 'sequence')}` : '';
    const skipped = targets.length - hit;
    batchSay(`Will change position ${n}${where}.` +
      (skipped ? ` ${plural(skipped, 'sequence')} too short and will be skipped.` : '') + hiddenNote(batchSearch));
  }

  const batchSearch = makeHeaderSearch({
    input: ui.batchSearch, count: ui.batchSearchCount, go: ui.batchSearchGo, all: ui.batchSearchAll,
    list: ui.batchList, pickAll: ui.batchPickAll, pickNone: ui.batchPickNone, changed: () => batchPreview()
  });

  function setPicks(on) {
    batchSearch.pick(on);
    batchPreview();
  }

  function openBatch() {
    if (!state.doc) return;
    const fasta = state.doc.kind === 'fasta';
    ui.batchTitle.textContent = fasta ? 'Edit a position across sequences' : 'Edit a position in the text';
    ui.batchPicks.classList.toggle('hidden', !fasta);
    ui.batchList.innerHTML = '';
    if (fasta) fillPickList(ui.batchList, new Set([state.rec]));
    batchSearch.reset();
    ui.batchPos.value = '';
    ui.batchText.value = '';
    ui.batchOverlay.classList.remove('hidden');
    batchPreview();
    ui.batchPos.focus();
  }

  function closeBatch() {
    ui.batchOverlay.classList.add('hidden');
    focusEditor();
  }

  // Replaces residue n of every checked sequence (or of the text) with the typed characters.
  // Sequences shorter than n are left unchanged. The whole edit is one undo step.
  function applyBatch() {
    if (!state.doc) return;
    const n = parseInt(ui.batchPos.value, 10);
    const s = ui.batchText.value.replace(/[\r\n]/g, '');
    const targets = batchTargets();
    if (!(n >= 1)) return batchSay('Type the position to change, 1 or more.', true);
    if (greaterRefused(s)) return batchSay(greaterMessage(greaterRefused(s)), true);
    if (targets.length === 0) return batchSay('Check at least one sequence.', true);
    const changes = [];
    targets.forEach(i => {
      const t = C.replaceResidue(state.doc.records[i].text, n, s);
      if (t !== null) changes.push({ rec: i, text: t });
    });
    if (changes.length === 0) return batchSay(`No selected sequence has a position ${n}. Nothing was changed.`, true);
    const caret = C.indexOfResidue(text(), n);
    beginEdit(null);
    changes.forEach(c => {
      state.doc.records[c.rec] = { header: state.doc.records[c.rec].header, text: c.text };
    });
    state.version++;
    if (changes.some(c => c.rec === state.rec)) state.caret = caret;
    state.anchor = null;
    finishEdit();
    ui.batchOverlay.classList.add('hidden');
    focusEditor();
    const what = s === '' ? `Deleted position ${n}` : `Replaced position ${n} with "${s}"`;
    const where = state.doc.kind === 'fasta' ? ` in ${plural(changes.length, 'sequence')}` : '';
    const skipped = targets.length - changes.length;
    say(`${what}${where}.` + (skipped ? ` ${plural(skipped, 'sequence')} too short and left unchanged.` : ''));
  }

  /* ---------- reverse complement, reverse, complement ---------- */

  // One dialog for the three: op is 'rc' (reverse complement), 'rev' (reverse) or 'comp' (complement).
  const OPS = {
    rc: { verb: 'Reverse complement', past: 'Reverse complemented', mark: 'reverse complement' },
    rev: { verb: 'Reverse', past: 'Reversed', mark: 'reversed' },
    comp: { verb: 'Complement', past: 'Complemented', mark: 'complement' }
  };
  const KIND_NAME = { dna: 'DNA', rna: 'RNA', mixed: 'T and U both found', empty: 'empty', none: 'not DNA or RNA' };
  let seqOp = 'rc';

  function rcSay(msg, isError) {
    ui.rcMessage.textContent = msg;
    ui.rcMessage.classList.toggle('error', Boolean(isError));
  }

  // How sequence i would be changed: { as: 'dna' | 'rna' }, {} for Reverse, or why it is skipped.
  // Reverse works on any sequence; Complement and Reverse complement need DNA or RNA.
  function rcPlan(i) {
    const info = C.nucleicType(state.doc.records[i].text);
    if (info.type === 'empty') return { skip: 'is empty' };
    if (seqOp === 'rev') return {};
    if (info.type === 'none') {
      return { skip: 'has characters that are not nucleotide codes (' + info.bad.map(describe).join(' ') + ')' };
    }
    const as = ui.rcAs.value;
    if (as !== 'auto') return { as: as };
    if (info.type === 'mixed') return { skip: 'has both T and U; choose DNA or RNA under Read as' };
    return { as: info.type };
  }

  function rcTargets() {
    if (state.doc.kind !== 'fasta') return [0];
    return [...ui.rcList.querySelectorAll('input')]
      .filter(box => box.checked && !box.disabled)
      .map(box => Number(box.value));
  }

  function kindsText(done) {
    if (seqOp === 'rev') return '';
    const dna = done.filter(p => p.as === 'dna').length;
    const rna = done.length - dna;
    return ' (' + [dna ? `${dna} as DNA` : '', rna ? `${rna} as RNA` : ''].filter(Boolean).join(', ') + ')';
  }

  // Says what Apply would do, before the user applies it.
  function rcPreview() {
    const fasta = state.doc.kind === 'fasta';
    const op = OPS[seqOp];
    const targets = rcTargets();
    if (targets.length === 0) return rcSay('Check at least one sequence.');
    const plans = targets.map(rcPlan);
    const done = plans.filter(p => !p.skip);
    const skipped = plans.length - done.length;
    if (done.length === 0) {
      return rcSay(fasta ? `None of the checked sequences can be ${op.past.toLowerCase()}: ${skipReason(targets, plans)}.`
        : `This text cannot be ${op.past.toLowerCase()}: it ${plans[0].skip}.`, true);
    }
    const what = fasta ? plural(done.length, 'sequence') : 'the text';
    rcSay(`Will ${op.verb.toLowerCase()} ${what}${kindsText(done)}.` +
      (skipped ? ` ${plural(skipped, 'sequence')} will be skipped: ${skipReason(targets, plans)}.` : '') +
      hiddenNote(rcSearch));
  }

  function skipReason(targets, plans) {
    const out = [];
    plans.forEach((p, k) => {
      if (p.skip && out.length < 3) out.push(`${targets[k] + 1}. ${headerLabel(state.doc.records[targets[k]].header)} ${p.skip}`);
    });
    const more = plans.filter(p => p.skip).length - out.length;
    return out.join('; ') + (more > 0 ? `; and ${more} more` : '');
  }

  const rcSearch = makeHeaderSearch({
    input: ui.rcSearch, count: ui.rcSearchCount, go: ui.rcSearchGo, all: ui.rcSearchAll,
    list: ui.rcList, pickAll: ui.rcPickAll, pickNone: ui.rcPickNone, changed: () => rcPreview()
  });

  // Lists the sequences with what each looks like (DNA, RNA, ...). Records that cannot be changed
  // (empty ones; for Complement and Reverse complement also those that are not DNA or RNA) cannot be checked.
  function fillRcList() {
    fillPickList(ui.rcList, new Set([state.rec]), i => {
      const info = C.nucleicType(state.doc.records[i].text);
      const off = info.type === 'empty' || (seqOp !== 'rev' && info.type === 'none');
      return {
        disabled: off,
        kind: KIND_NAME[info.type] + (info.type === 'none' ? ': ' + info.bad.map(describe).join(' ') : ''),
        warn: seqOp !== 'rev' && (info.type === 'mixed' || info.type === 'none')
      };
    });
  }

  function setRcPicks(on) {
    rcSearch.pick(on);
    rcPreview();
  }

  function openRc(op) {
    if (!state.doc) return;
    seqOp = OPS[op] ? op : 'rc';
    const o = OPS[seqOp];
    const fasta = state.doc.kind === 'fasta';
    ui.rcTitle.textContent = fasta ? `${o.verb} sequences` : `${o.verb} the text`;
    ui.rcPicksTitle.textContent = `Sequences to ${o.verb.toLowerCase()}`;
    ui.rcMarkWord.textContent = o.mark;
    ui.rcAsWrap.classList.toggle('hidden', seqOp === 'rev');
    ui.rcPicks.classList.toggle('hidden', !fasta);
    ui.rcMarkWrap.classList.toggle('hidden', !fasta);
    ui.rcList.innerHTML = '';
    if (fasta) fillRcList();
    rcSearch.reset();
    ui.rcOverlay.classList.remove('hidden');
    rcPreview();
    (seqOp === 'rev' ? (fasta ? ui.rcSearch : ui.rcApply) : ui.rcAs).focus();
  }

  function closeRc() {
    ui.rcOverlay.classList.add('hidden');
    focusEditor();
  }

  // Changes every checked sequence (or the text). Sequences that cannot be changed are left as
  // they are. The whole change is one undo step.
  function applyRc() {
    if (!state.doc) return;
    const fasta = state.doc.kind === 'fasta';
    const o = OPS[seqOp];
    const mark = ' ' + o.mark;
    const targets = rcTargets();
    if (targets.length === 0) return rcSay('Check at least one sequence.', true);
    const changes = [];
    const plans = targets.map(rcPlan);
    const done = [];
    targets.forEach((i, k) => {
      const p = plans[k];
      if (p.skip) return;
      const r = state.doc.records[i];
      const t = C.transformSequence(r.text, seqOp, p.as);
      if (t === null) return;
      const header = fasta && ui.rcMark.checked && r.header !== null && !r.header.endsWith(mark)
        ? (r.header + mark).trim() : r.header;
      changes.push({ rec: i, record: { header: header, text: t } });
      done.push(p);
    });
    if (changes.length === 0) {
      return rcSay(fasta ? `Nothing was changed: ${skipReason(targets, plans)}.`
        : `Nothing was changed: this text ${plans[0].skip}.`, true);
    }
    beginEdit(null);
    changes.forEach(c => { state.doc.records[c.rec] = c.record; });
    state.version++;
    if (changes.some(c => c.rec === state.rec)) state.caret = 0;
    state.anchor = null;
    if (fasta && ui.rcMark.checked) fillRecordSelect();
    finishEdit();
    ui.rcOverlay.classList.add('hidden');
    focusEditor();
    const skipped = targets.length - changes.length;
    const how = seqOp === 'rev' ? '' : ` (as ${done[0].as === 'dna' ? 'DNA' : 'RNA'})`;
    say((fasta ? `${o.past} ${plural(changes.length, 'sequence')}${kindsText(done)}.`
      : `${o.past} the text${how}.`) +
      (skipped ? ` ${plural(skipped, 'sequence')} skipped.` : '') + ' Undo reverses it.');
  }

  /* ---------- position and search ---------- */

  function goToPosition() {
    if (!state.doc) return;
    const total = C.residueCount(text());
    if (total === 0) return say('This record is empty.', true);
    const n = parseInt(ui.posInput.value, 10);
    if (!(n >= 1 && n <= total)) return say(`Type a position from 1 to ${total.toLocaleString()}.`, true);
    const index = C.indexOfPosition(state.rows, n);
    state.posIndex = index;
    state.anchor = index + 1;
    state.caret = index;
    state.runKind = null;
    centerOn(index);
    updateStatus();
    say(`Position ${n} is "${describe(text().charAt(index))}" and is selected. Type to replace it.`);
    focusEditor();
  }

  function findStep(dir) {
    if (!state.doc) return;
    if (!state.query) return say('Type text in the search box first.', true);
    const n = state.matches.starts.length;
    if (n === 0) return say(`"${state.query}" was not found in this record.`, true);
    state.cur = state.cur < 0 ? 0 : (state.cur + dir + n) % n;
    centerOn(state.matches.starts[state.cur]);
    updateStatus();
  }

  function searchChanged(resetToCaret) {
    if (!state.doc) return;
    refreshMatches(resetToCaret);
    if (state.cur >= 0) centerOn(state.matches.starts[state.cur]);
    else render();
    updateStatus();
  }

  /* ---------- status ---------- */

  function updateStatus() {
    const has = Boolean(state.doc);
    ui.undoBtn.disabled = state.history.length === 0;
    ui.redoBtn.disabled = state.future.length === 0;
    ['saveTxt', 'saveFasta', 'insertBtn', 'rangeBtn', 'batchBtn', 'rcBtn', 'revBtn', 'compBtn', 'closeBtn', 'posGo'].forEach(id => {
      ui[id].disabled = !has;
    });
    if (!has) {
      ui.status.textContent = 'Nothing loaded yet.';
      ui.matchInfo.textContent = '';
      return;
    }
    const t = text();
    const pos = C.positionAt(state.rows, state.caret);
    ui.insertPos.placeholder = 'cursor (' + pos + ')';
    const sel = selection();
    const parts = [];
    if (state.doc.kind === 'fasta') parts.push(`record ${state.rec + 1} of ${state.doc.records.length}`);
    parts.push(plural(C.residueCount(t), 'character'));
    if (sel) {
      const picked = C.residueCount(t.slice(sel.start, sel.end));
      parts.push(`${plural(picked, 'selected character')} from position ${C.positionAt(state.rows, sel.start)}`);
    } else {
      parts.push(`cursor before position ${pos.toLocaleString()}`);
    }
    parts.push(state.overwrite ? 'overwrite' : 'insert');
    parts.push(state.fit ? `wrap ${state.width} (fit)` : `wrap ${state.width}`);
    if (state.dirty) parts.push('edited');
    ui.status.textContent = parts.join('  ·  ');
    const n = state.matches.starts.length;
    ui.matchInfo.textContent = !state.query ? '' : n === 0 ? 'No matches' : `${state.cur + 1} of ${n}`;
  }

  /* ---------- saving ---------- */

  function saveAs(kind) {
    if (!state.doc) return;
    const base = C.baseName(state.doc.name);
    state.savePending = '';
    if (kind === 'txt') {
      N.save(base + '_edited.txt', C.toText(state.doc, state.saveWidth));
    } else {
      N.save(base + '_edited.fasta', C.toFasta(state.doc, state.saveWidth, ui.fastaHeader.value));
    }
  }

  /* ---------- events: files and paste box ---------- */

  ui.checkReview.addEventListener('click', openCheck);
  ui.checkFixAll.addEventListener('click', () => {
    if (state.check) fixMarkings(state.check.items.map((it, i) => i));
  });
  ui.checkUndo.addEventListener('click', undoFix);
  ui.checkSave.addEventListener('click', saveCleaned);
  ui.checkClose.addEventListener('click', closeCheck);
  ui.checkFixSel.addEventListener('click', () => fixMarkings([...state.picked].sort((a, b) => a - b)));
  ui.checkPickAll.addEventListener('click', () => {
    state.picked = new Set(state.check.items.map((it, i) => i));
    syncPicks();
  });
  ui.checkPickNone.addEventListener('click', () => {
    state.picked = new Set();
    syncPicks();
  });
  ui.checkList.addEventListener('change', e => {
    const box = e.target;
    if (box.classList.contains('pick')) {
      if (box.checked) state.picked.add(Number(box.dataset.i));
      else state.picked.delete(Number(box.dataset.i));
    } else if (box.classList.contains('kindPick')) {
      itemsOfKind(box.dataset.kind).forEach(i => { if (box.checked) state.picked.add(i); else state.picked.delete(i); });
    } else {
      return;
    }
    syncPicks();
  });
  // A click on a kind's checkbox ticks it without opening or closing its list.
  ui.checkList.addEventListener('click', e => {
    if (e.target.classList.contains('kindPick')) {
      const det = e.target.closest('details');
      const open = det.open;
      setTimeout(() => { det.open = open; });   // the click would also open or close the list
    }
    const show = e.target.closest('button.show');
    if (show) showMarking(Number(show.dataset.i));
  });
  ui.checkOverlay.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeCheck();
  });

  ui.openBtn.addEventListener('click', () => ui.fileInput.click());
  ui.fileInput.addEventListener('change', () => {
    const file = ui.fileInput.files[0];
    ui.fileInput.value = '';
    if (file) openFile(file);
  });

  // A new header prefix reads the open file again, so its records are split at the new header lines.
  function setPrefix(value) {
    const p = C.headerPrefix(value);
    ui.prefixInput.value = p;
    if (p === state.prefix) return;
    askIf(Boolean(state.doc && state.history.length),
      `Reading the file again with header prefix "${p}" discards your unsaved changes. Continue?`,
      () => applyPrefix(p),
      () => { ui.prefixInput.value = state.prefix; });
  }

  function applyPrefix(p) {
    state.prefix = p;
    ui.prefixInput.classList.toggle('custom', p !== '>');
    if (state.doc) {
      openText(state.raw, state.rawName, true);
    } else {
      say(p === '>' ? 'Header lines start with ">" (FASTA).' : `Header lines will start with "${p}".`);
    }
  }

  ui.prefixInput.addEventListener('change', () => setPrefix(ui.prefixInput.value));
  ui.prefixInput.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();          // keep the Enter from reaching the sequence editor
    ui.prefixInput.blur();       // blurring fires 'change'
  });

  ui.loadPaste.addEventListener('click', () => {
    const t = ui.pasteText.value;
    if (t.trim() === '') return say('Paste some text or FASTA first.', true);
    confirmDiscard(() => openText(t, 'pasted text'));
  });

  const stage = $('stage');
  stage.addEventListener('dragover', e => e.preventDefault());
  stage.addEventListener('drop', e => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) openFile(file);
  });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => e.preventDefault());

  ui.recordSelect.addEventListener('change', () => {
    state.rec = Number(ui.recordSelect.value);
    state.caret = 0;
    state.anchor = null;
    state.posIndex = -1;
    state.runKind = null;
    state.cur = -1;
    state.version++;
    ui.view.scrollTop = 0;
    relayout();
    focusEditor();
  });

  /* ---------- events: width, overwrite and save line length ---------- */

  ui.fitBox.addEventListener('change', () => {
    state.fit = ui.fitBox.checked;
    if (state.doc) {
      relayout();
      revealCaret();
    }
  });

  ui.wrapWidth.addEventListener('input', () => {
    const w = parseInt(ui.wrapWidth.value, 10);
    if (!(w >= MIN_WIDTH && w <= MAX_WIDTH)) return;
    state.fit = false;
    ui.fitBox.checked = false;
    if (w === state.width) return;
    state.width = w;
    if (state.doc) {
      relayout();
      revealCaret();
    }
  });
  ui.wrapWidth.addEventListener('change', () => {
    if (state.fit) return;
    const n = parseInt(ui.wrapWidth.value, 10);
    const w = clampWidth(isNaN(n) ? state.width : n);
    ui.wrapWidth.value = String(w);
    if (w !== state.width) {
      state.width = w;
      if (state.doc) {
        relayout();
        revealCaret();
      }
    }
  });

  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (!state.doc) return;
      if (state.fit) relayout();
      else render();
    });
  });

  ui.overwriteBox.addEventListener('change', () => {
    state.overwrite = ui.overwriteBox.checked;
    updateStatus();
    focusEditor();
  });

  ui.saveWidth.addEventListener('change', () => {
    const n = parseInt(ui.saveWidth.value, 10);
    state.saveWidth = clampWidth(isNaN(n) ? state.saveWidth : n);
    ui.saveWidth.value = String(state.saveWidth);
  });

  /* ---------- events: position, search, insert, replace ---------- */

  ui.posGo.addEventListener('click', goToPosition);
  ui.posInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') goToPosition();
  });

  ui.searchInput.addEventListener('input', () => {
    state.query = ui.searchInput.value;
    searchChanged(true);
  });
  ui.searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      findStep(e.shiftKey ? -1 : 1);
    }
  });
  ui.caseBox.addEventListener('change', () => searchChanged(true));
  ui.findNext.addEventListener('click', () => findStep(1));
  ui.findPrev.addEventListener('click', () => findStep(-1));

  ui.insertBtn.addEventListener('click', insertFromBox);
  ui.insertText.addEventListener('keydown', e => {
    if (e.key === 'Enter') insertFromBox();
  });
  ui.insertPos.addEventListener('keydown', e => {
    if (e.key === 'Enter') insertFromBox();
  });

  ui.rangeBtn.addEventListener('click', replaceRange);
  [ui.rangeFrom, ui.rangeTo, ui.rangeText].forEach(input => {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') replaceRange();
    });
  });

  ui.closeBtn.addEventListener('click', () => closeFile());
  ui.batchBtn.addEventListener('click', openBatch);
  ui.batchPos.addEventListener('input', batchPreview);
  ui.batchText.addEventListener('input', batchPreview);
  ui.batchList.addEventListener('change', batchPreview);
  ui.batchPickAll.addEventListener('click', () => setPicks(true));
  ui.batchPickNone.addEventListener('click', () => setPicks(false));
  ui.batchCancel.addEventListener('click', closeBatch);
  ui.batchApply.addEventListener('click', applyBatch);
  [ui.batchPos, ui.batchText].forEach(input => {
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') applyBatch();
    });
  });
  ui.batchOverlay.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeBatch();
  });
  ui.batchOverlay.addEventListener('mousedown', e => {
    if (e.target === ui.batchOverlay) closeBatch();
  });

  ui.rcBtn.addEventListener('click', () => openRc('rc'));
  ui.revBtn.addEventListener('click', () => openRc('rev'));
  ui.compBtn.addEventListener('click', () => openRc('comp'));
  ui.rcAs.addEventListener('change', rcPreview);
  ui.rcList.addEventListener('change', rcPreview);
  ui.rcPickAll.addEventListener('click', () => setRcPicks(true));
  ui.rcPickNone.addEventListener('click', () => setRcPicks(false));
  ui.rcCancel.addEventListener('click', closeRc);
  ui.rcApply.addEventListener('click', applyRc);
  ui.rcOverlay.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeRc();
  });
  ui.rcOverlay.addEventListener('mousedown', e => {
    if (e.target === ui.rcOverlay) closeRc();
  });

  ui.undoBtn.addEventListener('click', undo);
  ui.redoBtn.addEventListener('click', redo);
  ui.saveTxt.addEventListener('click', () => saveAs('txt'));
  ui.saveFasta.addEventListener('click', () => saveAs('fasta'));

  /* ---------- events: mouse selection in the sequence ---------- */

  ui.layer.addEventListener('mousedown', e => {
    if (!state.doc || e.button !== 0) return;
    e.preventDefault();
    ui.sink.focus({ preventScroll: true });
    const rowEl = e.target.closest('.row[data-row]');
    if (!rowEl) return;
    const idx = indexAtPoint(rowEl, e.clientX);
    if (e.shiftKey) {
      if (state.anchor === null) state.anchor = state.caret;
    } else {
      state.anchor = idx;
    }
    state.caret = idx;
    state.drag = true;
    state.runKind = null;
    render();
    updateStatus();
  });

  let dragFrame = 0;
  document.addEventListener('mousemove', e => {
    if (!state.drag || !e.target.closest) return;
    const rowEl = e.target.closest('.row[data-row]');
    if (!rowEl) return;
    const idx = indexAtPoint(rowEl, e.clientX);
    if (idx === state.caret) return;
    state.caret = idx;
    if (!dragFrame) {
      dragFrame = requestAnimationFrame(() => {
        dragFrame = 0;
        render();
        updateStatus();
      });
    }
  });

  document.addEventListener('mouseup', () => {
    if (!state.drag) return;
    state.drag = false;
    state.runKind = null;
    render();
    updateStatus();
  });

  /* ---------- events: keys, paste and cut in the sequence ---------- */

  ui.sink.addEventListener('focus', () => {
    syncSink();
    selectMirror();
  });

  ui.sink.addEventListener('keydown', e => {
    if (!state.doc) return;
    const sel = selection();
    if (e.metaKey || e.ctrlKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (k === 'y') {
        e.preventDefault();
        redo();
      } else if (k === 'a') {
        e.preventDefault();
        selectAll();
      } else if (e.metaKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        navigate(rowOf(state.caret).a, e.shiftKey);
      } else if (e.metaKey && e.key === 'ArrowRight') {
        e.preventDefault();
        navigate(rowOf(state.caret).b, e.shiftKey);
      } else if (e.metaKey && e.key === 'ArrowUp') {
        e.preventDefault();
        navigate(0, e.shiftKey);
      } else if (e.metaKey && e.key === 'ArrowDown') {
        e.preventDefault();
        navigate(text().length, e.shiftKey);
      }
      return;   // Copy, Cut and Paste are left to the browser, which acts on the box's text
    }
    switch (e.key) {
      case 'ArrowLeft': navigate(sel && !e.shiftKey ? sel.start : state.caret - 1, e.shiftKey); break;
      case 'ArrowRight': navigate(sel && !e.shiftKey ? sel.end : state.caret + 1, e.shiftKey); break;
      case 'ArrowUp': moveRows(-1, e.shiftKey); break;
      case 'ArrowDown': moveRows(1, e.shiftKey); break;
      case 'PageUp': moveRows(-pageRows(), e.shiftKey); break;
      case 'PageDown': moveRows(pageRows(), e.shiftKey); break;
      case 'Home': navigate(rowOf(state.caret).a, e.shiftKey); break;
      case 'End': navigate(rowOf(state.caret).b, e.shiftKey); break;
      case 'Backspace': deleteKey(true); break;
      case 'Delete': deleteKey(false); break;
      case 'Enter':
        if (state.doc.kind === 'text') typeText('\n');
        break;
      case 'Insert':
        state.overwrite = !state.overwrite;
        ui.overwriteBox.checked = state.overwrite;
        updateStatus();
        break;
      case 'Escape':
        if (!sel) return;
        state.anchor = null;
        render();
        updateStatus();
        break;
      default:
        if ([...e.key].length !== 1) return;
        typeText(e.key);
    }
    e.preventDefault();
  });

  ui.sink.addEventListener('paste', e => {
    if (!state.doc) return;
    e.preventDefault();
    const data = e.clipboardData || window.clipboardData;
    pasteText(data ? (data.getData('text/plain') || data.getData('text')) : '');
  });

  // Text the browser put in the box itself (cut, dictation, accents): it replaces the selection.
  ui.sink.addEventListener('input', e => {
    if (e.isComposing) return;
    const typed = ui.sink.value;
    if (!state.doc || typed === state.mirror || refusesGreater(typed)) {
      ui.sink.value = state.mirror;
      return;
    }
    beginEdit(null);
    replaceSelection(state.doc.kind === 'fasta' ? typed.replace(/\n/g, '') : typed);
    finishEdit();
  });

  document.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.target === ui.sink) return;
    const tag = e.target && e.target.tagName;
    const k = e.key.toLowerCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (k === 'a') {
        e.preventDefault();
        e.target.select();
      }
      return;
    }
    if (tag === 'SELECT') return;
    if (k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (k === 'y') {
      e.preventDefault();
      redo();
    } else if (k === 'a' && state.doc) {
      e.preventDefault();
      selectAll();
      focusEditor();
    }
  });

  ui.view.addEventListener('scroll', scheduleRender);

  // What the shell calls (see native.js).
  N.connect({
    load: (name, content) => confirmDiscard(() => openText(content, name)),
    saved: (name, how) => {
      if (state.savePending) cleanedSaved(name);
      else say(`${how === 'downloaded' ? 'Downloaded' : 'Saved'} ${name}.`);
    },
    failed: message => say(message, true),
    close: report => closeFile(report)
  });

  // Shortcut names for this system.
  document.querySelectorAll('[data-mac]').forEach(el => { if (!N.isMac) el.textContent = el.dataset.other; });

  updateStatus();
})();
