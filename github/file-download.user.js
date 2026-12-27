// ==UserScript==
// @name         GitHub - Lazy QOL
// @namespace    https://github.com/
// @version      1.1.1
// @description  Adds a download button to every file row in a repo folder, a ZIP link to every folder row, and download counts to release assets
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
    .qfd-btn { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px;
      margin-right: auto; vertical-align: middle; border: 0; border-radius: 6px; background: none; cursor: pointer;
      color: var(--fgColor-muted, #8b949e); transition: color 120ms ease-out, background-color 120ms ease-out; }
    .qfd-btn:hover { color: var(--fgColor-default, #e6edf3); background: var(--bgColor-neutral-muted, rgba(110,118,129,.2)); }
    .qfd-btn:active { background: var(--bgColor-neutral-muted, rgba(110,118,129,.4)); transform: scale(.94); }
    .qfd-btn:focus-visible { outline: 2px solid var(--focus-outlineColor, #1f6feb); outline-offset: -2px; }
    .qfd-btn[aria-busy="true"] { cursor: progress; opacity: .5; }
    .react-directory-commit-age { display: flex; align-items: center; justify-content: flex-end; gap: 8px; white-space: nowrap; }
    /* GitHub's date column only fits the date: 14ch for "10 minutes ago", 68px for the button and padding.
       Repo home hides this header with font-size 0, which would make ch 0, so the size is set here and the label keeps its 12px. */
    table:has(.qfd-btn) thead th:last-child { width: calc(14ch + 68px); font-size: 14px; }
    table:has(.qfd-btn) thead th:last-child > * { font-size: 12px; }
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

  // Release asset download counts. GitHub shows them only to the repo owner; the public API has them for everyone.
  const DL_ICON = '<svg class="octicon octicon-download color-fg-muted ml-1" viewBox="0 0 16 16" width="16" height="16" aria-label="Downloads" role="img" fill="currentColor"><path d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"/><path d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06l1.97 1.969Z"/></svg>';
  const releaseCache = new Map(); // "owner/repo" or "owner/repo@tag" -> Promise<release[]>
  let rateLimited = false;

  function getJSON(path) {
    return fetch('https://api.github.com/repos/' + path, { headers: { Accept: 'application/vnd.github+json' } })
      .then((res) => {
        if (res.status === 403 || res.status === 429) rateLimited = true; // 60 requests/hour without a token
        return res.ok ? res.json() : null;
      })
      .catch(() => null);
  }

  function cached(key, path, wrap) {
    // A failed call is not kept, so the next page view asks again.
    if (!releaseCache.has(key)) releaseCache.set(key, getJSON(path).then((r) => {
      if (r) return wrap(r);
      releaseCache.delete(key);
      return [];
    }));
    return releaseCache.get(key);
  }

  async function assetCount(repo, tag, name) {
    // One list call covers the first 100 releases; older tags fall back to a call of their own.
    let rel = (await cached(repo, repo + '/releases?per_page=100', (r) => r)).find((r) => r.tag_name === tag);
    if (!rel && !rateLimited) rel = (await cached(repo + '@' + tag, repo + '/releases/tags/' + encodeURIComponent(tag), (r) => [r]))[0];
    return rel?.assets?.find((a) => a.name === name)?.download_count;
  }

  function addCounts() {
    if (rateLimited || !/^\/[^/]+\/[^/]+\/releases/.test(location.pathname)) return;
    for (const link of document.querySelectorAll('li.Box-row a[href*="/releases/download/"]:not([data-qdc])')) {
      link.dataset.qdc = '1';
      const row = link.closest('li.Box-row');
      const size = row.querySelector('.text-right');
      if (!size || row.querySelector('.octicon-download')) continue; // owner view already has the count
      const m = new URL(link.href).pathname.match(/^\/([^/]+\/[^/]+)\/releases\/download\/(.+)\/([^/]+)$/); // tags may hold a slash, asset names can't
      if (!m) continue;
      assetCount(m[1], decodeURIComponent(m[2]), decodeURIComponent(m[3])).then((n) => {
        if (typeof n !== 'number' || !size.isConnected || row.querySelector('.octicon-download')) return;
        const span = document.createElement('span');
        span.className = 'color-fg-muted d-flex flex-items-center flex-justify-end flex-shrink-0 flex-grow-0 ml-2 ml-sm-3';
        span.title = `${n.toLocaleString()} downloads`;
        span.innerHTML = DL_ICON;
        span.prepend(n.toLocaleString());
        size.before(span);
      });
    }
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; addButtons(); addCounts(); });
  }).observe(document.body, { childList: true, subtree: true });
  addButtons();
  addCounts();
})();
