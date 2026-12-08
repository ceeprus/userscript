// ==UserScript==
// @name         GitHub - Quick File Download
// @namespace    https://github.com/
// @version      1.0.0
// @description  Adds a download button to every file row in a repo folder, and a ZIP link to every folder row
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-github.png
// @author       ceeprus
// @license      MIT
// @match        https://github.com/*
// @grant        none
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/github/file-download.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/github/file-download.user.js
// ==/UserScript==

(function () {
  'use strict';

  const ICON = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"/><path d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06l1.97 1.969Z"/></svg>';

  const style = document.createElement('style');
  style.textContent = `
    .qfd-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
      margin-right: 8px; vertical-align: middle; border: 0; border-radius: 6px; background: none; cursor: pointer;
      color: var(--fgColor-muted, #8b949e); transition: color 120ms ease-out, background-color 120ms ease-out; }
    .qfd-btn:hover { color: var(--fgColor-default, #e6edf3); background: var(--bgColor-neutral-muted, rgba(110,118,129,.2)); }
    .qfd-btn:active { background: var(--bgColor-neutral-muted, rgba(110,118,129,.4)); transform: scale(.94); }
    .qfd-btn:focus-visible { outline: 2px solid var(--focus-outlineColor, #1f6feb); outline-offset: -2px; }
    .qfd-btn[aria-busy="true"] { cursor: progress; opacity: .5; }
    .react-directory-commit-age { display: flex; align-items: center; justify-content: flex-end; }
  `;
  document.head.appendChild(style);

  async function save(btn, blobPath, name) {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    // /owner/repo/blob/ref/path -> /owner/repo/raw/ref/path; redirects to raw.githubusercontent.com (CORS open)
    const rawPath = blobPath.replace(/^(\/[^/]+\/[^/]+)\/blob\//, '$1/raw/');
    try {
      // default credentials: 'include' fails CORS on the raw.githubusercontent.com redirect (ACAO *)
      const res = await fetch(rawPath);
      if (!res.ok) throw new Error(res.status);
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      location.href = rawPath; // fallback: let the browser handle the raw URL
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  function addButtons() {
    for (const row of document.querySelectorAll('tr.react-directory-row:not([data-qfd])')) {
      const link = row.querySelector('.react-directory-row-name-cell-large-screen a[href]');
      const age = row.querySelector('.react-directory-commit-age');
      if (!link || !age) continue;
      row.dataset.qfd = '1';
      const name = link.textContent.trim();
      const href = link.getAttribute('href');
      let btn;
      if (/\/blob\//.test(href)) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.title = `Download ${name}`;
        btn.addEventListener('click', () => save(btn, href, name));
      } else if (/\/tree\//.test(href)) {
        // GitHub has no per-folder ZIP; this third-party page zips it in the browser (public repos only).
        btn = document.createElement('a');
        btn.href = 'https://download-directory.github.io/?url=' + encodeURIComponent(link.href);
        btn.target = '_blank';
        btn.rel = 'noopener noreferrer';
        btn.title = `Download ${name} as ZIP (download-directory.github.io)`;
      } else continue;
      btn.className = 'qfd-btn';
      btn.setAttribute('aria-label', btn.title);
      btn.innerHTML = ICON;
      age.prepend(btn);
    }
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; addButtons(); });
  }).observe(document.body, { childList: true, subtree: true });
  addButtons();
})();
