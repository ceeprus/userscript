// ==UserScript==
// @name         Sad Panda - Listing Tweaks
// @namespace    ceeprus
// @version      1.2.7
// @description  Filters a torrent list: hide words and uploaders, size/seed/peer/DL limits, mark torrents you opened, row hover, hide columns
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/ceeprus-64.png
// @homepage     https://github.com/ceeprus/userscript
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/sadpanda/sad-panda-tweaks.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/sadpanda/sad-panda-tweaks.user.js
// @supportURL   https://github.com/ceeprus/userscript/issues
// @match        https://e-hentai.org/torrents.php*
// @match        https://exhentai.org/torrents.php*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addValueChangeListener
// @run-at       document-end
// @license      MIT
// ==/UserScript==

(() => {
  'use strict';
  const table = document.querySelector('table.itg');
  if (!table) return;

  const COLS = ['Added', 'Name', 'Gallery', 'Size', 'Seeds', 'Peers', 'DLs', 'Uploader'];
  // [key, label, column]. Size takes units (500M, 1.5G); a bare number is MiB.
  const LIMITS = [['size', 'Size', 3], ['seeds', 'Seeds', 4], ['peers', 'Peers', 5], ['dls', 'DLs', 6]];
  const MODES = [['off', 'Off'], ['dim', 'Dim'], ['color', 'Colour'], ['hide', 'Hide']];
  const DEF = { words: [], users: [], size: ['', ''], seeds: ['', ''], peers: ['', ''], dls: ['', ''], opened: 'dim', color: '#c58af9', hover: true, hide: [] };
  const MAX_OPENED = 20000;

  const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()) : []);
  const digits = (v) => String(v ?? '').replace(/\D/g, '').slice(0, 9);
  const sizeText = (v) => String(v ?? '').replace(/[^\d.kmgtib ]/gi, '').trimStart().slice(0, 12);
  const clean = (k, v) => (k === 'size' ? sizeText(v) : digits(v));
  const MULT = { k: 1 / 1024, m: 1, g: 1024, t: 1024 * 1024 };
  function sizeMiB(text) {
    const m = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*([kmgt]?)(i?b)?/i.exec(text);
    if (!m) return NaN;
    return +m[1] * (m[2] ? MULT[m[2].toLowerCase()] : m[3] ? 1 / 1048576 : 1); // "512 B" is bytes
  }
  const limitVal = (k, v) => (k === 'size' ? sizeMiB(v) : +v);
  function readCfg(v) {
    const o = v && typeof v === 'object' ? v : {};
    const cfg = { words: strings(o.words), users: strings(o.users) };
    for (const [k] of LIMITS) cfg[k] = Array.isArray(o[k]) ? [clean(k, o[k][0]), clean(k, o[k][1])] : ['', ''];
    cfg.opened = MODES.some(([m]) => m === o.opened) ? o.opened : DEF.opened;
    cfg.color = /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : DEF.color;
    cfg.hover = typeof o.hover === 'boolean' ? o.hover : DEF.hover;
    cfg.hide = Array.isArray(o.hide) ? [...new Set(o.hide.filter((i) => Number.isInteger(i) && i >= 0 && i < COLS.length && i !== 1))] : [];
    return cfg;
  }
  const readOpened = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

  let cfg = readCfg(GM_getValue('settings', DEF));
  let opened = readOpened(GM_getValue('opened', {}));
  let peek = false;
  let panel = null;

  const rows = [], byTr = new Map();
  // Auto-pagers (Pagetual and the like) append the next pages' rows later, into this table or a new one.
  function collect() {
    let changed = false;
    for (const tr of document.querySelectorAll('table.itg tr')) {
      if (byTr.has(tr) || tr.cells.length < 8 || !tr.cells[0].classList.contains('itd')) continue;
      const c = tr.cells, link = c[1].querySelector('a');
      const num = (i) => parseInt(c[i].textContent.replace(/\D/g, ''), 10) || 0;
      let id = null;
      try { id = link && new URL(link.href, location.href).searchParams.get('gtid'); } catch {}
      const r = { tr, id, name: c[1].textContent.trim().toLowerCase(), user: c[7].textContent.trim().toLowerCase(), size: sizeMiB(c[3].textContent) || 0, seeds: num(4), peers: num(5), dls: num(6) };
      rows.push(r);
      byTr.set(tr, r);
      changed = true;
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].tr.isConnected) continue;
      byTr.delete(rows[i].tr);
      rows.splice(i, 1);
      changed = true;
    }
    return changed;
  }
  collect();

  function hiddenBy(r, words, users, bounds) {
    if (words.some((w) => r.name.includes(w))) return true;
    if (users.includes(r.user)) return true;
    if (bounds.some(([k, lo, hi]) => r[k] < lo || r[k] > hi)) return true; // NaN (half-typed) never hides
    return cfg.opened === 'hide' && !!opened[r.id];
  }

  const style = document.createElement('style');
  (document.head || document.documentElement).append(style);
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:10px;margin:6px auto;font-size:9pt;';
  const openBtn = Object.assign(document.createElement('input'), { type: 'button', value: 'Filters' });
  const count = document.createElement('span');
  count.style.fontVariantNumeric = 'tabular-nums';
  count.setAttribute('aria-live', 'polite');
  const peekBtn = Object.assign(document.createElement('input'), { type: 'button' });
  for (const b of [openBtn, peekBtn]) b.style.cursor = 'pointer';
  bar.append(openBtn, count, peekBtn);
  table.before(bar);
  openBtn.addEventListener('click', togglePanel);
  peekBtn.addEventListener('click', () => { peek = !peek; apply(); });

  function apply() {
    const words = cfg.words.map((w) => w.toLowerCase()), users = cfg.users.map((u) => u.toLowerCase());
    const bounds = LIMITS.map(([k]) => [k, cfg[k][0] === '' ? -Infinity : limitVal(k, cfg[k][0]), cfg[k][1] === '' ? Infinity : limitVal(k, cfg[k][1])]);
    let n = 0;
    const shown = new Set();
    for (const r of rows) {
      const hide = hiddenBy(r, words, users, bounds);
      n += hide;
      r.tr.toggleAttribute('data-etf-hidden', hide && !peek);
      r.tr.toggleAttribute('data-etf-peek', hide && peek);
      r.tr.toggleAttribute('data-etf-opened', !!opened[r.id]);
      if (!hide || peek) shown.add(r.tr.closest('table'));
    }
    // Auto-pagers add one table per page: drop its repeated header, and the whole table once nothing in it is left.
    for (const t of document.querySelectorAll('table.itg')) {
      t.toggleAttribute('data-etf-more', t !== table);
      t.toggleAttribute('data-etf-empty', t !== table && !shown.has(t));
    }
    count.textContent = n ? `${n} of ${rows.length} hidden` : 'Nothing hidden';
    peekBtn.value = peek ? 'Hide again' : 'Show hidden';
    peekBtn.style.display = n ? '' : 'none';
    const html = document.documentElement.classList; // on the root, so tables an auto-pager adds get it too
    html.toggle('etf-dim', cfg.opened === 'dim');
    html.toggle('etf-color', cfg.opened === 'color');
    html.toggle('etf-hover', cfg.hover);
    style.textContent = `tr[data-etf-hidden],table.itg[data-etf-empty],table.itg[data-etf-more] tr:has(>th){display:none!important}
      tr[data-etf-peek]>td{opacity:.5}
      tr[data-etf-peek]>td:nth-child(2) a{text-decoration:line-through}
      .etf-dim table.itg tr[data-etf-opened]>td{opacity:.45}
      .etf-color table.itg tr[data-etf-opened]>td:nth-child(2) a{color:${cfg.color}!important}
      .etf-hover table.itg tr:has(>td.itd):hover>td{box-shadow:inset 0 0 0 999px rgba(128,128,128,.22)}
      ${cfg.hide.map((i) => `table.itg tr:is(:has(>td.itd),:has(>th))>:nth-child(${i + 1})`).join(',') || ':not(*)'}{display:none!important}`;
  }

  // Only clicks seen since install count: a page can't read browser history.
  function markOpened(e) {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const a = e.target.closest?.('a');
    const row = a && byTr.get(a.closest('tr'));
    if (!row?.id || ![row.tr.cells[1], row.tr.cells[2]].includes(a.closest('td'))) return;
    opened = readOpened(GM_getValue('opened', {})); // another tab may have added some
    opened[row.id] = Date.now();
    const ids = Object.keys(opened);
    if (ids.length > MAX_OPENED) {
      ids.sort((x, y) => opened[x] - opened[y]);
      for (const id of ids.slice(0, ids.length - MAX_OPENED)) delete opened[id];
    }
    GM_setValue('opened', opened);
    apply();
    panel?.sync();
  }
  addEventListener('click', markOpened, true);
  addEventListener('auxclick', markOpened, true);
  let pending = 0;
  new MutationObserver(() => {
    pending ||= requestAnimationFrame(() => {
      pending = 0;
      if (collect()) apply();
    });
  }).observe(document.body, { childList: true, subtree: true });

  function change() {
    apply();
    GM_setValue('settings', cfg);
  }
  GM_addValueChangeListener('settings', (_k, _o, v, remote) => {
    if (!remote) return;
    cfg = readCfg(v);
    apply();
    panel?.sync();
  });
  GM_addValueChangeListener('opened', (_k, _o, v, remote) => {
    if (!remote) return;
    opened = readOpened(v);
    apply();
    panel?.sync();
  });

  function colorPicker({ root = document, box, theme = {} }) {
    const c = { fg: '#ececec', muted: '#a3a3a3', line: 'rgba(255,255,255,.12)', edge: 'rgba(255,255,255,.18)', field: '#262626', radius: 10, font: 'font:13px/1.45 system-ui,sans-serif;', ...theme };
    const h = (tag, css, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.style.cssText = css; el.append(...kids); return el; };
    const icon = (size) => {
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
      for (const d of ['M6 6l12 12', 'M18 6L6 18']) { const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', d); s.append(p); }
      return s;
    };
    const hsvToRgb = (hue, s, v) => {
      const f = (n) => { const k = (n + hue / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); };
      return [f(5), f(3), f(1)];
    };
    const rgbToHsv = (r, g, b) => {
      r /= 255; g /= 255; b /= 255;
      const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
      let hue = 0;
      if (d) hue = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
      return [hue < 0 ? hue + 360 : hue, mx ? d / mx : 0, mx];
    };
    const toHex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
    const fromHex = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
    const clamp01 = (x) => Math.min(1, Math.max(0, x));

    const cp = { h: 0, s: 0, v: 0, target: null };
    const svPad = h('div', 'position:relative;height:130px;border-radius:6px;cursor:crosshair;touch-action:none;', { tabIndex: 0 });
    for (const [k, v] of [['role', 'slider'], ['aria-valuemin', 0], ['aria-valuemax', 100]]) svPad.setAttribute(k, v);
    const svDot = h('span', 'position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;box-sizing:border-box;border:2px solid #fff;border-radius:50%;pointer-events:none;');
    svPad.append(svDot);
    const hueIn = h('input', 'display:block;width:100%;margin:0;', { type: 'range', min: 0, max: 360, step: 1, className: 'hue-strip' });
    const chip = h('span', `flex:none;width:24px;height:24px;box-sizing:border-box;border-radius:6px;border:1px solid ${c.line};`, { className: 'cp-chip' });
    const hexIn = h('input', `${c.font}box-sizing:border-box;flex:0 0 84px;width:84px;min-height:28px;padding:3px 8px;border:1px solid ${c.edge};border-radius:6px;background:${c.field};color:${c.fg};font-family:ui-monospace,Consolas,monospace;font-size:12px;`, { type: 'text', maxLength: 7, spellcheck: false, autocomplete: 'off' });
    const title = h('span', `${c.font}font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:${c.muted};`);
    const closeBtn = h('button', `display:flex;align-items:center;justify-content:center;min-width:24px;min-height:24px;padding:2px;border:1px solid transparent;border-radius:6px;background:transparent;color:${c.fg};cursor:pointer;`, { type: 'button', title: 'Close colour' }, icon(14));
    closeBtn.setAttribute('aria-label', 'Close colour');
    const pop = h('div', `position:absolute;z-index:1;display:none;flex-direction:column;gap:8px;width:202px;box-sizing:border-box;padding:10px;border:1px solid ${c.line};border-radius:${c.radius}px;background:#262626;color:${c.fg};box-shadow:0 8px 30px rgba(0,0,0,.6);`, { className: 'color-pop', role: 'dialog' },
      h('div', 'display:flex;justify-content:space-between;align-items:center;', null, title, closeBtn),
      svPad, hueIn,
      h('div', 'display:flex;align-items:center;gap:6px;', null, chip, hexIn));
    box.append(pop);

    const draw = () => {
      const hex = toHex(hsvToRgb(cp.h, cp.s, cp.v));
      svPad.style.background = `linear-gradient(transparent,#000),linear-gradient(90deg,#fff,hsl(${cp.h} 100% 50%))`;
      svDot.style.left = `${cp.s * 100}%`;
      svDot.style.top = `${(1 - cp.v) * 100}%`;
      svDot.style.borderColor = cp.v > 0.6 && cp.s < 0.5 ? '#000' : '#fff';
      svPad.setAttribute('aria-valuenow', Math.round(cp.s * 100));
      svPad.setAttribute('aria-valuetext', `${hex}, saturation ${Math.round(cp.s * 100)}%, brightness ${Math.round(cp.v * 100)}%`);
      hueIn.value = Math.round(cp.h);
      chip.style.background = hex;
      if (root.activeElement !== hexIn) hexIn.value = hex;
      return hex;
    };
    const apply = () => cp.target?.pick(draw());
    // Capture phase, so a page that stops the press can't keep the popup open. Attached only while open.
    const outside = (e) => {
      if (!e.composedPath().some((n) => n === pop || n === cp.target || n.htmlFor === cp.target.id)) close();
    };
    const close = () => {
      if (!cp.target) return;
      removeEventListener('pointerdown', outside, true);
      cp.target.setAttribute('aria-expanded', 'false');
      cp.target.style.borderColor = c.edge;
      cp.target = null;
      pop.style.display = 'none';
    };
    const open = (sw) => {
      if (cp.target === sw) return close();
      close();
      cp.target = sw;
      addEventListener('pointerdown', outside, true);
      [cp.h, cp.s, cp.v] = rgbToHsv(...fromHex(sw.value));
      title.textContent = sw.label;
      pop.setAttribute('aria-label', sw.label);
      svPad.setAttribute('aria-label', `${sw.label}: saturation and brightness`);
      hueIn.setAttribute('aria-label', `${sw.label}: hue`);
      hexIn.setAttribute('aria-label', `${sw.label}: hex`);
      draw();
      sw.setAttribute('aria-expanded', 'true');
      sw.style.borderColor = c.fg;
      pop.style.display = 'flex';
      // Below the swatch, else above it, kept inside the visible box so a small box doesn't clip it.
      const bl = box.getBoundingClientRect();
      const top = Math.max(bl.top, 0) + 4, bottom = Math.min(bl.bottom, innerHeight) - 4, left = Math.max(bl.left, 0) + 4, right = Math.min(bl.right, innerWidth) - 4;
      const z = box.currentCSSZoom || 1; // measured on screen, written in the page's zoomed px
      svPad.style.height = '130px';
      svPad.style.height = `${Math.max(48, Math.min(130, 130 + (bottom - top) / z - pop.offsetHeight))}px`;
      const r = sw.getBoundingClientRect(), pr = pop.getBoundingClientRect();
      const y = r.bottom + 6 + pr.height <= bottom ? r.bottom + 6 : r.top - 6 - pr.height >= top ? r.top - 6 - pr.height : Math.max(top, bottom - pr.height);
      pop.style.left = `${(Math.max(left, Math.min(r.left, right - pr.width)) - bl.left) / z}px`;
      pop.style.top = `${(y - bl.top) / z}px`;
    };
    const pickAt = (e) => {
      const r = svPad.getBoundingClientRect();
      cp.s = clamp01((e.clientX - r.left) / r.width);
      cp.v = clamp01(1 - (e.clientY - r.top) / r.height);
      apply();
    };
    svPad.addEventListener('pointerdown', (e) => { svPad.setPointerCapture(e.pointerId); pickAt(e); });
    svPad.addEventListener('pointermove', (e) => svPad.hasPointerCapture(e.pointerId) && pickAt(e));
    hueIn.addEventListener('input', () => {
      cp.h = +hueIn.value;
      if (cp.s < 0.05) cp.s = 1; // white, grey and black have no hue to turn
      if (cp.v < 0.05) cp.v = 1;
      apply();
    });
    hexIn.addEventListener('input', () => {
      const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hexIn.value.trim());
      if (!m) return;
      const full = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      [cp.h, cp.s, cp.v] = rgbToHsv(...fromHex(`#${full}`));
      apply();
    });
    hexIn.addEventListener('blur', draw);
    closeBtn.addEventListener('click', () => { const sw = cp.target; close(); sw?.focus(); });

    // Call from the host's keydown: a page key guard can eat keydown before inner listeners run.
    const key = (e) => {
      if (!cp.target) return false;
      const at = root.activeElement;
      if (e.key === 'Escape' || (e.key === 'Tab' && (e.shiftKey ? at === closeBtn : at === hexIn))) {
        e.preventDefault();
        const sw = cp.target;
        close();
        sw.focus();
        return true;
      }
      const step = e.shiftKey ? 0.1 : 0.02, move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (at === svPad && /^( |PageUp|PageDown|Home|End)$/.test(e.key)) return void e.preventDefault(), true;
      if (at !== svPad || !move) return false;
      e.preventDefault();
      cp.s = clamp01(cp.s + move[0]);
      cp.v = clamp01(cp.v + move[1]);
      apply();
      return true;
    };

    // A swatch button with a .value like the native input, firing 'input' when the picker changes it.
    const swatch = (id, label) => {
      const sw = h('button', `flex:0 0 44px;height:28px;padding:3px;box-sizing:border-box;border:1px solid ${c.edge};border-radius:6px;background:${c.field};cursor:pointer;`, { id, type: 'button', title: label, className: 'clr' });
      const fill = h('span', 'display:block;width:100%;height:100%;border-radius:3px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.15);');
      sw.append(fill);
      sw.setAttribute('aria-label', label);
      sw.setAttribute('aria-expanded', 'false');
      sw.label = label;
      let val = '#000000';
      Object.defineProperty(sw, 'value', { get: () => val, set: (v) => { val = v; fill.style.background = v; } });
      sw.pick = (hex) => { if (hex === val) return; sw.value = hex; sw.dispatchEvent(new Event('input')); };
      sw.addEventListener('click', () => { open(sw); if (cp.target === sw) svPad.focus({ preventScroll: true }); });
      return sw;
    };

    const css = `
      .hue-strip{-webkit-appearance:none;appearance:none;height:12px;border-radius:6px;background:linear-gradient(to right,#f00 0%,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,#f00 100%);cursor:pointer}
      .hue-strip::-moz-range-track,.hue-strip::-moz-range-progress{background:transparent}
      .hue-strip::-webkit-slider-runnable-track{height:12px;background:transparent}
      .hue-strip::-moz-range-thumb{width:14px;height:18px;border-radius:4px;background:#fff;border:1px solid rgba(0,0,0,.55)}
      .hue-strip::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:18px;margin-top:-3px;border-radius:4px;background:#fff;border:1px solid rgba(0,0,0,.55)}
      .color-pop [role=slider]:focus-visible,.color-pop input:focus-visible,.color-pop button:focus-visible,.clr:focus-visible{outline:2px solid ${c.fg};outline-offset:2px}
      @media (forced-colors:active){.color-pop [role=slider],.hue-strip,.clr span,.cp-chip{forced-color-adjust:none}}
      @media (pointer:coarse){.clr,.color-pop button,.color-pop input[type=text]{min-height:44px}}`;
    return { swatch, key, close, css };
  }

  const h = (tag, css, props, ...kids) => {
    const el = Object.assign(document.createElement(tag), props);
    if (css) el.style.cssText = css;
    el.append(...kids);
    return el;
  };

  function buildPanel() {
    const c = { bg: '#1f1f1f', fg: '#ececec', muted: '#ababab', field: '#2a2a2a', edge: '#787878', line: '#3a3a3a', danger: '#ff8a80' };
    const font = "font:12px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif;";
    const control = `${font}box-sizing:border-box;margin:0;padding:3px 7px;border:1px solid ${c.edge};border-radius:5px;background:${c.field};color:${c.fg};`;
    const btnCss = `${control}cursor:pointer;background:transparent;`;
    const labelCss = `${font}display:flex;align-items:center;gap:5px;margin:10px 0 4px;font-weight:600;color:${c.fg};`;
    // Tabler outline icons (MIT).
    const ICONS = {
      words: ['M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6'],
      users: ['M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0', 'M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2'],
      limits: ['M14 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M4 6l8 0', 'M16 6l4 0', 'M8 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M4 12l2 0', 'M10 12l10 0', 'M17 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0', 'M4 18l11 0', 'M19 18l1 0'],
      opened: ['M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0', 'M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6'],
      columns: ['M4 6l5.5 0', 'M4 10l5.5 0', 'M4 14l5.5 0', 'M4 18l5.5 0', 'M14.5 6l5.5 0', 'M14.5 10l5.5 0', 'M14.5 14l5.5 0', 'M14.5 18l5.5 0'],
      size: ['M12 6m-8 0a8 3 0 1 0 16 0a8 3 0 1 0 -16 0', 'M4 6v6a8 3 0 0 0 16 0v-6', 'M4 12v6a8 3 0 0 0 16 0v-6'],
      seeds: ['M12 5l0 14', 'M18 11l-6 -6', 'M6 11l6 -6'],
      peers: ['M9 7m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2', 'M16 3.13a4 4 0 0 1 0 7.75', 'M21 21v-2a4 4 0 0 0 -3 -3.85'],
      forget: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12', 'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3'],
      confirm: ['M5 12l5 5l10 -10'],
      close: ['M18 6l-12 12', 'M6 6l12 12'],
      dls: ['M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2', 'M7 11l5 5l5 -5', 'M12 4l0 12'],
    };
    const icon = (name) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '16'], ['height', '16'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
      svg.style.cssText = `flex:none;fill:none;stroke:${c.muted};stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;`;
      for (const d of ICONS[name]) {
        const p = document.createElementNS(svg.namespaceURI, 'path');
        p.setAttribute('d', d);
        svg.append(p);
      }
      return svg;
    };
    const head = (tag, name, word, full, props) => h(tag, labelCss + (tag === 'label' ? 'cursor:pointer;' : ''), { title: full, ...props }, icon(name), word);

    const host = h('etf-panel', 'all:initial;display:block;position:fixed;top:16px;right:16px;z-index:2147483647;width:min(320px,calc(100vw - 32px));color-scheme:dark;');
    const root = host.attachShadow({ mode: 'closed' });
    const box = h('div', `${font}box-sizing:border-box;max-height:calc(100vh - 32px);overflow:auto;padding:8px 12px 12px;border:1px solid ${c.edge};border-radius:10px;background:${c.bg};color:${c.fg};box-shadow:0 8px 28px rgba(0,0,0,.4);position:relative;cursor:grab;touch-action:none;user-select:none;`, { className: 'panel' });
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-labelledby', 'etf-title');
    const cp = colorPicker({ root, box, theme: { fg: c.fg, muted: c.muted, field: c.field, edge: c.edge } });

    const closeBtn = h('button', `${btnCss}display:flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-color:transparent;`, { type: 'button', title: 'Close', className: 'close' }, icon('close'));
    closeBtn.firstChild.style.stroke = 'currentColor';
    closeBtn.setAttribute('aria-label', 'Close');
    const header = h('div', 'display:flex;align-items:center;gap:8px;', null,
      h('h2', `${font}margin:0;flex:1 1 auto;font-size:14px;font-weight:600;color:${c.fg};`, { id: 'etf-title', textContent: 'Torrent filters' }), closeBtn);

    const area = (id, placeholder, full) => {
      const el = h('textarea', `${control}display:block;width:100%;min-height:44px;resize:vertical;cursor:text;user-select:text;`, { id, placeholder, rows: 2, spellcheck: false });
      el.setAttribute('aria-label', full);
      return el;
    };
    const wordsIn = area('etf-words', 'One per line', 'Hide names with');
    const usersIn = area('etf-users', 'One per line', 'Hide uploaders');
    const lines = (t) => [...new Set(t.split('\n').map((s) => s.trim()).filter(Boolean))];
    wordsIn.addEventListener('input', () => { cfg.words = lines(wordsIn.value); change(); });
    usersIn.addEventListener('input', () => { cfg.users = lines(usersIn.value); change(); });

    const numCss = `${control}width:100%;min-width:0;font-variant-numeric:tabular-nums;cursor:text;user-select:text;`;
    // Min/Max share the heading row, so a filled box still says which end it is.
    const colHead = (t) => h('span', `${font}margin:10px 0 0;color:${c.muted};`, { textContent: t, ariaHidden: 'true' });
    const grid = h('div', 'display:grid;grid-template-columns:auto 1fr 1fr;gap:4px 6px;align-items:center;', null,
      head('p', 'limits', 'Limits', 'Min and max limits'), colHead('Min'), colHead('Max'));
    grid.firstChild.style.marginBottom = '0';
    const limitIns = {};
    for (const [k, label] of LIMITS) {
      const ins = [0, 1].map((i) => {
        const el = h('input', numCss, { type: 'text', inputMode: k === 'size' ? 'text' : 'numeric', autocomplete: 'off', spellcheck: false, placeholder: (i ? 'max' : 'min') + (k === 'size' ? ' MiB' : '') });
        el.setAttribute('aria-label', `${label} ${i ? 'maximum' : 'minimum'}`);
        el.addEventListener('input', () => {
          const v = clean(k, el.value);
          if (v !== el.value) el.value = v;
          cfg[k][i] = v;
          change();
        });
        return el;
      });
      limitIns[k] = ins;
      ins[0].id = `etf-${k}-min`;
      grid.append(h('label', `${font}display:flex;align-items:center;gap:5px;padding-right:4px;color:${c.fg};cursor:pointer;`, { htmlFor: ins[0].id }, icon(k), label), ...ins);
    }

    const seg = h('div', `display:flex;border:1px solid ${c.edge};border-radius:5px;overflow:hidden;flex:1 1 auto;`, { role: 'radiogroup' });
    seg.setAttribute('aria-label', 'Opened torrents');
    const segBtns = MODES.map(([m, label]) => {
      const b = h('button', `${font}flex:1 1 0;margin:0;padding:4px 2px;border:0;background:transparent;color:${c.fg};cursor:pointer;`, { type: 'button', textContent: label, className: 'seg' });
      b.setAttribute('role', 'radio');
      b.mode = m;
      b.addEventListener('click', () => { cfg.opened = m; change(); sync(); });
      seg.append(b);
      return b;
    });
    const sw = cp.swatch('etf-color', 'Opened colour');
    sw.addEventListener('input', () => { cfg.color = sw.value; change(); });
    // First press arms for 3 s, the second runs the action; leaving the button disarms it.
    const twoPress = (btn, action) => {
      const disarm = () => { clearTimeout(btn.armed); btn.armed = 0; sync(false); };
      btn.addEventListener('click', () => {
        if (!btn.armed) { btn.armed = setTimeout(disarm, 3000); return sync(false); }
        disarm();
        action();
      });
      btn.addEventListener('blur', () => btn.armed && disarm());
    };
    const forgetBtn = h('button', `${btnCss}display:flex;align-items:center;justify-content:center;flex:none;width:28px;height:26px;padding:0;`, { type: 'button' });
    twoPress(forgetBtn, () => {
      opened = {};
      GM_setValue('opened', opened);
      apply();
      sync(false);
    });

    const check = (label, set, full) => {
      const el = h('input', `margin:0;width:14px;height:14px;accent-color:${c.fg};cursor:pointer;`, { type: 'checkbox' });
      el.addEventListener('change', () => { set(el.checked); change(); });
      return [el, h('label', `${font}display:inline-flex;align-items:center;gap:6px;min-height:24px;color:${c.fg};cursor:pointer;`, { title: full || '' }, el, label)];
    };
    const [hoverIn, hoverRow] = check('Row hover', (v) => { cfg.hover = v; }, 'Light up the row under the pointer');
    const colIns = [];
    const cols = h('div', 'display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;gap:0 8px;');
    COLS.forEach((name, i) => {
      if (i === 1) return; // the name is the row
      const [el, row] = check(name, (v) => { cfg.hide = v ? cfg.hide.filter((x) => x !== i) : [...cfg.hide, i]; });
      el.col = i;
      colIns.push(el);
      cols.append(row);
    });

    const resetBtn = h('button', `${btnCss}padding:3px 8px;`, { type: 'button' });
    twoPress(resetBtn, () => {
      cfg = readCfg(DEF);
      change();
      sync();
    });

    function sync(fields = true) {
      if (fields) {
        if (root.activeElement !== wordsIn) wordsIn.value = cfg.words.join('\n');
        if (root.activeElement !== usersIn) usersIn.value = cfg.users.join('\n');
        for (const [k] of LIMITS) limitIns[k].forEach((el, i) => { if (root.activeElement !== el) el.value = cfg[k][i]; });
        hoverIn.checked = cfg.hover;
        for (const el of colIns) el.checked = !cfg.hide.includes(el.col);
        sw.value = cfg.color;
      }
      for (const b of segBtns) {
        const on = b.mode === cfg.opened;
        b.setAttribute('aria-checked', on);
        b.tabIndex = on ? 0 : -1;
        b.style.background = on ? c.fg : 'transparent';
        b.style.color = on ? c.bg : c.fg;
      }
      sw.hidden = cfg.opened !== 'color';
      if (sw.hidden) cp.close();
      const n = Object.keys(opened).length;
      const state = forgetBtn.armed ? 'confirm' : 'forget';
      if (forgetBtn.dataset.icon !== state) {
        const swap = !!forgetBtn.dataset.icon;
        forgetBtn.dataset.icon = state;
        forgetBtn.replaceChildren(icon(state));
        forgetBtn.firstChild.style.stroke = 'currentColor';
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (swap) forgetBtn.firstChild.animate(still ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'scale(.8)', filter: 'blur(2px)' }, { opacity: 1, transform: 'none', filter: 'none' }], { duration: 150, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
      forgetBtn.title = forgetBtn.armed ? 'Press again to forget' : `Forget opened (${n})`;
      forgetBtn.setAttribute('aria-label', forgetBtn.title);
      forgetBtn.disabled = !n;
      forgetBtn.classList.toggle('armed', !!forgetBtn.armed);
      resetBtn.textContent = resetBtn.armed ? 'Press again to reset' : 'Reset all';
      resetBtn.classList.toggle('armed', !!resetBtn.armed);
    }

    const style = h('style', null, { textContent: `${cp.css}
      textarea::placeholder,input::placeholder{color:${c.muted};opacity:1}
      button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid ${c.fg};outline-offset:2px}
      .seg:focus-visible{outline-offset:-3px}
      .armed{border-color:${c.danger}!important;color:${c.danger}!important}
      :disabled{cursor:not-allowed!important;opacity:.6}
      [hidden]{display:none!important}
      @media (hover:hover) and (pointer:fine){button:not(:disabled):not(.armed):not([aria-checked=true]):hover{background:${c.field}!important}}
      button{transition:transform 140ms ease-out,background-color 150ms ease,color 150ms ease}
      button:active{transform:scale(.97)}
      @media (pointer:coarse){button,input[type=text],label{min-height:44px}.close{width:44px!important;height:44px!important}}
      .panel{transform-origin:top right;animation:etf-in 180ms cubic-bezier(.22,1,.36,1)}
      @keyframes etf-in{from{opacity:0;transform:scale(.95)}}
      @keyframes etf-fade{from{opacity:0}}
      @media (prefers-reduced-motion:reduce){.panel{animation-name:etf-fade}button{transition-property:background-color,color}button:active{transform:none}}` });

    box.append(header,
      h('div', 'display:grid;grid-template-columns:1fr 1fr;gap:0 8px;', null,
        h('div', 'min-width:0;', null, head('label', 'words', 'Words', 'Hide names with', { htmlFor: 'etf-words' }), wordsIn),
        h('div', 'min-width:0;', null, head('label', 'users', 'Uploaders', 'Hide uploaders', { htmlFor: 'etf-users' }), usersIn)),
      grid,
      head('p', 'opened', 'Opened', 'Opened torrents'), h('div', 'display:flex;align-items:center;gap:6px;', null, seg, sw, forgetBtn),
      head('p', 'columns', 'Columns', 'Shown columns'), cols,
      h('div', `display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;padding-top:8px;border-top:1px solid ${c.line};`, null, hoverRow, resetBtn));
    root.append(style, box);

    // Drag from any empty part; the panel eases after the pointer (1:1 under reduced motion). Not saved.
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.composedPath().some((n) => n instanceof Element && n.matches('button,input,textarea,label,.color-pop'))) return;
      const r = host.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      let x = r.left, y = r.top, tx = x, ty = y, last = performance.now(), raf = 0;
      box.setPointerCapture(e.pointerId);
      box.style.cursor = 'grabbing';
      cp.close();
      const put = () => { host.style.left = `${x}px`; host.style.top = `${y}px`; host.style.right = 'auto'; };
      const step = (t) => {
        const k = 1 - Math.exp(-(t - last) / 45);
        last = t;
        x += (tx - x) * k;
        y += (ty - y) * k;
        put();
        raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(step) : (x = tx, y = ty, put(), 0);
      };
      const move = (m) => {
        // Keep 40px on screen so it can always be grabbed back.
        tx = Math.min(Math.max(m.clientX - dx, 40 - r.width), innerWidth - 40);
        ty = Math.min(Math.max(m.clientY - dy, 0), innerHeight - 40);
        if (still) { x = tx; y = ty; put(); } else if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
      };
      const up = () => {
        box.style.cursor = '';
        box.removeEventListener('pointermove', move);
        box.removeEventListener('pointerup', up);
        box.removeEventListener('pointercancel', up);
      };
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerup', up);
      box.addEventListener('pointercancel', up);
    });

    const close = () => {
      cp.close();
      removeEventListener('pointerdown', outside, true);
      host.remove();
      panel = null;
      openBtn.focus({ preventScroll: true });
    };
    const outside = (e) => { if (!e.composedPath().some((n) => n === host || n === openBtn)) close(); };
    addEventListener('pointerdown', outside, true);
    closeBtn.addEventListener('click', close);
    host.addEventListener('keydown', (e) => {
      if (cp.key(e)) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      const i = segBtns.indexOf(root.activeElement), d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (i >= 0 && d) {
        e.preventDefault();
        const b = segBtns[(i + d + segBtns.length) % segBtns.length];
        b.click();
        b.focus();
      }
    });

    sync();
    host.sync = () => sync(true);
    host.close = close;
    host.focusFirst = () => wordsIn.focus({ preventScroll: true });
    host.instant = () => { box.style.animation = 'none'; };
    return host;
  }

  function togglePanel(e) {
    if (panel) return panel.close();
    panel = buildPanel();
    if (e?.type === 'click' && e.detail === 0) panel.instant();
    document.documentElement.append(panel);
    panel.focusFirst();
  }

  apply();
  GM_registerMenuCommand('Torrent filters', togglePanel);
})();
