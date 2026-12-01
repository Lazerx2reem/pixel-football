// The browser side of EXTRAS -> SAVES (docs/specs/phase6-2-saves.md): downloading a save file,
// the hidden file chooser, a .json file dropped on the page, and the restart after an import.
// Thin on purpose: what goes in a file and what a file may change are src/saves.js (pure).
//
//   const files = createFiles(window)
//   files.download(name, text) -> boolean   a Blob, a temporary <a download> clicked, the URL
//                                           revoked a little later
//   files.prepare()                         makes the hidden <input type=file> (the SAVES screen
//                                           calls it when it opens, so it exists before a press)
//   files.pick() -> boolean                 opens the file chooser. Browsers only allow that
//                                           inside the user's own event: call it from a keydown
//                                           or a touchend handler (src/input.js / src/touch.js
//                                           onActivate), never from the frame loop
//   files.take() -> null | { name, text, why }   a chosen or dropped file, read (why: '' read,
//                                           'big' over MAX_FILE_BYTES and never read, 'read' the
//                                           browser could not read it); consumed
//   files.reading                           a file is being read
//   files.canDrop                           () => boolean, set by the SAVES screen: a file dropped
//                                           on the page now is taken (else the browser does what
//                                           it always does)
//   files.restart()                         reloads the page (the only safe way to load an
//                                           imported save: the modules hold the old state)
// Never throws. Nothing here runs per frame.

import { MAX_FILE_BYTES } from '../saves.js';

export function createFiles(win) {
  const doc = win.document;
  let el = null;              // the hidden <input type=file>
  let got = null;             // the last file read, waiting for take()
  let seq = 0;                // a newer file wins over one still being read

  function read(file) {
    if (!file) return;
    const name = typeof file.name === 'string' ? file.name : '';
    const id = ++seq;
    if (!(file.size <= MAX_FILE_BYTES)) { got = { name, text: null, why: 'big' }; f.reading = false; return; }
    f.reading = true;
    const done = (text, why) => {
      if (id !== seq) return;
      got = { name, text: typeof text === 'string' ? text : null, why: typeof text === 'string' ? why : 'read' };
      f.reading = false;
    };
    try {
      if (typeof file.text === 'function') file.text().then((t) => done(t, ''), () => done(null, 'read'));
      else {
        const rd = new win.FileReader();
        rd.onload = () => done(rd.result, '');
        rd.onerror = () => done(null, 'read');
        rd.readAsText(file);
      }
    } catch (e) { done(null, 'read'); }
  }

  function input() {
    if (el !== null) return el;
    el = doc.createElement('input');
    el.type = 'file';
    el.accept = '.json,application/json';
    el.tabIndex = -1;
    el.setAttribute('aria-hidden', 'true');
    // on the page but out of sight (not display:none: iOS Safari will not open a hidden one)
    el.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;overflow:hidden;border:0;padding:0;margin:0;pointer-events:none;';
    el.addEventListener('change', () => {
      const list = el.files;
      if (list && list.length > 0) read(list[0]);
    });
    doc.body.appendChild(el);
    return el;
  }

  const f = {
    reading: false,
    canDrop: null,
    prepare() { try { input(); } catch (e) { /* no chooser */ } },
    pick() {
      try {
        const i = input();
        i.value = '';               // the same file chosen again still fires change
        i.click();
        return true;
      } catch (e) { return false; }
    },
    take() {
      const g = got;
      got = null;
      return g;
    },
    download(name, text) {
      try {
        const url = win.URL.createObjectURL(new win.Blob([text], { type: 'application/json' }));
        const a = doc.createElement('a');
        a.href = url;
        a.download = name;
        a.rel = 'noopener';
        a.style.display = 'none';
        doc.body.appendChild(a);
        a.click();
        doc.body.removeChild(a);
        win.setTimeout(() => { try { win.URL.revokeObjectURL(url); } catch (e) { /* gone */ } }, 10000);
        return true;
      } catch (e) { return false; }
    },
    restart() { try { win.location.reload(); } catch (e) { /* stays */ } },
  };

  // A file dropped on the page while the SAVES screen takes it (desktop).
  const dropping = () => { try { return f.canDrop !== null && f.canDrop() === true; } catch (e) { return false; } };
  win.addEventListener('dragover', (e) => {
    if (!dropping()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  win.addEventListener('drop', (e) => {
    if (!dropping()) return;
    e.preventDefault();
    const list = e.dataTransfer ? e.dataTransfer.files : null;
    if (list && list.length > 0) read(list[0]);
  });

  return f;
}
