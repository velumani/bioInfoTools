/* Used by run.sh: each window reports the file it opened when the app was started with file names. */
window.addEventListener('load', async () => {
  const call = window.__TAURI__.core.invoke;
  const message = () => document.querySelector('#message').textContent;
  for (let i = 0; i < 100 && !message(); i++) await call('selftest_wait', { ms: 100 });
  const label = window.__TAURI_INTERNALS__.metadata.currentWindow.label;
  await call('selftest_report', { name: 'args-' + label + '.txt', lines: [message()], done: false });
});
