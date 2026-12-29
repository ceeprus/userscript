// ==UserScript==
// @name         Vintage Story ModDB - Quick Download
// @namespace    https://github.com/ceeprus
// @version      1.0.4
// @description  Download mods straight from the list in the game version you searched for, filter the files table by version, hide columns and comments, AMOLED dark mode
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-vintagestory.png
// @author       ceeprus
// @license      MIT
// @match        https://mods.vintagestory.at/*
// @noframes
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      mods.vintagestory.at
// @run-at       document-start
// @homepageURL  https://github.com/ceeprus/userscript
// @supportURL   https://github.com/ceeprus/userscript/issues
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/vintagestory/moddb-quick-download.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/vintagestory/moddb-quick-download.user.js
// ==/UserScript==

(function () {
  'use strict';

  const root = document.documentElement;
  const KEY = 'vsq-settings';
  const settings = { dark: true, comments: true, pre: true, hiddenColumns: [] };
  const stored = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  Object.assign(settings, stored());
  // Writes only the changed keys over the latest stored ones, so two open tabs do not undo each other.
  const save = change => {
    Object.assign(settings, change);
    try { localStorage.setItem(KEY, JSON.stringify({ ...stored(), ...change })); } catch { /* storage blocked: setting lasts for this page */ }
  };

  const el = (tag, props, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  /* ---------- versions ---------- */

  // [major, minor, patch, stage, number]; a stable version sorts after its own dev, pre and rc builds.
  const parseVersion = text => {
    const m = /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?(?:-(dev|pre|rc)\.?(\d+)?)?/i.exec(text);
    if (!m) return null;
    return [+m[1], +m[2], +(m[3] || 0), m[4] ? ['dev', 'pre', 'rc'].indexOf(m[4].toLowerCase()) : 3, +(m[5] || 0)];
  };
  const compare = (a, b) => {
    for (let i = 0; i < 5; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };
  // "1.22.0 - 1.22.7" or "1.22.7" -> [from, to]
  const parseRange = text => {
    const ends = text.split(' - ').map(parseVersion);
    return ends[0] && ends[ends.length - 1] ? [ends[0], ends[ends.length - 1]] : null;
  };
  const isPre = version => /-(dev|pre|rc)/i.test(version);

  const readFilter = () => {
    const q = new URLSearchParams(location.search);
    return { mv: q.get('mv') || '', gv: q.getAll('gv[]').filter(parseVersion) };
  };
  const filterQuery = f => new URLSearchParams([...(f.mv ? [['mv', f.mv]] : []), ...f.gv.map(v => ['gv[]', v])]).toString();
  const matches = (ranges, f) => {
    if (f.gv.length) {
      return f.gv.map(parseVersion).some(v => ranges.some(([from, to]) => compare(from, v) <= 0 && compare(v, to) <= 0));
    }
    const series = parseVersion(f.mv);
    if (!series) return true;
    const start = [series[0], series[1], 0, 0, 0];
    const end = [series[0], series[1], Infinity, 3, 0];
    return ranges.some(([from, to]) => compare(from, end) <= 0 && compare(start, to) <= 0);
  };

  const readRow = row => {
    const link = row.querySelector('a.mod-dl');
    return {
      version: row.cells[0].textContent.trim(),
      url: link && link.getAttribute('href'),
      ranges: [...row.querySelectorAll('.tags .tag')].map(t => parseRange(t.textContent)).filter(Boolean),
      game: [...row.querySelectorAll('.tags .tag')].map(t => t.textContent.trim()).join(', '),
      retracted: row.classList.contains('retracted'),
    };
  };

  /* ---------- releases of one mod ---------- */

  const request = url => new Promise((resolve, reject) => GM_xmlhttpRequest({
    url,
    timeout: 20000,
    onload: r => (r.status === 200 ? resolve(r.responseText) : reject(new Error('HTTP ' + r.status))),
    onerror: () => reject(new Error('Network error')),
    ontimeout: () => reject(new Error('Timed out')),
  }));

  const fetchReleases = async path => {
    const alias = path.slice(1);
    if (!alias.includes('/')) {
      const { mod } = JSON.parse(await request(location.origin + '/api/mod/' + encodeURIComponent(alias)));
      // The API looks up the mod identifier, which can belong to another mod than the page address does.
      if (mod && mod.urlalias === alias) {
        return mod.releases.map(r => {
          const tags = r.tags.filter(parseVersion).sort((a, b) => compare(parseVersion(a), parseVersion(b)));
          return {
            version: r.modversion,
            url: r.mainfile,
            ranges: tags.map(parseRange),
            game: tags.length > 1 ? tags[0] + ' - ' + tags[tags.length - 1] : tags[0] || '',
          };
        });
      }
    }
    const page = new DOMParser().parseFromString(await request(location.origin + path), 'text/html');
    return [...page.querySelectorAll('.release-table tr[data-assetid]')].map(readRow).filter(r => !r.retracted);
  };

  const cache = new Map();
  const releasesOf = path => {
    if (!cache.has(path)) {
      const job = fetchReleases(path).then(list => list
        .filter(r => r.url && new URL(r.url, location.origin).pathname.startsWith('/download/'))
        .sort((a, b) => compare(parseVersion(b.version) || [0, 0, 0, 0, 0], parseVersion(a.version) || [0, 0, 0, 0, 0])));
      job.catch(() => cache.delete(path));
      cache.set(path, job);
    }
    return cache.get(path);
  };

  /* ---------- download, with the site's own once-per-session terms prompt ---------- */

  const hasConsent = () => {
    let flags = 0;
    try { flags = unsafeWindow.user.consentFlags; } catch { /* page object out of reach: the cookie decides */ }
    return (flags & 1) === 1 || /(?:^|;\s*)consent=1(?:;|$)/.test(document.cookie);
  };
  const download = url => {
    if (hasConsent()) { location.href = url; return; }
    const dialog = el('dialog', { className: 'vsq-consent' });
    const terms = el('a', { href: '/terms', target: '_blank', textContent: 'Terms of Use' });
    const yes = el('button', { type: 'button', className: 'button large', textContent: 'Proceed' });
    const no = el('button', { type: 'button', className: 'button large', textContent: 'Cancel' });
    yes.addEventListener('click', () => {
      document.cookie = 'consent=1;path=/';
      dialog.close();
      location.href = url;
    });
    no.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    dialog.append(
      el('h1', { textContent: 'Disclaimer' }),
      el('p', {}, 'By downloading a mod you consent to the ModDB ', terms, '. ModDB cannot check every mod, so installing one is at your own risk.'),
      el('p', { textContent: 'Asked once per browser session, same as on the mod pages.' }),
      el('div', { className: 'vsq-buttons' }, yes, no));
    document.body.append(dialog);
    dialog.showModal();
  };

  /* ---------- pre-release picker ---------- */

  let picker;
  const openPicker = (anchor, releases) => {
    if (!picker) {
      picker = el('div', { id: 'vsq-picker', popover: 'auto' });
      document.body.append(picker);
      document.addEventListener('scroll', e => { if (!picker.contains(e.target)) picker.hidePopover(); }, { capture: true, passive: true });
    }
    picker.replaceChildren(...releases.map(r => {
      const item = el('a', { href: r.url }, el('b', { textContent: r.version }), el('span', { textContent: r.game }));
      item.addEventListener('click', e => { e.preventDefault(); picker.hidePopover(); download(r.url); });
      return item;
    }));
    picker.showPopover();
    const zoom = picker.currentCSSZoom || 1;
    const a = anchor.getBoundingClientRect();
    const p = picker.getBoundingClientRect();
    const below = a.bottom + 4 + p.height <= innerHeight;
    picker.style.left = Math.max(8, Math.min(a.right - p.width, innerWidth - p.width - 8)) / zoom + 'px';
    picker.style.top = Math.max(8, below ? a.bottom + 4 : a.top - p.height - 4) / zoom + 'px';
    picker.firstElementChild.focus();
  };

  /* ---------- mod list ---------- */

  const setupCard = (card, filter) => {
    const filesLink = card.querySelector('.stats a[href$="#tab-files"]');
    if (!filesLink || card.querySelector('.vsq-get')) return;
    const path = filesLink.pathname;
    const name = (card.querySelector('h4') || card).textContent.trim();

    const comments = card.querySelector('.stats a[href$="#comments"]');
    if (comments) comments.remove();
    const query = filterQuery(filter);
    if (query) for (const a of card.querySelectorAll('a')) if (a.pathname === path) a.search = query;

    const label = el('span', { textContent: 'Get' });
    const get = el('a', { className: 'vsq-get', href: filesLink.href, title: 'Download now' }, label);
    get.setAttribute('aria-label', 'Download ' + name);
    const pre = el('button', { type: 'button', className: 'vsq-pre', textContent: 'pre', hidden: true, title: 'Pick a pre-release' });
    pre.setAttribute('aria-label', 'Pick a pre-release of ' + name);
    pre.setAttribute('aria-haspopup', 'true');
    card.querySelector('.stats').append(el('span', { className: 'vsq-row' }, get, pre));

    const findFiles = async () => {
      const found = (await releasesOf(path)).filter(r => matches(r.ranges, filter));
      const main = found.find(r => !isPre(r.version)) || found[0];
      if (!main) {
        label.textContent = 'No file';
        get.title = 'No file for this game version';
        return null;
      }
      // Offer a pre-release only if it is newer than the main file and runs on the same or a newer game version.
      const newestGame = r => r.ranges.filter(range => matches([range], filter)).map(range => range[1]).sort(compare).pop();
      const game = newestGame(main);
      const others = found.slice(0, found.indexOf(main)).filter(r => isPre(r.version) && (!game || compare(newestGame(r) || game, game) >= 0));
      label.textContent = main.version;
      get.href = main.url;
      get.title = 'Download ' + main.version + (main.game ? ' for ' + main.game : '');
      get.setAttribute('aria-label', 'Download ' + name + ' ' + main.version);
      pre.hidden = !others.length;
      pre.onclick = () => openPicker(pre, others);
      return main;
    };
    const load = async () => {
      get.setAttribute('aria-busy', 'true');
      try {
        return await findFiles();
      } catch (err) {
        label.textContent = 'Retry';
        get.title = 'Could not load the files: ' + err.message;
        return null;
      } finally {
        get.removeAttribute('aria-busy');
      }
    };

    // Full release lists are large, so each one is requested only for a card the user points at.
    let timer;
    card.addEventListener('pointerenter', () => { timer = setTimeout(load, 120); });
    card.addEventListener('pointerleave', () => clearTimeout(timer));
    card.addEventListener('focusin', load, { once: true });
    get.addEventListener('click', async e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const main = await load();
      if (main) download(main.url);
    });
  };

  const setupList = () => {
    const filter = readFilter();
    for (const list of document.querySelectorAll('.mods')) {
      const run = () => { for (const card of list.querySelectorAll(':scope > .mod')) setupCard(card, filter); };
      run();
      new MutationObserver(run).observe(list, { childList: true });
    }
  };

  /* ---------- files table ---------- */

  const setupFiles = () => {
    const table = document.querySelector('.release-table');
    if (!table) return;
    const rows = [...table.querySelectorAll('tbody tr[data-assetid]')].map(row => {
      const next = row.nextElementSibling;
      return { row, changelog: next && next.querySelector('.cl-changelog') ? next : null, ...readRow(row) };
    });
    if (!rows.length) return;
    let filter = readFilter();

    const select = el('select', { className: 'no-chosen' });
    const count = el('span', { className: 'vsq-count' });
    count.setAttribute('role', 'status');
    const pre = el('input', { type: 'checkbox', checked: settings.pre });

    const series = new Map();
    for (const [, to] of rows.flatMap(r => r.ranges)) series.set(to[0] + '.' + to[1], to);
    for (const [from] of rows.flatMap(r => r.ranges)) series.set(from[0] + '.' + from[1], from);
    if (parseVersion(filter.mv)) series.set(filter.mv, parseVersion(filter.mv));
    select.append(el('option', { value: '', textContent: 'All' }));
    if (filter.gv.length) select.append(el('option', { value: filterQuery({ mv: '', gv: filter.gv }), textContent: filter.gv.join(', ') }));
    for (const [mv] of [...series].sort((a, b) => compare(b[1], a[1]))) {
      select.append(el('option', { value: 'mv=' + mv, textContent: mv + '.x' }));
    }
    select.value = filter.gv.length ? filterQuery({ mv: '', gv: filter.gv }) : filterQuery(filter);

    const applyRows = () => {
      let shown = 0;
      for (const r of rows) {
        const show = matches(r.ranges, filter) && (settings.pre || !isPre(r.version));
        r.row.hidden = !show;
        if (r.changelog) r.changelog.hidden = !show;
        shown += show;
      }
      count.textContent = shown ? shown + ' of ' + rows.length + ' files' : 'No files match. Pick another game version or show pre-releases.';
    };
    select.addEventListener('change', () => {
      history.replaceState(history.state, '', location.pathname + (select.value ? '?' + select.value : '') + location.hash);
      filter = readFilter();
      applyRows();
    });
    pre.addEventListener('change', () => { save({ pre: pre.checked }); applyRows(); });

    const heads = [...table.tHead.rows[0].cells];
    const columnName = th => th.textContent.trim().replace(/\*$/, '');
    const applyColumns = () => {
      const off = heads.map(th => settings.hiddenColumns.includes(columnName(th)));
      const span = Math.max(1, off.filter(x => !x).length);
      heads.forEach((th, i) => { th.hidden = off[i]; });
      for (const r of rows) {
        [...r.row.cells].forEach((td, i) => { td.hidden = !!off[i]; });
        if (r.changelog) r.changelog.cells[0].colSpan = span;
      }
    };
    const boxes = heads.map(th => {
      const name = columnName(th);
      const box = el('input', { type: 'checkbox', checked: !settings.hiddenColumns.includes(name) });
      box.addEventListener('change', () => {
        const hidden = (stored().hiddenColumns || settings.hiddenColumns).filter(n => n !== name);
        if (!box.checked) hidden.push(name);
        save({ hiddenColumns: hidden });
        for (const b of boxes) b.firstChild.checked = !hidden.includes(b.textContent);
        applyColumns();
      });
      return el('label', {}, box, name);
    });

    const bar = el('div', { className: 'vsq-bar' },
      el('label', {}, 'Game version', select),
      ...(rows.some(r => isPre(r.version)) ? [el('label', {}, pre, 'Pre-releases')] : []),
      el('details', {}, el('summary', { textContent: 'Columns' }), el('div', {}, ...boxes)),
      count);
    table.parentElement.before(bar);
    applyRows();
    applyColumns();
  };

  /* ---------- comments ---------- */

  const setupComments = () => {
    const anchor = document.querySelector('h3 > a[name="comments"]');
    if (!anchor) return;
    const head = anchor.parentElement;
    head.classList.add('vsq-comments-head');
    const button = el('button', { type: 'button', className: 'button vsq-toggle' });
    const show = open => {
      root.classList.toggle('vsq-no-comments', !open);
      button.textContent = open ? 'Hide comments' : 'Show comments';
      button.setAttribute('aria-expanded', open);
    };
    button.addEventListener('click', () => {
      save({ comments: root.classList.contains('vsq-no-comments') });
      show(settings.comments);
    });
    head.append(button);
    // A link to one comment opens them for this visit, without changing the saved choice.
    const linked = () => /^#(comments$|cmt-)/.test(location.hash);
    show(settings.comments || linked());
    addEventListener('hashchange', () => {
      if (!linked() || !root.classList.contains('vsq-no-comments')) return;
      show(true);
      const target = document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    });
  };

  /* ---------- dark mode ---------- */

  const AUTHORED = '.tab-content.description, .comments .body, .release-changelog';
  const original = new Map();
  const toRgb = text => { const m = text.match(/[\d.]+/g); return m && m.map(Number); };
  const luminance = ([r, g, b]) => {
    const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const mix = (c, to, amount) => 'rgb(' + c.slice(0, 3).map(v => Math.round(v + (to - v) * amount)).join(' ') + (c.length > 3 ? ' / ' + c[3] : '') + ')';
  const darkBack = text => text.replace(/rgba?\([^)]*\)/g, c => { const v = toRgb(c); return luminance(v) > 0.2 ? mix(v, 0, 0.98) : c; });
  const lightText = text => { const v = toRgb(text); return v && luminance(v) < 0.3 ? mix(v, 255, 0.72) : null; };

  // Mod authors style descriptions inline for a light page. Move those colours, keep the hue.
  const recolor = () => {
    if (original.size) return;
    const jobs = [];
    for (const area of document.querySelectorAll(AUTHORED)) {
      for (const node of area.querySelectorAll('[style], [bgcolor], font[color]')) {
        if (node.closest('.infobox, .gallery, .vsq-bar')) continue;
        const cs = getComputedStyle(node);
        const inline = node.getAttribute('style') || '';
        const set = {};
        if (/background/.test(inline) || node.hasAttribute('bgcolor')) {
          set['background-color'] = darkBack(cs.backgroundColor);
          if (cs.backgroundImage.includes('gradient')) set['background-image'] = darkBack(cs.backgroundImage);
        }
        if (/border/.test(inline)) for (const side of ['top', 'right', 'bottom', 'left']) {
          const v = toRgb(cs.getPropertyValue('border-' + side + '-color'));
          if (v && luminance(v) > 0.2) set['border-' + side + '-color'] = mix(v, 0, 0.7);
        }
        if (/(^|[;\s])color/.test(inline) || node.hasAttribute('color')) {
          const c = lightText(cs.color);
          if (c) set.color = c;
        }
        jobs.push([node, set]);
      }
    }
    for (const [node, set] of jobs) {
      original.set(node, node.getAttribute('style'));
      for (const k in set) node.style.setProperty(k, set[k], 'important');
    }
  };
  const restore = () => {
    for (const [node, style] of original) style === null ? node.removeAttribute('style') : node.setAttribute('style', style);
    original.clear();
  };

  const setupDark = () => {
    const nav = document.getElementById('main-nav');
    const button = el('button', { type: 'button', className: 'vsq-theme' });
    const apply = () => {
      root.classList.toggle('vsq-dark', settings.dark);
      button.textContent = settings.dark ? 'Light mode' : 'Dark mode';
      settings.dark ? recolor() : restore();
    };
    button.addEventListener('click', () => { save({ dark: !settings.dark }); apply(); });
    if (nav) nav.insertBefore(button, nav.lastElementChild);
    apply();
  };

  /* ---------- styles ---------- */

  GM_addStyle(`
.mod .stats { margin-left: 8px; }
.vsq-row { display: flex; gap: 4px; justify-content: flex-end; margin-top: 4px; }
.mod .stats a.vsq-get, .vsq-pre { display: inline-flex; align-items: center; justify-content: center; min-height: 24px; padding: 0 8px; border: 0; border-radius: 4px; font: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.mod .stats a.vsq-get { flex: 1; background: hsl(217 45% 45%); color: #fff; font-variant-numeric: tabular-nums; }
.mod .stats a.vsq-get::before { content: ""; flex: none; width: 14px; height: 14px; margin-right: 5px; background: url(/web/img/download-w.png) center / contain no-repeat; }
.mod .stats a.vsq-get[aria-busy]::before { background: none; border: 2px solid rgb(255 255 255 / .35); border-top-color: #fff; border-radius: 50%; animation: vsq-pulse 1s ease-in-out infinite alternate; }
@keyframes vsq-pulse { to { opacity: .4; } }
@keyframes vsq-spin { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: no-preference) { .mod .stats a.vsq-get[aria-busy]::before { animation: vsq-spin .8s linear infinite; } }
.vsq-get > span { max-width: 11ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.3; }
.mod .stats a.vsq-get:hover { background: hsl(217 45% 38%); }
.vsq-pre { background: #ddd; color: #222; }
.vsq-pre:hover { background: #ccc; }
.vsq-pre[hidden] { display: none; }
:is(.vsq-get, .vsq-pre, .vsq-theme, .vsq-toggle, .vsq-bar summary, .vsq-bar input, .vsq-bar select, #vsq-picker a):focus-visible { outline: 2px solid hsl(217 80% 60%); outline-offset: 2px; }

#vsq-picker { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 200px; max-width: calc(100vw - 16px); max-height: 260px; overflow-y: auto; background: #fff; color: #222; border: 1px solid #999; border-radius: 6px; }
#vsq-picker a { display: flex; justify-content: space-between; gap: 16px; padding: 7px 8px; border-radius: 3px; color: inherit; font-size: 14px; text-decoration: none; font-variant-numeric: tabular-nums; }
#vsq-picker a:hover, #vsq-picker a:focus-visible { background: #e6ecf6; }
#vsq-picker span { opacity: .75; }

.vsq-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; margin-bottom: 12px; }
.vsq-bar label { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; cursor: pointer; }
.vsq-bar select { height: 28px; padding: 0 6px; color: inherit; font: inherit; }
.vsq-bar input { width: 16px; height: 16px; }
.vsq-bar summary { min-height: 28px; line-height: 28px; cursor: pointer; }
.vsq-bar details[open] { order: 1; flex-basis: 100%; }
.vsq-bar details > div { display: flex; flex-wrap: wrap; gap: 4px 20px; }
.vsq-count { color: var(--color-text-weak); font-variant-numeric: tabular-nums; }

.vsq-comments-head { display: flow-root; }
.vsq-toggle { float: right; font-size: 14px; font-weight: normal; }
.vsq-no-comments .vsq-comments-head > span, .vsq-no-comments .vsq-comments-head ~ * { display: none !important; }
.vsq-theme { border: 0; font: inherit; cursor: pointer; }

.vsq-consent { padding: 16px; }
.vsq-consent p { margin-bottom: 12px; }
.vsq-buttons { display: flex; justify-content: space-between; }

.vsq-dark {
  color-scheme: dark; background: #000;
  --color-content-bg: #000; --color-text: #e4e4e4; --color-text-weak: #9a9a9a;
  --color-input: #0d0d0d; --c-input: 0 0%; --c-input-btn: 0 0%; --color-input-btn: #1f1f1f;
  --color-input-disabled: #161616; --color-input-text-disabled: #8a8a8a;
  --color-border: #333; --color-border-tag: #444; --color-border-active: #888;
  --color-link: #8ab4f0; --color-link-active: #b5d0fa;
  --c-mod-bg: 0 0% 5%; --color-backdrop: rgb(0 0 0 / .8);
  --color-input-g: #4c7a1d; --color-input-r: #a13f3f; --color-diff-added: #14521a; --color-diff-removed: #6b2424;
}
.vsq-dark body { background: #000; }
.vsq-dark #main-nav { background: #141414; }
.vsq-dark #main-nav > * { background-color: transparent; }
.vsq-dark #main-nav > :not(.active):hover { background-color: #2a2a2a; }
.vsq-dark #main-nav > .active { background-color: #000; box-shadow: inset 0 2px #97ad52; }
.vsq-dark #main-nav > .submenu > nav { background-color: #141414; }
.vsq-dark #main-nav > .active img { filter: none; }
.vsq-dark footer > ul { background: #000; border-top: 1px solid #222; }
.vsq-dark :is(input, select, textarea, button) { color: var(--color-text); }

.vsq-dark .mod { border-color: #222; box-shadow: none; }
.vsq-dark .mod .moddesc, .vsq-dark body.opaque-desc .mod .moddesc { background-color: #0d0d0d; text-shadow: none; }
.vsq-dark .mod .ribbon-tr { color: #111; }
.vsq-dark .mod .stats img { filter: invert(1); }
/* Logos drawn in black on transparent need an edge to stay visible on black. */
.vsq-dark :is(.mod > a, .tab-content.description > :not(.infobox, .gallery)) img { filter: drop-shadow(0 0 1px rgb(255 255 255 / .8)); }
.vsq-dark .mod .stats a:not(.vsq-get):hover { background: #262626; }
.vsq-dark .vsq-pre { background: #2b2b2b; color: #e4e4e4; }
.vsq-dark .vsq-pre:hover { background: #3a3a3a; }
.vsq-dark #vsq-picker { background: #0d0d0d; color: #e4e4e4; border-color: #444; }
.vsq-dark #vsq-picker a:is(:hover, :focus-visible) { background: #1d2737; }

.vsq-dark .stdtable, .vsq-dark .stdtable :is(th, td:not(.collapsable)) { border-color: #2c2c2c; }
.vsq-dark .stdtable thead th { background-color: #141414; }
.vsq-dark .stdtable > a { color: var(--color-text); }
.vsq-dark .stdtable tbody tr:nth-child(n) { background-color: #000; }
.vsq-dark .stdtable tbody tr[data-assetid]:hover { background-color: #141414; }
.vsq-dark .release-table tr.retracted { background-color: #3d1414 !important; }

.vsq-dark :is(.button, button[type=submit], input[type=submit]) { box-shadow: none; }
.vsq-dark :is(.button, button[type=submit], input[type=submit]):not(:disabled):is(:hover, :active) { background-color: #333; }
.vsq-dark .button.ico-button.mod-dl { background-color: hsl(217 45% 38%); }
.vsq-dark .button.ico-button.mod-dl:hover { background-color: hsl(217 45% 45%); }
.vsq-dark .shine::after { display: none; }

.vsq-dark ul.tabs { border-bottom-color: #333; }
.vsq-dark ul.tabs > li { background-color: #141414; }
.vsq-dark ul.tabs > li:hover { background-color: #262626; }
.vsq-dark ul.tabs > li > * { color: var(--color-text); border-color: transparent; }
.vsq-dark #tab-description:checked ~ .tabs > li:first-child, .vsq-dark #tab-files:checked ~ .tabs > li:nth-child(2) { background-color: #333; }
.vsq-dark main a.external::before { filter: invert(1); }
.vsq-dark main a.external:is([href*="discord."], [href*="ko-fi.com"], [href*="gitlab.com"])::before { filter: grayscale(1) brightness(0) invert(1); }

.vsq-dark .tag:not([style*="background"]) { background-color: #1c1c1c; }
.vsq-dark .tag:not([style*="background"]), .vsq-dark .tag:not([style*="background"]) * { color: #ccc; }
.vsq-dark .tag[style*="background"] { filter: brightness(.8); }
.vsq-dark .tag[style*="background"], .vsq-dark .tag[style*="background"] * { color: #111; }

.vsq-dark .edit-asset h3 { border-bottom-color: #333; }
.vsq-dark :is(.editbox, .file, #followed-mods-settings, .teaminvite) { background: #0d0d0d; border-color: #2c2c2c; }
.vsq-dark .editbox.mandatory { background: #2a1010; color: #f0b4b4; }
.vsq-dark .comment.editbox { background: #0d0d0d; }
.vsq-dark .comment > .title { background: #161616; }
.vsq-dark .comment > .body { background: transparent; }
.vsq-dark .comment.editbox:target { background: #18200c; border-color: #5f7530; }
.vsq-dark .comment.deleted { background: #331313; }
.vsq-dark blockquote { background: #111; border-color: #333; }
.vsq-dark .spoiler, .vsq-dark .spoiler-toggle, .vsq-dark .spoiler-text { background-color: #0d0d0d; color: var(--color-text); border-color: #333; }
.vsq-dark .gallery > .viewport > .stage { background: #0d0d0d; }
.vsq-dark .bg-error { background-color: #3d1414; }
.vsq-dark .bg-success { background-color: #14331a; }
.vsq-dark .bg-warning { background-color: #332c0d; }
.vsq-dark .text-error { color: #f08a80; }
.vsq-dark .text-success { color: #7fc77f; }
.vsq-dark .text-info { color: #7dbde0; }
.vsq-dark a:is(.add, .delete, .download) { background: #1c1c1c; border-color: #444; }

.vsq-dark .chosen-container .chosen-drop { background: #0d0d0d; border-color: #444; }
.vsq-dark .chosen-container .chosen-results { color: var(--color-text); }
.vsq-dark .chosen-container .chosen-results li.no-results { background: #161616; color: #aaa; }
.vsq-dark .chosen-container .chosen-results li:is(.disabled-result, .result-selected) { color: #777; }
.vsq-dark .chosen-container-single .chosen-single { background: #0d0d0d; border-color: #333; color: var(--color-text); box-shadow: none; }
.vsq-dark .chosen-container-multi .chosen-choices { background: #0d0d0d; border-color: #333; }
.vsq-dark .chosen-container-multi .chosen-choices li.search-choice { background: #222; border-color: #444; color: var(--color-text); box-shadow: none; }
.vsq-dark .chosen-container .chosen-choices li.search-field input[type=text] { color: var(--color-text) !important; }
.vsq-dark .rte-autocomplete { background-color: #0d0d0d; border-color: #444; }
.vsq-dark .rte-autocomplete > li > a { color: var(--color-text); }

/* The comment editor is a light iframe with its own icons: invert it as one piece. */
.vsq-dark .tox { --color-content-bg: #fff; --color-input: #fff; }
.vsq-dark :is(.tox-tinymce, .tox-tinymce-aux > *) { filter: invert(1) hue-rotate(180deg); }
`);
  root.classList.toggle('vsq-dark', settings.dark);

  const start = () => {
    for (const step of [setupList, setupFiles, setupComments, setupDark]) {
      try { step(); } catch (err) { console.error('[ModDB Quick Download]', step.name, err); }
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
