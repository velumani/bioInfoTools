# SeqRuler

A numbered viewer and editor for plain text, FASTA sequences (DNA, RNA or protein) and multi-FASTA files.
The desktop app is built with Tauri 2. It runs on macOS 11 or later (Intel and Apple Silicon), Windows and Linux (x64).

## Start it

- **App:** build it, or take an installer from a finished run (see Build).
- **Browser:** open `web/index.html` in Safari, Chrome or Firefox. It is the same interface; saving downloads the file instead of showing a Save dialog.

## Load text

- Paste into **Paste text or FASTA**, then click **Load pasted text**.
- Click **Open file…**, or drag a file onto the sequence area.
- In the app, a `.fa`, `.fasta` or `.txt` file can also be opened from Finder (right-click › Open With › SeqRuler). It opens in the active window, and each further file gets a window of its own.
- **Close file** empties the window and returns to the start screen, so you can open or paste another file. If there are unsaved changes, you are asked first. In the app, Cmd+W does the same. With no file open, Cmd+W closes the window instead.
- In the app, **File › New Window** (Cmd+N) opens another window with its own file. Cmd+Shift+W closes a window.

A file is read as FASTA if any line starts with `>`. Otherwise it is read as plain text.

### Header prefix

- **Header prefix** (second toolbar row) sets the characters that start a header line. The default is `>`, which reads FASTA.
- For a file that marks its headers another way, type the prefix, for example `@`, `;` or `##`, and press Enter or click elsewhere. The open file is read again, split at the new header lines. If you have unsaved changes, you are asked first. Leave the box empty to go back to `>`.
- The header rows show the prefix in use, and the box turns yellow while it is not `>`.
- **Save as .txt** keeps the file's own prefix. **Save as .fasta** always writes `>` headers, so it also converts such a file to FASTA.
- A sequence cannot contain the header prefix, or `>`, because either would start a header line when saved.
- The prefix applies to every file opened in the window until you change it; a new window starts with `>`.

## Reading the numbers

- Every residue has its own number, written directly above it. Numbers continue across wrapped rows and across line breaks. Line breaks are not counted.
- Header lines (starting with `>`) are not numbered.
- **Wrap at** sets the number of residues per row (10 to 1000). With **Fit to window** on, the width follows the window; typing a width turns Fit off. Changing the width re-wraps the text, and the numbers stay correct.
- The sequence lines of a FASTA record are joined into one sequence, however they were split in the file.

## Multi-FASTA

- The **Header** dropdown lists every record by the first 20 characters of its header. Choose one to display and edit it. Numbering restarts at 1 for each record.

## Find and go to

- **Position:** type a number and click **Go**. That residue is selected and the cursor is in the sequence, so typing replaces it.
- **Search:** type a sequence or text. Every match is highlighted, including matches that run across two or more rows. Use ◀ and ▶, or Enter and Shift+Enter, to move between matches. **Case sensitive** is optional. Search works on the record on screen.

## Edit the sequence

- **Cursor:** click a residue. Clicking its left half puts the cursor before it; clicking its right half puts it after it.
- **Select:** drag across residues, hold Shift and use the arrow keys, or press Cmd+A to select the whole record. Escape clears the selection.
- **Type** to replace the selection, or to insert at the cursor. **Backspace** and **Delete** remove the selection, or the residue before or after the cursor.
- **Overwrite:** tick **Overwrite** (or press Insert) so that typing replaces the residue after the cursor instead of inserting.
- **Enter** starts a new line in plain text. In FASTA it does nothing.
- **Paste** (Cmd+V) puts the text at the cursor, or replaces the selection. In FASTA, line breaks in the pasted text are removed.
- **Copy and Cut** (Cmd+C and Cmd+X) work on the selected residues.
- **Undo and redo:** Cmd+Z, Cmd+Shift+Z or Cmd+Y. Typing or deleting one character after another counts as one step.
- In FASTA, `>` cannot be typed, pasted or inserted, because a `>` at the start of a line would start a new header. Plain text accepts `>`.

## Insert, replace and edit across sequences

- **Insert:** type characters in **Insert**, type a position in **before position** (leave it blank to use the cursor), and click **Insert**.
- **Replace positions:** type a first and last position, type the new characters after **with** (leave it empty to delete), and click **Replace**. It works on the record on screen.
- **Edit across sequences…:** replaces one character at a position, in several sequences at once.
  - Type the **position**, then the characters that replace the character there. The new text can be one or more characters; leave it empty to delete that character.
  - Check the sequences to change, or click **Select all**. The dialog says how many sequences will change before you apply.
  - A sequence shorter than the position is left unchanged, and the dialog says how many were skipped.
  - The whole change is one undo step. For plain text, the change applies to the text.

## Reverse complement, Reverse and Complement

- **Reverse complement…**, **Reverse…** and **Complement…** (next to **Edit across sequences…**) open the same dialog. Reverse complement reverses each chosen sequence and replaces every base with its partner; Reverse only reverses the order; Complement only replaces the bases, keeping the order.
- **Choose the sequences:** the dialog lists every record with what it looks like (DNA, RNA, "T and U both found", "not DNA or RNA", empty). Check the ones to change, or click **Select all**. The record on screen is checked when the dialog opens. Empty records cannot be checked. For Reverse complement and Complement, records that are not DNA or RNA (for example protein) cannot be checked either; Reverse works on any sequence. For plain text, the whole text is changed.
- **Read as** (Reverse complement and Complement): **Auto** reads a sequence that has U and no T as RNA (A pairs with U) and anything else as DNA (A pairs with T). A sequence with both T and U is skipped in Auto; choose **DNA** or **RNA** to include it.
- **What is kept:** upper and lower case; the IUPAC ambiguity codes are complemented (R↔Y, K↔M, B↔V, D↔H; S, W, N and X stay); gaps and stops (`-` `.` `*`) stay. In plain text, line breaks stay where they were, so every line keeps its length.
- **Add "reverse complement" / "reversed" / "complement" to the headers** (off by default) marks each changed record, so the saved file shows it.
- The dialog says how many sequences will change, and which are skipped and why, before you apply. The whole change is one undo step.

## Header search in the sequence lists

The lists in **Edit across sequences…**, **Reverse complement…**, **Reverse…** and **Complement…** have a **Search headers** box.

- Type part of a header (case is ignored). The number of matching headers appears beside the box, or "No matches" in red.
- Press **Enter** or click **Show matches** to show only those sequences, with the matching text highlighted and a line such as "Showing 3 of 5 sequences whose header contains "brca1"". The shown list follows the box as you keep typing.
- While matches are shown, **Select shown** and **Clear shown** act on the shown sequences only. Ticks on sequences that are not shown are kept, and the line under the list says how many of them will be included.
- **Show all** empties the box and shows every sequence again.

## Saving

- **Save as .txt:** plain text is saved as it is, with a final line break added if it is missing. For FASTA files, header lines are kept, and each sequence is wrapped at **Save line length** (default 60). Records follow one another without blank lines.
- **Save as .fasta:** every record is saved with its `>` header, wrapped at **Save line length**. For pasted or plain text, the header comes from the **FASTA header** box (default `sequence`), and the line breaks are removed, so the whole text becomes one sequence.

## File check (unexpected markings)

Command-line tools (grep, awk, samtools, BLAST and others) expect plain files: Unix line endings (`\n`) and no hidden characters. Files written on Windows, or text pasted from web pages or Word, often carry markings you cannot see. SeqRuler always shows such files correctly, so the file check tells you about the file on disk.

- Every opened file is checked. A bar under the toolbar always shows the result: green **"File check: no unexpected markings found"**, or amber with each kind of marking and how many.
- Kinds looked for: Windows line endings (`\r\n`), old Mac line endings (lone `\r`), a byte-order mark, non-breaking spaces, zero-width characters, control characters, spaces or tabs at the end of a line, other non-ASCII characters, and a missing line break at the end of the file. In files with header lines, also spaces or tabs inside sequence lines and empty lines. Tabs inside plain text are allowed.
- **Review…** lists every marking by kind, with why it matters, its line and column in the file, its record and position in the sequence, and the text around it with the marking highlighted. **Show** jumps to it in the sequence and selects it.
- Tick single markings, or tick a kind to select all of that kind, then click **Fix selected**. **Fix all** in the bar fixes everything. Each fix changes only the marked characters: line breaks become `\n`, non-breaking spaces become normal spaces (or are removed in sequence lines), a missing final line break is added, and the rest are removed.
- **Undo fix** steps back one fix at a time. **Save cleaned file…** saves the file with the fixes and nothing else changed: headers, line lengths and wrapping stay as they were. The suggested name is the file's own name; in the app, choose the same file in the Save dialog to fix it in place.
- Fixing works on the file as opened, so edits made in SeqRuler before a fix are lost; you are asked first. Save as .txt and Save as .fasta always write `\n` line endings.
- Review lists the first 200 of each kind; ticking the kind still selects all of them.

## Build

- **This Mac:** `npm install` once, then `./build-mac.sh`. The app goes to `dist/SeqRuler.app`. It needs Node.js, Rust and the Xcode Command Line Tools.
- **Installers for every system:** `.github/workflows/seqruler.yml` (at the top of this repository) builds and tests them on GitHub whenever SeqRuler changes. They are attached to each finished run under Actions > Build SeqRuler.
- **On a Windows or Linux computer:** with Node.js, Rust and [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/) installed, run `npm install`, then `npm run build`.
- None of the builds is signed with a paid certificate, so macOS and Windows warn when the app is first opened on another computer.

## Files

- `dist/SeqRuler.app`: the Tauri app for Intel Macs, made by `build-mac.sh`.
- `web/`: the interface, shared by every version. `index.html`, `styles.css`, `core.js` (parsing, numbering, wrapping, search, editing and export), `native.js` (the one place that talks to the browser, the Tauri app or the earlier macOS app) and `app.js` (the window and its controls).
- `src-tauri/`: the Tauri app. `src/main.rs` has the windows, menu, dialogs and file reading and writing; `src/selftest.rs` is only in test builds.
- `tests/tauri/run.sh`: checks every feature inside the Tauri app. Keep the screen unlocked while it runs; a hidden window runs slowly.
- `tests/line-endings/`, `tests/file-check/`, `tests/header-prefix/`, `tests/reverse-complement/`, `tests/header-search/`, `tests/swift-wrapper/`: browser tests. Run them with `node tests/<name>/shadow-run.js` (needs Node.js and Playwright).
- `macos/`: the earlier macOS app (Intel only) and its `build.sh`.
