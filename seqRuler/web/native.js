/*
 * SeqRuler native adapter: the only place that knows which shell the page runs in.
 *
 *   browser  web/index.html opened in a browser: saving downloads the file.
 *   swift    the macOS wrapper in macos/ (WKWebView).
 *   tauri    the Tauri 2 app in src-tauri/ (Windows, macOS, Linux).
 *
 * app.js uses only window.SeqRulerNative:
 *   shell                        'browser', 'swift' or 'tauri'
 *   isMac                        true on macOS (for shortcut names)
 *   save(name, content)          saves through the shell; answers through handlers.saved
 *   confirm(message, onYes, onNo)  asks, then calls one of the two
 *   connect(handlers)            handlers the shell calls:
 *     load(name, content)        a file opened from the Finder, Explorer or a file manager
 *     saved(name, how)           a file was written; how is 'saved' or 'downloaded'
 *     failed(message)            a file could not be read or written
 *     close(report)              Close File (Cmd+W / Ctrl+W); calls report('empty' | 'closed' | 'kept')
 */
(function () {
  'use strict';

  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  const isMac = /mac/i.test(platform);

  // Asks with the page's own dialog, which answers at once.
  function pageConfirm(message, onYes, onNo) {
    if (window.confirm(message)) onYes();
    else if (onNo) onNo();
  }

  /* ---------- browser ---------- */

  function browserAdapter() {
    let on = {};
    return {
      shell: 'browser',
      isMac: isMac,
      confirm: pageConfirm,
      connect: handlers => { on = handlers; },
      save: (name, content) => {
        const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        on.saved(name, 'downloaded');
      }
    };
  }

  /* ---------- macOS Swift wrapper ---------- */

  function swiftAdapter() {
    return {
      shell: 'swift',
      isMac: true,
      confirm: pageConfirm,
      save: (name, content) => {
        window.webkit.messageHandlers.saveFile.postMessage({ name: name, content: content });
      },
      // main.swift calls these three names.
      connect: on => {
        window.seqRulerLoad = on.load;
        window.seqRulerSaved = name => on.saved(name, 'saved');
        // The answer is ready when close() returns, because confirm is immediate here.
        window.seqRulerClose = () => {
          let state = 'kept';
          on.close(s => { state = s; });
          return state;
        };
      }
    };
  }

  /* ---------- Tauri ---------- */

  function tauriAdapter(tauri) {
    const invoke = tauri.core.invoke;
    let on = {};
    let asking = false;
    return {
      shell: 'tauri',
      isMac: isMac,
      // window.confirm is not dependable in every system web view, so a native dialog asks instead.
      // It answers later, so a second question is ignored while one is open.
      confirm: (message, onYes, onNo) => {
        if (asking) return;
        asking = true;
        invoke('confirm', { message: message }).catch(() => false).then(yes => {
          asking = false;
          if (yes) onYes();
          else if (onNo) onNo();
        });
      },
      save: (name, content) => {
        invoke('save_file', { name: name, content: content }).then(
          saved => { if (saved !== null) on.saved(saved, 'saved'); },   // null: the dialog was cancelled
          reason => on.failed(`Could not save ${name}: ${reason}`));
      },
      connect: handlers => {
        on = handlers;
        // Files wait in the app until the page asks for them, so none is lost while the page loads.
        const takeFiles = () => invoke('take_files').then(files => {
          files.forEach(f => {
            if (f.error) on.failed(`Could not open ${f.name}: ${f.error}`);
            else on.load(f.name, f.content);
          });
        });
        const here = tauri.webviewWindow.getCurrentWebviewWindow();
        Promise.all([
          here.listen('files-waiting', takeFiles),
          here.listen('close-file', () => on.close(state => {
            if (state === 'empty') invoke('close_window');
          }))
        ]).then(takeFiles);
      }
    };
  }

  if (window.__TAURI__) window.SeqRulerNative = tauriAdapter(window.__TAURI__);
  else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveFile) window.SeqRulerNative = swiftAdapter();
  else window.SeqRulerNative = browserAdapter();
})();
