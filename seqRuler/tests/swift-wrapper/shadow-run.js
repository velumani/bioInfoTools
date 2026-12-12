/*
 * Checks the page against the calls macos/main.swift makes: saveFile messages, seqRulerLoad,
 * seqRulerSaved, and seqRulerClose, whose answer must be plain text ready at once.
 *
 * Needs Node.js and Playwright:  npm install playwright && npx playwright install chromium
 * Run from the SeqRuler folder:   node tests/swift-wrapper/shadow-run.js
 */
const { chromium } = require('playwright');
const path = require('path');
const web = 'file://' + path.join(__dirname, '..', '..', 'web', 'index.html');

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  const check = (ok, what, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + what + (ok ? '' : '  GOT ' + JSON.stringify(got))); if (!ok) failures++; };
  const page = await browser.newPage();
  const errors = [];
  const asked = [];
  let answer = true;
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { asked.push(d.message()); answer ? d.accept() : d.dismiss(); });
  await page.addInitScript(() => {
    window.sent = [];
    window.webkit = { messageHandlers: { saveFile: { postMessage: m => window.sent.push(m) } } };
  });
  await page.goto(web);
  const close = () => page.evaluate(() => window.seqRulerClose());
  const load = (n, c) => page.evaluate(a => window.seqRulerLoad(...a), [n, c]);
  const status = () => page.textContent('#status');
  const message = () => page.textContent('#message');

  check(await page.evaluate(() => window.SeqRulerNative.shell) === 'swift', 'page picks the Swift adapter');
  check(await close() === 'empty', 'Cmd+W with no file: "empty", so the window closes');
  await load('a.fasta', '>one\r\nACGT\r\n');
  check((await message()).includes('a.fasta') && (await page.textContent('#checkText')).includes('Windows line endings'), 'file from Finder opens and is checked');
  await page.click('#saveTxt');
  let sent = await page.evaluate(() => window.sent.pop());
  check(sent.name === 'a_edited.txt' && sent.content === '>one\nACGT\n', 'Save as .txt posts the name and text', sent);
  await page.evaluate(() => window.seqRulerSaved('b.txt'));
  check(await message() === 'Saved b.txt.', 'Saved message names the file chosen in the dialog', await message());
  await page.click('#checkFixAll');
  await page.click('#checkSave');
  sent = await page.evaluate(() => window.sent.pop());
  check(sent.name === 'a.fasta' && sent.content === '>one\nACGT\n', 'Save cleaned file posts the fixed text', sent);
  check((await page.textContent('#checkText')).includes('not saved yet'), 'not called saved until the dialog finishes');
  await page.evaluate(() => window.seqRulerSaved('a.fasta'));
  check((await page.textContent('#checkText')).includes('and saved'), 'called saved afterwards');
  await page.click('#layer .seq');
  await page.keyboard.type('N');
  answer = false;
  check(await close() === 'kept' && (await status()).includes('edited'), 'Cmd+W over edits, Cancel: "kept"');
  await load('c.fasta', '>c\nTT\n');
  check(asked.length === 2 && (await status()).includes('edited'), 'file from Finder over edits asks; Cancel keeps them', asked);
  answer = true;
  check(await close() === 'closed' && (await status()) === 'Nothing loaded yet.', 'Cmd+W over edits, OK: "closed"');
  check(errors.length === 0, 'no page errors', errors);
  await browser.close();
  console.log(failures ? `${failures} check(s) failed.` : 'All checks passed.');
  process.exit(failures ? 1 : 0);
})();
