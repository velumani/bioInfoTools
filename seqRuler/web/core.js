/*
 * SeqRuler core logic: parsing, numbering, wrapping, search and export.
 * Plain JavaScript with no DOM access.
 *
 * A document holds one or more records. A record has a header (null when the
 * text has none) and a text. Plain-text records keep their line breaks as "\n".
 * FASTA sequence lines under one header are joined, so their text has no line breaks.
 * Positions are 1-based and count every character except line breaks.
 */
(function () {
  'use strict';

  function stripBom(s) {
    return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
  }

  function normalizeEol(s) {
    return s.replace(/\r\n?/g, '\n');
  }

  // Line endings of the text as it was read. Counts Windows (CRLF, "\r\n"), old Mac (a lone "\r")
  // and Unix (LF, "\n") line breaks, and whether the text starts with a byte-order mark.
  // Command-line tools expect LF only: a "\r" stays at the end of every line they read.
  function lineEndingReport(raw) {
    const s = String(raw || '');
    let crlf = 0;
    let cr = 0;
    let lf = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 13) {
        if (s.charCodeAt(i + 1) === 10) {
          crlf++;
          i++;
        } else {
          cr++;
        }
      } else if (c === 10) {
        lf++;
      }
    }
    const bom = s.charCodeAt(0) === 0xFEFF;
    return { crlf: crlf, cr: cr, lf: lf, bom: bom, needsFix: crlf + cr > 0 || bom };
  }

  // The text with every line break written as LF and any byte-order mark removed.
  // Nothing else changes: line lengths, headers and wrapping stay as they were.
  function toUnixLineEndings(raw) {
    return normalizeEol(stripBom(String(raw || '')));
  }

  /* ---------- file check: unexpected markings ---------- */

  // Kinds of marking the file check looks for, in the order they are listed.
  // fasta: only looked for when the file has header lines.
  const MARK_KINDS = [
    { id: 'crlf', label: 'Windows line endings (\\r\\n)', fix: 'change to \\n',
      why: 'Command-line tools keep the \\r as part of each line, so names do not match and lengths come out too long.' },
    { id: 'cr', label: 'Old Mac line endings (lone \\r)', fix: 'change to \\n',
      why: 'Most tools do not see these as line breaks at all, so the lines run together.' },
    { id: 'bom', label: 'Byte-order mark at the start of the file', fix: 'remove',
      why: 'Invisible bytes before the first character: the first header no longer starts with the prefix for tools.' },
    { id: 'nbsp', label: 'Non-breaking spaces', fix: 'change to a normal space (remove in sequence lines)',
      why: 'They look like spaces but are not, so tools that split on spaces (for example at the end of a sequence ID) miss them.' },
    { id: 'zerowidth', label: 'Zero-width characters', fix: 'remove',
      why: 'Invisible characters, often pasted from web pages or Word. They are counted as residues and break name matching.' },
    { id: 'control', label: 'Control characters', fix: 'remove',
      why: 'Invisible non-printing characters that no sequence or text format expects.' },
    { id: 'trailing', label: 'Spaces or tabs at the end of a line', fix: 'remove',
      why: 'Invisible, but part of the line for tools: header IDs and sequence lengths change.' },
    { id: 'seqspace', label: 'Spaces or tabs inside sequence lines', fix: 'remove', fasta: true,
      why: 'Many tools reject a sequence line with spaces, or read the space as a residue.' },
    { id: 'blank', label: 'Empty lines', fix: 'remove the line', fasta: true,
      why: 'Some tools stop reading, or start a new record, at an empty line in a FASTA file.' },
    { id: 'nonascii', label: 'Other non-ASCII characters', fix: 'remove',
      why: 'Letters outside plain ASCII (curly quotes, dashes, accented letters, Greek) are not valid residues and upset older tools.' },
    { id: 'noeol', label: 'No line break at the end of the file', fix: 'add \\n',
      why: 'Joining files with cat glues the last line of this file to the first line of the next.' }
  ];

  function isZeroWidth(c) {
    return c === 0x200B || c === 0x200C || c === 0x200D || c === 0x2060 || c === 0xFEFF;
  }

  // Finds every unexpected marking in the text as it was read. Each one has its kind, its place in
  // the file (start/end offsets, 1-based line and column), the text that fixes it (rep), and where it
  // is in the document SeqRuler shows: record number (rec) and text index (idx, -1 when it is not a
  // residue, for example a line break or a header).
  function diagnose(raw, prefix) {
    const s = String(raw || '');
    const pre = headerPrefix(prefix);
    const items = [];
    let first = 0;
    if (s.charCodeAt(0) === 0xFEFF) {
      items.push({ kind: 'bom', start: 0, end: 1, rep: '', line: 1, col: 1, rec: 0, idx: -1, near: -1, header: false });
      first = 1;
    }
    const lines = [];
    let st = first;
    for (let i = first; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c !== 13 && c !== 10) continue;
      const eol = c === 10 ? 'lf' : s.charCodeAt(i + 1) === 10 ? 'crlf' : 'cr';
      lines.push({ start: st, end: i, eol: eol });
      if (eol === 'crlf') i++;
      st = i + 1;
    }
    if (st < s.length || lines.length === 0) lines.push({ start: st, end: s.length, eol: '' });

    const fasta = lines.some(l => s.startsWith(pre, l.start));
    let rec = -1;          // record index, as parseDocument numbers them
    let recLen = 0;        // residues in the record so far
    let textPos = 0;       // for plain text: index in the text with \n line breaks
    if (!fasta) rec = 0;

    lines.forEach((l, n) => {
      const lineNo = n + 1;
      const content = s.slice(l.start, l.end);
      const isHeader = fasta && content.startsWith(pre);
      const trimmed = content.trim();
      const lead = content.length - content.trimStart().length;
      // Where a character of this line ends up in the record's text (-1 if nowhere).
      let toIdx = () => -1;
      if (!fasta) {
        const base = textPos;
        toIdx = c => base + c;
      } else if (isHeader) {
        rec++;
        recLen = 0;
      } else if (trimmed !== '') {
        if (rec === -1) rec = 0;
        const base = recLen;
        const stop = lead + trimmed.length;
        toIdx = c => (c >= lead && c < stop ? base + c - lead : -1);
      }
      const recHere = Math.max(rec, 0);
      const add = (kind, c0, c1, rep) => items.push({
        kind: kind, start: l.start + c0, end: l.start + c1, rep: rep,
        line: lineNo, col: c0 + 1, rec: recHere, idx: toIdx(c0), near: c0 > 0 ? toIdx(c0 - 1) : -1,
        header: isHeader
      });

      if (fasta && trimmed === '' ) {
        const eolLen = l.eol === 'crlf' ? 2 : l.eol ? 1 : 0;
        items.push({ kind: 'blank', start: l.start, end: l.end + eolLen, rep: '', line: lineNo, col: 1, rec: recHere,
          idx: -1, near: recLen > 0 ? recLen - 1 : -1, header: false });
      } else {
        const tail = /[ \t]+$/.exec(content);
        const tailAt = tail ? tail.index : content.length;
        for (let c = 0; c < content.length; c++) {
          const code = content.codePointAt(c);
          const width = code > 0xFFFF ? 2 : 1;
          if (code === 0xA0) add('nbsp', c, c + 1, fasta && !isHeader ? '' : ' ');
          else if (isZeroWidth(code)) add('zerowidth', c, c + 1, '');
          else if ((code < 32 && code !== 9) || code === 127) add('control', c, c + 1, '');
          else if (code > 127) add('nonascii', c, c + width, '');
          else if (fasta && !isHeader && c < tailAt && (code === 32 || code === 9)) add('seqspace', c, c + 1, '');
          c += width - 1;
        }
        if (tail) add('trailing', tail.index, content.length, '');
      }
      if (l.eol === 'crlf') add('crlf', content.length, content.length + 1, '');
      else if (l.eol === 'cr') add('cr', content.length, content.length + 1, '\n');
      if (!l.eol && content !== '' && n === lines.length - 1) add('noeol', content.length, content.length, '\n');
      if (fasta && !isHeader) recLen += trimmed.length;
      textPos += content.length + 1;
    });
    items.forEach(it => { if (it.kind === 'crlf' || it.kind === 'cr' || it.kind === 'noeol') it.idx = -1; });
    return { fasta: fasta, prefix: pre, items: items };
  }

  // The text with the given markings fixed. Markings that overlap one already fixed are skipped.
  function applyFixes(raw, items) {
    const s = String(raw || '');
    const sorted = items.slice().sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    let pos = 0;
    sorted.forEach(it => {
      if (it.start < pos) return;
      out.push(s.slice(pos, it.start), it.rep);
      pos = it.end;
    });
    out.push(s.slice(pos));
    return out.join('');
  }

  // The characters that start a header line: '>' for FASTA unless another prefix is given.
  function headerPrefix(prefix) {
    const p = String(prefix == null ? '' : prefix).replace(/[\r\n]/g, '').trim();
    return p || '>';
  }

  // A line is a header when it starts with the header prefix ('>' by default, as in FASTA).
  // doc.prefix records the prefix the document was read with.
  function parseDocument(raw, name, prefix) {
    const pre = headerPrefix(prefix);
    const isHeader = line => line.startsWith(pre);
    const text = normalizeEol(stripBom(raw));
    const lines = text.split('\n');
    if (!lines.some(isHeader)) {
      return { kind: 'text', name: name, prefix: pre, records: [{ header: null, text: text }] };
    }
    const groups = [];
    let current = null;
    lines.forEach(line => {
      if (isHeader(line)) {
        current = { header: line.slice(pre.length).trim(), parts: [] };
        groups.push(current);
        return;
      }
      const piece = line.trim();
      if (current === null) {
        if (piece === '') return;
        current = { header: null, parts: [] };
        groups.push(current);
      }
      if (piece !== '') current.parts.push(piece);
    });
    return {
      kind: 'fasta',
      name: name,
      prefix: pre,
      records: groups.map(g => ({ header: g.header, text: g.parts.join('') }))
    };
  }

  function countNewlines(text) {
    let n = 0;
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n++;
    return n;
  }

  function residueCount(text) {
    return text.length - countNewlines(text);
  }

  // Number of digits in the largest position of a record.
  function numberWidth(total) {
    return String(Math.max(1, total)).length;
  }

  // Splits a record into display rows. A row covers text[a..b) and pos0 is the
  // number of residues before a. The header row has no sequence (a = b = -1).
  function buildRows(record, width) {
    const rows = [];
    if (record.header !== null) rows.push({ type: 'header', a: -1, b: -1, pos0: 0 });
    const text = record.text;
    const w = width > 0 ? Math.floor(width) : 0;
    let segStart = 0;
    let count = 0;
    for (;;) {
      const nl = text.indexOf('\n', segStart);
      const segEnd = nl === -1 ? text.length : nl;
      const len = segEnd - segStart;
      if (w === 0 || len === 0) {
        rows.push({ type: 'seq', a: segStart, b: segEnd, pos0: count });
      } else {
        for (let s = segStart; s < segEnd; s += w) {
          rows.push({ type: 'seq', a: s, b: Math.min(segEnd, s + w), pos0: count + (s - segStart) });
        }
      }
      count += len;
      if (nl === -1) break;
      segStart = nl + 1;
    }
    return rows;
  }

  // Row that holds caret index c. Rows are sorted by their start index.
  function rowAt(rows, c) {
    let lo = 0;
    let hi = rows.length - 1;
    let found = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].a <= c) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found;
  }

  // Number of the residue that a caret at index c sits in front of.
  function positionAt(rows, c) {
    const row = rows[rowAt(rows, c)];
    return row.pos0 + (c - row.a) + 1;
  }

  // Text index of residue n (1-based), or -1 when there is no such residue.
  function indexOfPosition(rows, n) {
    if (!(n >= 1)) return -1;
    let lo = 0;
    let hi = rows.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].pos0 < n) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0) return -1;
    const row = rows[found];
    if (row.type !== 'seq' || n > row.pos0 + (row.b - row.a)) return -1;
    return row.a + (n - row.pos0 - 1);
  }

  // Text index of residue n (1-based) in a record's text, where line breaks are not counted; -1 if none.
  function indexOfResidue(text, n) {
    if (!(n >= 1)) return -1;
    let count = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) continue;
      count++;
      if (count === n) return i;
    }
    return -1;
  }

  // The text with residue n replaced by s (s may be empty or longer than one character).
  // Returns null when the text has fewer than n residues.
  function replaceResidue(text, n, s) {
    const i = indexOfResidue(text, n);
    return i === -1 ? null : text.slice(0, i) + s + text.slice(i + 1);
  }

  // Numbers for one row: every residue gets its own number, right-aligned in a cell of
  // `digits` characters plus one space, so each number sits directly above its residue.
  function rulerText(row, digits) {
    let out = '';
    for (let k = 0; k < row.b - row.a; k++) {
      out += String(row.pos0 + k + 1).padStart(digits, ' ') + ' ';
    }
    return out;
  }

  // Every occurrence of query in the text, overlapping ones included. Line breaks are
  // ignored, so a match can run across several display rows. Ranges are text indexes.
  function findMatches(text, query, caseSensitive) {
    const result = { starts: [], ends: [] };
    if (!query) return result;
    let plain = text;
    let map = null;
    if (text.indexOf('\n') !== -1) {
      plain = text.replace(/\n/g, '');
      map = new Int32Array(plain.length);
      let j = 0;
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) !== 10) map[j++] = i;
      }
    }
    let hay = caseSensitive ? plain : plain.toLowerCase();
    let needle = caseSensitive ? query : query.toLowerCase();
    if (hay.length !== plain.length || needle.length !== query.length) {
      hay = plain;
      needle = query;
    }
    const qlen = needle.length;
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
      result.starts.push(map ? map[i] : i);
      result.ends.push(map ? map[i + qlen - 1] + 1 : i + qlen);
    }
    return result;
  }

  // First index in a sorted array whose value is at least x.
  function lowerBound(arr, x) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function insertAt(text, index, s) {
    return text.slice(0, index) + s + text.slice(index);
  }

  function wrapLines(seq, width) {
    const w = width > 0 ? Math.floor(width) : 0;
    if (seq === '') return [];
    if (w === 0) return [seq];
    const lines = [];
    for (let i = 0; i < seq.length; i += w) lines.push(seq.slice(i, i + w));
    return lines;
  }

  function cleanHeader(h) {
    return String(h || '').replace(/[\r\n]+/g, ' ').replace(/^>+/, '').trim();
  }

  // FASTA text: each record is a header line followed by its sequence, wrapped at width.
  // Plain text becomes one record named by plainHeader, with its line breaks removed.
  // Headers start with linePrefix, which is '>' (FASTA) unless given.
  function toFasta(doc, width, plainHeader, linePrefix) {
    const pre = linePrefix || '>';
    const records = doc.kind === 'text'
      ? [{ header: cleanHeader(plainHeader) || 'sequence', text: doc.records[0].text.replace(/\n/g, '') }]
      : doc.records;
    const out = [];
    records.forEach(r => {
      if (r.header !== null) out.push(pre + r.header);
      wrapLines(r.text, width).forEach(line => out.push(line));
    });
    return out.length ? out.join('\n') + '\n' : '';
  }

  // Plain text is written exactly as it is. Records with headers are written the same way as
  // toFasta, keeping the header prefix the file was read with.
  function toText(doc, width) {
    if (doc.kind === 'text') {
      const t = doc.records[0].text;
      return t === '' || t.charAt(t.length - 1) === '\n' ? t : t + '\n';
    }
    return toFasta(doc, width, '', doc.prefix);
  }

  /* ---------- reverse complement ---------- */

  // Complements of the IUPAC nucleotide codes. T and U both pair with A; what A becomes (T or U)
  // depends on whether the sequence is read as DNA or RNA. S, W and N are their own complements.
  // Gap and stop characters (- . *) stay as they are. Lower case stays lower case.
  const PAIRS = { A: 'T', T: 'A', U: 'A', G: 'C', C: 'G', R: 'Y', Y: 'R', K: 'M', M: 'K',
    B: 'V', V: 'B', D: 'H', H: 'D', S: 'S', W: 'W', N: 'N', X: 'X', '-': '-', '.': '.', '*': '*' };
  const KEPT = ' \t\n';   // spaces and tabs move with the sequence; line breaks keep their places

  // Says what a sequence looks like: 'dna' (has T, or neither T nor U), 'rna' (has U and no T),
  // 'mixed' (both T and U), 'empty' (no residues), or 'none' when it holds characters that are not
  // nucleotide codes (listed in bad, at most 8). Also counts T and U.
  function nucleicType(text) {
    let t = 0, u = 0, residues = 0;
    const bad = [];
    for (let i = 0; i < text.length; i++) {
      const c = text.charAt(i);
      if (KEPT.indexOf(c) !== -1) continue;
      const up = c.toUpperCase();
      if (!Object.prototype.hasOwnProperty.call(PAIRS, up)) {
        if (bad.indexOf(c) === -1 && bad.length < 8) bad.push(c);
        continue;
      }
      residues++;
      if (up === 'T') t++;
      else if (up === 'U') u++;
    }
    let type = 'dna';
    if (bad.length) type = 'none';
    else if (residues === 0) type = 'empty';
    else if (t && u) type = 'mixed';
    else if (u) type = 'rna';
    return { type: type, bad: bad, t: t, u: u, residues: residues };
  }

  // Reverses and/or complements text. op is 'rc' (reverse complement), 'rev' (reverse only) or
  // 'comp' (complement only). as is 'dna' (A pairs with T) or 'rna' (A pairs with U); it does not
  // matter for 'rev'. Line breaks stay where they are, so every line keeps its length. Returns null
  // when complementing text that holds characters that are not nucleotide codes. Reversing alone
  // works on any characters (protein too).
  function transformSequence(text, op, as) {
    const rev = op !== 'comp';
    const comp = op !== 'rev';
    const a = as === 'rna' ? 'U' : 'T';
    const out = [];
    const n = text.length;
    for (let k = 0; k < n; k++) {
      const c = text.charAt(rev ? n - 1 - k : k);
      if (c === '\n') continue;
      if (!comp || KEPT.indexOf(c) !== -1) { out.push(c); continue; }
      const up = c.toUpperCase();
      if (!Object.prototype.hasOwnProperty.call(PAIRS, up)) return null;
      const p = up === 'A' ? a : PAIRS[up];
      out.push(c === up ? p : p.toLowerCase());
    }
    // Put the line breaks back at the same places.
    if (text.indexOf('\n') === -1) return out.join('');
    const res = [];
    let j = 0;
    for (let i = 0; i < n; i++) res.push(text.charAt(i) === '\n' ? '\n' : out[j++]);
    return res.join('');
  }

  function reverseComplement(text, as) {
    return transformSequence(text, 'rc', as);
  }

  function baseName(name) {
    const file = String(name || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
    return file.trim().replace(/\s+/g, '_') || 'sequence';
  }

  window.SeqRulerCore = {
    parseDocument: parseDocument,
    headerPrefix: headerPrefix,
    MARK_KINDS: MARK_KINDS,
    diagnose: diagnose,
    applyFixes: applyFixes,
    lineEndingReport: lineEndingReport,
    toUnixLineEndings: toUnixLineEndings,
    residueCount: residueCount,
    numberWidth: numberWidth,
    buildRows: buildRows,
    rowAt: rowAt,
    positionAt: positionAt,
    indexOfPosition: indexOfPosition,
    indexOfResidue: indexOfResidue,
    replaceResidue: replaceResidue,
    rulerText: rulerText,
    findMatches: findMatches,
    lowerBound: lowerBound,
    insertAt: insertAt,
    toFasta: toFasta,
    toText: toText,
    nucleicType: nucleicType,
    reverseComplement: reverseComplement,
    transformSequence: transformSequence,
    baseName: baseName
  };
})();
