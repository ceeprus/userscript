// ==UserScript==
// @name         Persistent Subtitles Plus
// @namespace    github.com/ceeprus
// @version      3.10.37
// @description  Applies one saved subtitle style on every site, sized to the player, so the player's own settings can't undo it. Built in for JW Player, Iris (vivarium), Video.js 10, Vidstack (strm.cx) and P-Stream players; on other videos it finds the subtitles itself or you pick them with one click. Uses Century Gothic if you have it; if not, install the free Overlock font from Google Fonts or load any font file from the panel.
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/ceeprus.png
// @homepage     https://github.com/ceeprus/userscript
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/subtitles/persistent-subtitles.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/subtitles/persistent-subtitles.user.js
// @supportURL   https://github.com/ceeprus/userscript/issues
// @license      MIT
// @match        *://*/*
// @exclude      *://challenges.cloudflare.com/*
// @exclude      *://*/cdn-cgi/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_addElement
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==

(() => {
  'use strict';

  const DEFAULTS = {
    size: 100, font: 'Century Gothic', weight: 'bold', color: '#ffffff',
    edge: 'outline', outline: 1.65, outlineColor: '#000000',
    bg: '#000000', bgOpacity: 0, window: '#000000', windowOpacity: 0, sticky: true,
    blur: 0, spacing: 0, lineHeight: 0,
  };
  const EDGES = { outline: 'Outline', drop: 'Drop shadow', soft: 'Soft shadow', none: 'None' };
  const WEIGHT_NAMES = ['', 'Thin', 'Extra light', 'Light', 'Regular', 'Medium', 'Semibold', 'Bold', 'Extra bold', 'Black'];
  // Overlock Bold is a free (OFL) stand-in for anyone without the chosen font.
  const FALLBACK = '"Overlock",sans-serif';
  const FONTS = ['Century Gothic', 'Arial', 'Trebuchet MS', 'Verdana', 'Tahoma', 'Georgia', 'Segoe UI'];

  const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const num = (v, lo, hi, d) => (v !== null && v !== '' && Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
  // Stored values come back through GM storage from any tab, so every field is checked before it reaches CSS.
  const cleanName = (v) => Array.from(String(v).replace(/["'\\;{}<>]/g, '').trim()).slice(0, 60).join('').trim();
  const readSettings = () => clean({ ...DEFAULTS, ...GM_getValue('style', {}) });
  function clean(s) {
    return {
      size: num(s.size, 50, 200, DEFAULTS.size),
      font: cleanName(s.font) || DEFAULTS.font,
      weight: typeof s.weight === 'number' ? num(s.weight, 1, 1000, 700) : s.weight === 'normal' ? 'normal' : 'bold',
      color: hex(s.color, DEFAULTS.color),
      edge: Object.hasOwn(EDGES, s.edge) ? s.edge : DEFAULTS.edge,
      outline: num(s.outline, 0.5, 4, DEFAULTS.outline),
      outlineColor: hex(s.outlineColor, DEFAULTS.outlineColor),
      bg: hex(s.bg, DEFAULTS.bg),
      bgOpacity: num(s.bgOpacity, 0, 100, 0),
      window: hex(s.window, DEFAULTS.window),
      windowOpacity: num(s.windowOpacity, 0, 100, 0),
      sticky: s.sticky !== false,
      blur: num(s.blur, 0, 100, 0),
      spacing: num(s.spacing, -5, 20, 0),
      lineHeight: num(s.lineHeight, 0, 200, 0) < 100 ? 0 : num(s.lineHeight, 0, 200, 0), // under 100% means Auto
    };
  }
  let settings = readSettings();

  // A font file picked in the panel, kept as a data: URL: Firefox hides installed fonts from pages unless embedded.
  const MAX_FONT = 5 * 1024 * 1024;
  function readFontFile() {
    const f = GM_getValue('fontFile', null);
    if (!f || typeof f.url !== 'string' || !/^data:[\w.+/-]*;base64,[A-Za-z0-9+/=]+$/.test(f.url)) return null;
    const family = cleanName(f.family);
    if (!family) return null;
    if (f.weight === undefined) { // saved before weights were read: read them once and keep them
      f.weight = fontWeights(Uint8Array.from(atob(f.url.slice(f.url.indexOf(',') + 1)), (ch) => ch.charCodeAt(0)).buffer) || false;
      GM_setValue('fontFile', f);
    }
    const w = f.weight;
    return { family, url: f.url, weight: Array.isArray(w) && w.length === 2 && w.every((x) => Number.isInteger(x) && x >= 1 && x <= 1000) && w[0] <= w[1] ? w : null };
  }
  // The weights a TTF/OTF file holds: the wght axis of a variable font, else OS/2 usWeightClass. WOFF/WOFF2 are compressed: null.
  function fontWeights(buf) {
    try {
      const d = new DataView(buf), tag = d.getUint32(0);
      if (tag !== 0x00010000 && tag !== 0x4f54544f && tag !== 0x74727565) return null; // 1.0, OTTO, true
      let os2 = null, fvar = null;
      for (let i = 0, count = d.getUint16(4); i < count; i++) {
        const r = 12 + i * 16, t = d.getUint32(r);
        if (t === 0x4f532f32) os2 = d.getUint32(r + 8);
        else if (t === 0x66766172) fvar = d.getUint32(r + 8);
      }
      const ok = (x) => Math.min(1000, Math.max(1, Math.round(x)));
      if (fvar !== null) {
        const axes = fvar + d.getUint16(fvar + 4), size = d.getUint16(fvar + 10);
        for (let i = 0, count = d.getUint16(fvar + 8); i < count; i++) {
          const a = axes + i * size;
          if (d.getUint32(a) === 0x77676874) return [ok(d.getInt32(a + 4) / 65536), ok(d.getInt32(a + 12) / 65536)];
        }
      }
      const w = os2 === null ? 0 : d.getUint16(os2 + 4);
      return w >= 1 && w <= 1000 ? [w, w] : null;
    } catch {
      return null;
    }
  }
  let fontFile = readFontFile();

  const rgba = (h, pct) => `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${pct / 100})`;
  // Shadow looks come from the P-Stream player (MIT).
  const SHADOWS = {
    drop: '.104em .104em .1875em rgba(0,0,0,.9)', soft: '0 .083em .167em rgba(0,0,0,.5)',
  };
  // Weights a font is known to have. A loaded file's are read from it, so a one-weight file is never faked bold.
  const BUILT_IN = {}; /*@weights*/
  const weightsOf = (font) => (fontFile?.family === font && fontFile.weight) || BUILT_IN[font] || null;
  const weightNum = (w) => (typeof w === 'number' ? w : w === 'normal' ? 400 : 700);
  const cssWeight = (s) => { const w = weightsOf(s.font), n = weightNum(s.weight); return w ? Math.min(w[1], Math.max(w[0], n)) : n; };
  const strokeFloor = (s) => `${+(2.5 * s.outline / 1.65).toFixed(2)}px`; // 2.5px at the default width
  // Text and edge rules shared by the captions and the panel preview; `px` turns a 720p pixel into the target unit.
  function cueRules(s, px) {
    // paint-order hides the stroke's inner half, so it is doubled; the floor stops grey edges in small players.
    const edge = s.edge === 'outline'
      ? `-webkit-text-stroke:max(${px(s.outline * 2)},${strokeFloor(s)}) ${s.outlineColor}!important;paint-order:stroke fill!important;text-shadow:none!important;`
      : `-webkit-text-stroke:0!important;text-shadow:${SHADOWS[s.edge] ?? 'none'}!important;`;
    // Optional extras stay out of the CSS at their defaults, so players keep their own spacing.
    const extras = (s.spacing ? `letter-spacing:${s.spacing / 100}em!important;` : '')
      + (s.lineHeight ? `line-height:${s.lineHeight / 100}!important;` : '')
      + (s.blur ? `backdrop-filter:blur(${px(s.blur * 0.64)})!important;` : '');
    return `color:${s.color}!important;background-color:${rgba(s.bg, s.bgOpacity)}!important;font-family:"${s.font}",${FALLBACK}!important;font-weight:${cssWeight(s)}!important;font-style:normal!important;font-variant:normal!important;${edge}${extras}`;
  }
  // Sizes are px on a 720px-tall player; cqh is the player height (the viewport when the mini player floats).
  // Century Gothic's line height is 1.2124em: 38px of line height is a 31.34px font.
  const cqh = (v) => `${(v / 7.2).toFixed(4)}cqh`;
  // Own sheet, so slider changes don't make the browser decode the font again.
  const fontCss = () => `/*@font-face*/${fontFile ? `@font-face{font-family:"${fontFile.family}";${fontFile.weight ? `font-weight:${fontFile.weight.join(' ')};` : ''}src:url(${fontFile.url})}` : ''}`;
  // Iris (vivarium.st): cues sit in a 92%-wide inline-size container, so 720p px become cqw of a 16:9 player.
  const IRIS = '[data-player][data-p]';
  const cqw = (v) => `${(v / 11.776).toFixed(4)}cqw`;
  // Video.js 10 players (media-container) draw cues from --media-user-* variables, so setting those keeps their own
  // layout. They live on the captions box because --overlay-height, which sizes them, is set there.
  const VJS = 'media-container [data-captions]';
  const vjs = (v) => `calc(var(--overlay-height,360px)*${(v / 720).toFixed(5)})`;
  // Vidstack (strm.cx): its captions box sets --overlay-height too, but has no stroke variable, so the cue is styled directly.
  const VDS = 'media-player .vds-captions';
  // P-Stream forks (basement.rest, cinezo): one p per cue in a box whose bottom jumps when the controls show; no native tracks.
  const PSTREAM = '.popout-location', PSB = `${PSTREAM} .transition-\\[bottom\\]`;
  const ART = '.art-video-player .art-subtitle'; // ArtPlayer (MIT) draws each line as .art-subtitle-line
  // YouTube sizes each caption window in px from its own font, so a bigger font would wrap or clip inside it.
  const YT = '.html5-video-player';
  const ROOTS = `.jwplayer, ${IRIS}, media-container, media-player, ${PSTREAM}, ${YT}`;
  // Panel looks taken from each player's own settings menu. Backgrounds are a little denser
  // than the players' because the panel holds more text.
  const SKINS = [
    [IRIS, { bg: 'rgba(14,14,16,.8)', line: 'transparent', radius: 12, blur: 'blur(20px) saturate(1.6)', shadow: '0 18px 44px -12px rgba(0,0,0,.6)', accent: '#e6e6e6', onAccent: '#080808' }],
    [PSTREAM, { bg: 'rgba(0,0,0,.92)', line: 'rgb(30,30,30)', radius: 16, blur: 'blur(16px)',accent: '#5a62eb', onAccent: '#ffffff' }],
    ['media-player', { bg: 'rgba(0,0,0,.75)', line: 'rgba(255,255,255,.1)', radius: 6, blur: 'blur(16px)', accent: '#f5f5f5', onAccent: '#0a0a0a' }],
  ];
  function vjsCss(s) {
    return `${VJS}{--media-cue-font-size:max(12px,${vjs(38 / 1.2124 * s.size / 100)})!important;--media-user-font-family:"${s.font}",${FALLBACK}!important;--media-user-font-weight:${cssWeight(s)}!important;--media-user-font-variant:normal!important;--media-user-text-color:${s.color}!important;--media-user-text-bg:${rgba(s.bg, s.bgOpacity)}!important;--media-user-display-bg:${rgba(s.window, s.windowOpacity)}!important;--media-user-text-shadow:${SHADOWS[s.edge] ?? 'none'}!important;--media-user-text-stroke-width:${s.edge === 'outline' ? `max(${vjs(s.outline * 2)},${strokeFloor(s)})` : '0px'}!important;--media-user-text-stroke-color:${s.outlineColor}!important;--media-cue-backdrop:none!important;${s.sticky ? '--cue-shift:0px!important;' : ''}}`;
  }
  // Iris's cue box is 92% of the player wide (it is the cqw container, so it can't shrink): the window goes on the line
  // itself, under the text background, with a little side room.
  // Two layers, since background-clip on the colour follows the last image layer.
  const irisWindow = (s) => {
    if (!s.windowOpacity) return '';
    const fill = (hex, pct) => `linear-gradient(${rgba(hex, pct)},${rgba(hex, pct)})`;
    return `background-color:transparent!important;background-image:${fill(s.bg, s.bgOpacity)},${fill(s.window, s.windowOpacity)}!important;background-clip:content-box,border-box!important;padding:.05em .3em!important;`;
  };
  function captionCss(s) {
    const cue = '.jwplayer .jw-captions.jw-captions-enabled';
    return `.jwplayer:not(.jw-flag-floating) .jw-wrapper{container-type:size}
${cue}{font-size:${cqh(38 / 1.2124 * s.size / 100)}!important;${s.sticky ? 'max-height:unset!important;' : ''}}
${cue} .jw-text-track-cue{${cueRules(s, cqh)}}
${cue} .jw-text-track-display{background-color:${rgba(s.window, s.windowOpacity)}!important}
${IRIS} span[data-cue]{font-size:${cqw(38 / 1.2124 * s.size / 100)}!important;line-height:normal!important;${cueRules(s, cqw)}${irisWindow(s)}}
${s.sticky ? `${IRIS} div:has(> span[data-cue]){transform:none!important}` : ''}`;
  }

  // Any other player: a per-site rule names the caption element, and sizes follow the video picture's height (--ps-h).
  const px720 = (v) => `calc(var(--ps-h,720px)*${(v / 720).toFixed(5)})`;
  const SAFE_SEL = /^[\w\s\-[\]="'.#:>()*,+~]{1,300}$/;
  // A bare tag like "span" would restyle every span on the site, so a rule needs a class or attribute somewhere.
  const usable = (sel) => SAFE_SEL.test(sel) && /[.[]/.test(sel);
  function readRule(site) {
    const r = GM_getValue('siteRules', {})?.[site];
    if (!r || typeof r.cue !== 'string' || !usable(r.cue)) return null;
    try {
      document.querySelector(r.cue); // throws on a selector like "a[" that the character check lets through
    } catch {
      return null;
    }
    return { cue: r.cue, auto: r.auto === true };
  }
  function extraCss(s, rule) {
    const size = 38 / 1.2124 * s.size / 100;
    // Native captions ignore text-stroke, so their outline is eight shadows around the glyph.
    const w = (s.outline / size).toFixed(4), d = (s.outline / size * 0.7071).toFixed(4), c = s.outlineColor;
    const ring = s.edge !== 'outline' ? '' : `text-shadow:${[[-w, 0], [w, 0], [0, -w], [0, w], [-d, -d], [d, -d], [-d, d], [d, d]].map(([x, y]) => `${c} ${x}em ${y}em`).join(',')}!important;`;
    // Unknown layouts give no separate window box, so Window colours the line box itself; 12px keeps tiny players readable.
    const fontSize = `max(12px,${px720(size)})`;
    const win = s.windowOpacity > 0 ? `background-color:${rgba(s.window, s.windowOpacity)}!important;` : '';
    return `${vjsCss(s)}
${VDS} [data-part=cue]{font-size:max(12px,${vjs(size)})!important;line-height:normal!important;${cueRules(s, vjs)}}
${VDS} [data-part=cue-display]{background-color:${rgba(s.window, s.windowOpacity)}!important}
${s.sticky ? `${PSB}{bottom:1rem!important}` : ''}
${PSB} p.leading-normal{font-size:${fontSize}!important;line-height:normal!important;background-color:${rgba(s.window, s.windowOpacity)}!important;backdrop-filter:none!important;}
${PSB} p.leading-normal > span{${cueRules(s, px720)}}
${ART}{font-size:${fontSize}!important;line-height:normal!important}
${ART} > *{${cueRules(s, px720)}${win ? `${win}padding:0 .2em!important;` : ''}}
${YT} .caption-window{width:auto!important;height:auto!important;background-color:${rgba(s.window, s.windowOpacity)}!important}
${YT} .caption-window[style*="left: 50%"]{left:0!important;right:0!important;width:fit-content!important;margin-left:auto!important;margin-right:auto!important}
${YT} .ytp-caption-segment{font-size:${fontSize}!important;line-height:normal!important;${cueRules(s, px720)}}
.ps-float{opacity:0;transition:opacity 150ms ease}.ps-float.on,.ps-float:hover,.ps-float:focus-visible{opacity:1}@media (hover:none){.ps-float{opacity:.8}}
video::cue{font-size:${fontSize}!important;${cueRules(s, px720)}${ring}${win}}
${rule ? `${rule.cue}{font-size:${fontSize}!important;line-height:normal!important;white-space:pre-wrap!important;${cueRules(s, px720)}${win ? `${win}padding:0 .2em!important;box-decoration-break:clone!important;` : ''}}` : ''}`;
  }

  // JW keeps the chosen track in the embed site's own storage, which differs per mirror and per parent site.
  // Copying it through userscript storage makes one choice shared by every site.
  let tracking = false;
  function rememberTrack() {
    if (tracking) return;
    tracking = true;
    try {
      const store = window.localStorage;
      const KEY = 'jwplayer.captionLabel';
      const saved = GM_getValue(KEY);
      if (typeof saved === 'string') store.setItem(KEY, saved);
      // JW writes with plain property assignment, which setItem hooks can't see, so compare instead.
      // Only this tab's own changes are written, so an older choice in another tab can't overwrite a newer one.
      let last = typeof saved === 'string' ? saved : null;
      const keep = () => {
        const v = store.getItem(KEY);
        if (v !== null && v !== last) GM_setValue(KEY, (last = v));
      };
      setInterval(keep, 2000);
      window.addEventListener('pagehide', keep);
    } catch {} // sandboxed iframe without allow-same-origin: JW can't remember a track there either
  }

  function start() {
    const fontSheet = GM_addStyle(fontCss());
    const sheet = GM_addStyle(captionCss(settings));
    let rule = readRule(host);
    const extraSheet = GM_addStyle(extraCss(settings, rule));
    const sizeSheet = GM_addStyle('');
    GM_addValueChangeListener('style', () => {
      settings = clean({ ...readSettings(), ...pending });
      sheet.textContent = captionCss(settings);
      extraSheet.textContent = extraCss(settings, rule);
      panel?.sync();
      relayout();
    });
    GM_addValueChangeListener('siteRules', () => {
      rule = readRule(host);
      extraSheet.textContent = extraCss(settings, rule);
      panel?.sync();
    });
    const saveRule = (cue, auto) => {
      const all = GM_getValue('siteRules', {});
      const next = { ...(all && typeof all === 'object' ? all : {}) };
      if (cue) next[host] = { cue, auto };
      else delete next[host];
      GM_setValue('siteRules', next);
    };

    // The biggest video sets --ps-h to its picture height, so 720p sizes scale like a video renderer's.
    const biggestVideo = () => [...videos].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    function updateSize() {
      const v = biggestVideo();
      if (!v) return;
      const r = v.getBoundingClientRect(), ar = v.videoWidth && v.videoHeight ? v.videoHeight / v.videoWidth : 0;
      const ph = (ar ? Math.min(r.height, r.width * ar) : r.height) / (v.currentCSSZoom || 1); // page zoom scales the captions again
      sizeSheet.textContent = ph > 0 ? `:root{--ps-h:${ph.toFixed(1)}px}` : '';
    }
    const sizeWatch = new ResizeObserver(updateSize), seen = new WeakSet();
    function trackVideos() {
      for (const v of videos) {
        if (seen.has(v)) continue;
        seen.add(v);
        sizeWatch.observe(v);
        v.addEventListener('loadedmetadata', updateSize);
        v.addEventListener('durationchange', addFloat); // a long video gets the button once its length is known
        v.addEventListener('timeupdate', () => autoFind(v));
      }
    }

    // Players that draw a text track themselves: find the element showing the current cue's text.
    // timeupdate fires about 4 times a second: a line missed twice isn't searched for again until the next one.
    // The second look catches players that draw the line a frame after the cue starts.
    // shortcut: a player drawing over ~0.5 s late is missed, key the memo on time since cue start if one shows up
    let lastMiss = '', tried = '';
    function autoFind(video) {
      if ((rule && !rule.auto) || video.closest(ROOTS)) return;
      let text = '';
      for (const t of video.textTracks) {
        if (t.mode !== 'hidden' || (t.kind !== 'subtitles' && t.kind !== 'captions') || !t.activeCues?.length) continue;
        // getCueAsHTML decodes entities and drops tags; players split lines into separate elements, so spaces don't count.
        text = [...t.activeCues].map((c) => c.getCueAsHTML?.().textContent ?? c.text ?? '').join('').replace(/\s+/g, '');
        break;
      }
      if (text.length < 2 || text === lastMiss || (rule && document.querySelector(rule.cue))) return;
      let scope = video;
      for (let i = 0; i < 4 && scope.parentElement && scope.parentElement !== document.body; i++) scope = scope.parentElement;
      const el = [...scope.querySelectorAll('*')].filter((e) => e !== video && e.textContent.replace(/\s+/g, '') === text && overVideo(e)).pop();
      lastMiss = el || text !== tried ? '' : text;
      tried = text;
      // Build-hashed classes are a last resort here: an auto rule that stops matching is found again.
      const sel = el && (selectorFor(el) || selectorFor(el, true));
      if (sel && sel !== rule?.cue) saveRule(sel, true);
    }
    // Captions sit on the picture; a transcript list beside the player has the same text but not the place.
    const overVideo = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && [...videos].some((v) => {
        const b = v.getBoundingClientRect();
        return r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
      });
    };
    // Hashed class names change with every site build, so only data attributes and plain lowercase classes are kept.
    function part(el, loose) {
      const attrs = [...el.attributes].filter((a) => /^data-[a-z-]{1,24}$/.test(a.name)).slice(0, 2).map((a) => `[${a.name}]`);
      const classes = [...el.classList].filter((c) => (loose ? /^[A-Za-z][\w-]{2,40}$/ : /^[a-z][a-z-]{2,30}$/).test(c)).slice(0, 2).map((c) => `.${c}`);
      return el.localName + attrs.join('') + classes.join('');
    }
    function selectorFor(el, loose) {
      let sel = part(el, loose);
      for (let node = el, i = 0; i < 4; i++) {
        const hits = document.querySelectorAll(sel);
        if (hits.length <= 4 && [...hits].includes(el) && /[.[]/.test(sel)) return SAFE_SEL.test(sel) ? sel : null;
        node = node.parentElement;
        if (!node || node === document.body) break;
        sel = `${part(node, loose)} ${sel}`;
      }
      return null;
    }

    // Pick mode: the next click names the subtitle text under it. Captions often ignore the pointer,
    // so the text is found by position, not by the click target.
    function textAt(x, y) {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
      let best = null, area = Infinity;
      for (let n; (n = walk.nextNode());) {
        if (!n.data.trim()) continue;
        range.selectNodeContents(n);
        for (const r of range.getClientRects())
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && r.width * r.height < area) {
            area = r.width * r.height;
            best = n.parentElement;
          }
      }
      return best;
    }
    let lastToast = null;
    function note(msg, ms = 2500) {
      lastToast?.remove(); // one at a time, so a new one never sits over an older one
      const toast = lastToast = h('div', 'all:initial;position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483647;width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;padding:8px 14px;border-radius:8px;background:#1f1f1f;color:#ececec;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);', { textContent: msg, className: 'ps-toast' });
      (document.fullscreenElement || document.body).append(toast);
      if (ms) setTimeout(() => toast.remove(), ms);
      return toast;
    }
    let picking = false, stopPick = null;
    function pick() {
      if (picking) return;
      picking = true;
      panel?.close(); // its key guard would take the Escape that cancels picking
      const toast = note('Click the subtitle text while it shows. Esc cancels.', 0);
      const block = (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const presses = ['pointerdown', 'mousedown', 'pointerup', 'mouseup'];
      const done = (msg) => {
        picking = false;
        stopPick = null;
        for (const t of presses) window.removeEventListener(t, block, true);
        window.removeEventListener('click', onClick, true);
        window.removeEventListener('keydown', onKey, true);
        toast.textContent = msg;
        setTimeout(() => toast.remove(), 2500);
      };
      const onClick = (e) => {
        if (!e.detail) return; // Space or Enter on a focused control: let the player have it
        block(e);
        const el = textAt(e.clientX, e.clientY);
        if (el?.closest('.ps-toast')) return; // a press on the hint keeps picking
        const on = el && overVideo(el), sel = on && selectorFor(el);
        if (sel) saveRule(sel, false);
        done(sel ? 'Subtitles picked for this site.' : on ? 'That text has nothing stable to remember it by.' : el ? 'That text is not on a video.' : 'No text there. Pick again while the subtitle shows.');
      };
      const onKey = (e) => {
        if (e.key !== 'Escape') return;
        block(e);
        done('Cancelled.');
      };
      stopPick = () => done('Cancelled.');
      for (const t of presses) window.addEventListener(t, block, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKey, true);
    }
    GM_addValueChangeListener('fontFile', () => {
      fontFile = readFontFile();
      fontSheet.textContent = fontCss();
      panel?.sync();
    });

    // JW positions cues in px measured at render time and re-measures only on resize or play state changes,
    // so a new size or a late-loading font leaves paused captions misplaced until it is told to resize.
    function relayout() {
      for (const el of document.querySelectorAll('.jwplayer[id]')) {
        try {
          const api = unsafeWindow.jwplayer?.(el.id), { width, height } = api?.getConfig?.() ?? {};
          if (width != null && height != null) api.resize(width, height); // same size: JW re-measures, layout unchanged
        } catch {}
      }
    }
    document.fonts?.addEventListener('loadingdone', (e) => {
      if (e.fontfaces?.some((f) => f.family.replace(/"/g, '').toLowerCase() === settings.font.toLowerCase())) relayout();
    });

    function h(tag, css, props, ...kids) {
      const el = document.createElement(tag);
      if (css) el.style.cssText = css;
      if (props) Object.assign(el, props);
      el.append(...kids);
      return el;
    }
    function addSheet(root, css) {
      try {
        GM_addElement(root, 'style', { textContent: css });
        return;
      } catch {}
      root.append(h('style', null, { textContent: css }));
    }
    const svgIcon = (paths, size = 18) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', size], ['height', size], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
      svg.style.cssText = 'display:block;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;';
      for (const d of paths) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', d);
        svg.append(p);
      }
      return svg;
    };
    const STYLE_ICON = ['M3 6h18v12H3z', 'M7 14h4', 'M13 14h4', 'M7 10h10'];

    let panel = null;
    let blocked = ''; // a loaded font this page refused, kept through later redraws
    // Panel changes apply here at once; storage, which every open tab listens to, gets one write per pause.
    // Only the fields changed here are written, so another tab's change during the pause survives.
    let saveTimer = 0, pending = {};
    const flush = () => {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = 0;
      const patch = pending;
      pending = {};
      GM_setValue('style', clean({ ...readSettings(), ...patch }));
    };
    window.addEventListener('pagehide', flush);
    const put = (patch) => {
      Object.assign(pending, patch);
      settings = clean({ ...settings, ...patch });
      sheet.textContent = captionCss(settings);
      extraSheet.textContent = extraCss(settings, rule);
      panel?.sync();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(flush, 300);
    };

    // Same look as Hide My Info: inline CSSOM for everything needed to use it, the sheet only adds polish.
    function buildPanel(player, opener, instant) {
      // Always dark, since it sits on the video, and dressed like the player's own menu (measured live).
      const skin = SKINS.find(([sel]) => player.closest?.(sel))?.[1] || {};
      const c = { bg: '#1f1f1f', fg: '#ececec', muted: '#b4b4b4', field: 'rgba(255,255,255,.08)', edge: 'rgba(255,255,255,.36)', line: '#3a3a3a',
        accent: '#ececec', onAccent: '#1f1f1f', radius: 10, blur: 'none', shadow: '0 8px 24px rgba(0,0,0,.35)', ...skin };
      const font = "font:13px/1.45 system-ui,-apple-system,'Segoe UI',sans-serif;";
      const control = `${font}box-sizing:border-box;margin:0;padding:6px 10px;border:1px solid ${c.edge};border-radius:6px;`;
      const fieldCss = `${control}display:block;width:100%;min-width:0;background:${c.field};color:${c.fg};`;
      const btnCss = `${control}cursor:pointer;background:transparent;color:${c.fg};`;

      // Inside the player, so it stays visible in fullscreen.
      const host = h('persistent-subtitles-panel', 'all:initial;direction:ltr;color-scheme:dark;display:flex;flex-direction:column;position:absolute;top:12px;right:12px;z-index:2147483647;width:min(380px,calc(100% - 24px));max-height:calc(100% - 72px);'); // stops above JW's control bar
      const root = host.attachShadow({ mode: 'closed' });
      addSheet(root, `
        button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid ${c.fg};outline-offset:2px}
        @media (hover:hover) and (pointer:fine){button:not(.primary):hover{background:${c.field}!important}select:hover{border-color:${c.fg}!important}.seg:hover input:not(:checked)+span{background:${c.field}!important}.clr:hover{border-color:${c.fg}!important}.undo:hover{color:${c.fg}!important;background:${c.field}!important}}
        select,.seg span{transition:background-color 150ms ease,border-color 150ms ease}
        select{cursor:pointer}
        option{background:#1f1f1f;color:#ececec}
        select,input[type=text]{background-color:#262626!important}
        .body{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.3) transparent}
        input[type=range]{-webkit-appearance:none;appearance:none;height:24px;background:transparent}
        input[type=range]::-moz-range-track{height:4px;border-radius:2px;background:rgba(255,255,255,.2)}
        input[type=range]::-moz-range-progress{height:4px;border-radius:2px;background:${c.accent}}
        input[type=range]::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:${c.accent};transition:transform 120ms ease-out}
        input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:rgba(255,255,255,.2)}
        input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border:0;border-radius:50%;background:${c.accent};transition:transform 120ms ease-out}
        input[type=range]:active::-moz-range-thumb{transform:scale(1.15)}
        input[type=range]:active::-webkit-slider-thumb{transform:scale(1.15)}
        input[type=range]:focus-visible{border-radius:4px}
        .hue-strip{height:12px!important;border-radius:6px;background:linear-gradient(to right,#f00 0%,#ff0 17%,#0f0 33%,#0ff 50%,#00f 67%,#f0f 83%,#f00 100%)!important}
        .hue-strip::-moz-range-track,.hue-strip::-moz-range-progress{background:transparent!important}
        .hue-strip::-webkit-slider-runnable-track{height:12px!important;background:transparent!important}
        .hue-strip::-moz-range-thumb{width:14px!important;height:18px!important;border-radius:4px!important;background:#fff!important;border:1px solid rgba(0,0,0,.55)!important}
        .hue-strip::-webkit-slider-thumb{width:14px!important;height:18px!important;margin-top:-3px!important;border-radius:4px!important;background:#fff!important;border:1px solid rgba(0,0,0,.55)!important}
        @media (forced-colors:active){.color-pop [role=slider],.hue-strip,.clr span,.preview,.cp-chip{forced-color-adjust:none}
          input[type=range]::-moz-range-track,input[type=range]::-webkit-slider-runnable-track{background:CanvasText!important}
          input[type=range]::-moz-range-progress,input[type=range]::-moz-range-thumb,input[type=range]::-webkit-slider-thumb{background:Highlight!important}}
        .color-pop [role=slider]:focus-visible{outline:2px solid ${c.fg};outline-offset:2px}
        input[type=range]{cursor:pointer}
        .seg:has(input:focus-visible) span{outline:2px solid ${c.fg};outline-offset:1px}
        @media (pointer:coarse){button,input[type=text],select,.seg span,input[type=range]:not(.hue-strip){min-height:44px}.close{min-width:44px}}
        button{transition:transform 140ms cubic-bezier(0.23,1,0.32,1),background-color 150ms ease,border-color 150ms ease,color 150ms ease}
        button:active{transform:scale(.97)}
        .panel{transform-origin:top right;animation:ps-in 180ms cubic-bezier(.22,1,.36,1)}
        @keyframes ps-in{from{opacity:0;transform:scale(.95)}}
        @keyframes ps-fade{from{opacity:0}}
        @media (prefers-reduced-motion:reduce){.panel{animation-name:ps-fade}button{transition-property:background-color,border-color,color}button:active{transform:none}input[type=range]:active::-moz-range-thumb{transform:none}input[type=range]:active::-webkit-slider-thumb{transform:none}}
        .compact .row{min-height:26px!important;margin-top:2px!important}
        .compact .preview{display:none!important}
        .panel.compact{background-image:linear-gradient(rgba(0,0,0,.85),rgba(0,0,0,.85))!important}
        .compact .head{padding:6px 12px 2px 12px!important}
        .panel{cursor:grab}.panel.dragging,.panel.dragging *{cursor:grabbing!important}
        .panel :is(label,.color-pop,input[type=text]){cursor:auto}
        .compact .body{padding:0 12px 8px!important}
        .compact .foot{margin-top:6px!important}
        .foot button{white-space:nowrap}
        .compact input[type=text],.compact select{padding-top:2px!important;padding-bottom:2px!important}
        .compact .row button:not(.undo),.compact .seg span{padding-top:1px!important;padding-bottom:1px!important}
        .compact .clr{height:24px!important}
        .narrow .row{gap:6px!important}
        .narrow .lbl{flex-basis:72px!important;font-size:12px!important}
        .narrow .val{flex-basis:38px!important}
        .narrow .clr{flex-basis:34px!important}
        .narrow .file{margin-left:78px!important}`);

      const NO_DRAG = 'button,input,select,textarea,label,a,datalist,[role=slider],[role=dialog],.val,.seg';
      const labelCss = `${font}flex:0 0 80px;display:flex;align-items:center;gap:6px;color:${c.fg};`;
      // Row labels are a Tabler icon (MIT) and a short word; the full name stays in the tooltip and on the control.
      const LABELS = {
        Size: ['Size', ['M3 7v-2h13v2', 'M10 5v14', 'M12 19h-4', 'M15 13v-1h6v1', 'M18 12v7', 'M17 19h2']],
        Font: ['Font', ['M4 20l3 0', 'M14 20l7 0', 'M6.9 15l6.9 0', 'M10.2 6.3l5.8 13.7', 'M5 20l6 -16l2 0l7 16']],
        Weight: ['Weight', ['M7 5h6a3.5 3.5 0 0 1 0 7h-6z', 'M13 12h1a3.5 3.5 0 0 1 0 7h-7v-7']],
        'Text color': ['Text', ['M9 15v-7a3 3 0 0 1 6 0v7', 'M9 11h6', 'M5 19h14']],
        Edge: ['Edge', ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M13 12h5', 'M13 15h4', 'M13 18h1', 'M13 9h4', 'M13 6h1']],
        'Outline width': ['Outline', ['M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z', 'M12 8l0 .01', 'M8 12l0 .01', 'M12 12l0 .01', 'M16 12l0 .01', 'M12 16l0 .01']],
        'Outline color': ['Outline', ['M11 7l6 6', 'M4 16l11.7 -11.7a1 1 0 0 1 1.4 0l2.6 2.6a1 1 0 0 1 0 1.4l-11.7 11.7h-4v-4z']],
        Background: ['Back', ['M4 8l4 -4', 'M14 4l-10 10', 'M4 20l16 -16', 'M20 10l-10 10', 'M20 16l-4 4']],
        Blur: ['Blur', ['M12 21a9.01 9.01 0 0 0 2.32 -.302a9 9 0 0 0 1.74 -16.733a9 9 0 1 0 -4.06 17.035z', 'M12 3v17', 'M12 12h9', 'M12 9h8', 'M12 6h6', 'M12 18h6', 'M12 15h8']],
        Window: ['Window', ['M3 5m0 2a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z', 'M6 8h.01', 'M9 8h.01']],
        'Letter spacing': ['Spacing', ['M5 12v-5.5a2.5 2.5 0 0 1 5 0v5.5m0 -4h-5', 'M13 4l3 8l3 -8', 'M5 18h14', 'M17 20l2 -2l-2 -2', 'M7 16l-2 2l2 2']],
        'Line height': ['Line', ['M3 8l3 -3l3 3', 'M3 16l3 3l3 -3', 'M6 5l0 14', 'M13 6l7 0', 'M13 12l7 0', 'M13 18l7 0']],
      };
      const lbl = (tag, text, props) => {
        const [word, paths] = LABELS[text], icon = svgIcon(paths, 16);
        icon.style.flex = 'none';
        icon.style.color = c.muted;
        return h(tag, labelCss, { className: 'lbl', title: text, ...props }, icon, word);
      };
      const valueCss = `${font}flex:0 0 50px;text-align:right;color:${c.muted};font-variant-numeric:tabular-nums;`;
      const rowCss = 'display:flex;align-items:center;gap:10px;min-height:32px;margin-top:6px;';
      const row = (id, text, ...kids) => {
        const ctl = kids.find((k) => k.id === id);
        if (ctl && !ctl.hasAttribute('aria-label')) ctl.setAttribute('aria-label', text); // the label only shows the short word
        return h('div', rowCss, { className: 'row' }, lbl('label', text, { htmlFor: id }), ...kids);
      };
      const range = (id, min, max, step) => h('input', `flex:1 1 auto;min-width:0;margin:0;accent-color:${c.accent};`, { id, type: 'range', min, max, step });
      // The native colour input opens an OS dialog that ignores the panel; this is the video-editor picker instead.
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
      const cpPreview = h('span', `flex:none;width:24px;height:24px;box-sizing:border-box;border-radius:6px;border:1px solid ${c.line};`, { className: 'cp-chip' });
      const hexIn = h('input', fieldCss + 'flex:0 0 84px;width:84px;padding:3px 8px;font-family:ui-monospace,Consolas,monospace;font-size:12px;', { type: 'text', maxLength: 7, spellcheck: false, autocomplete: 'off' });
      const cpTitle = h('span', `${font}font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:${c.muted};`);
      const cpClose = h('button', btnCss + 'flex:0 0 auto;min-width:24px;min-height:24px;padding:2px;border-color:transparent;', { type: 'button', title: 'Close colour' });
      cpClose.setAttribute('aria-label', 'Close colour');
      cpClose.append(svgIcon(['M6 6l12 12', 'M18 6L6 18'], 14));
      const pop = h('div', `position:absolute;z-index:1;display:none;flex-direction:column;gap:8px;width:202px;box-sizing:border-box;padding:10px;border:1px solid ${c.line};border-radius:${c.radius}px;background:#262626;color:${c.fg};box-shadow:0 8px 30px rgba(0,0,0,.6);`, { className: 'color-pop', role: 'dialog' },
        h('div', 'display:flex;justify-content:space-between;align-items:center;', null, cpTitle, cpClose),
        svPad, hueIn,
        h('div', 'display:flex;align-items:center;gap:6px;', null, cpPreview, hexIn));

      const cpDraw = () => {
        const hex = toHex(hsvToRgb(cp.h, cp.s, cp.v));
        svPad.style.background = `linear-gradient(transparent,#000),linear-gradient(90deg,#fff,hsl(${cp.h} 100% 50%))`;
        svDot.style.left = `${cp.s * 100}%`;
        svDot.style.top = `${(1 - cp.v) * 100}%`;
        svDot.style.borderColor = cp.v > 0.6 && cp.s < 0.5 ? '#000' : '#fff';
        svPad.setAttribute('aria-valuenow', Math.round(cp.s * 100));
        svPad.setAttribute('aria-valuetext', `${hex}, saturation ${Math.round(cp.s * 100)}%, brightness ${Math.round(cp.v * 100)}%`);
        hueIn.value = Math.round(cp.h);
        cpPreview.style.background = hex;
        if (root.activeElement !== hexIn) hexIn.value = hex;
        return hex;
      };
      const cpApply = () => cp.target?.pick(cpDraw());
      const cpOpen = (sw) => {
        if (cp.target === sw) return cpCloseNow();
        cpCloseNow();
        cp.target = sw;
        [cp.h, cp.s, cp.v] = rgbToHsv(...fromHex(sw.value));
        cpTitle.textContent = sw.label;
        pop.setAttribute('aria-label', sw.label);
        svPad.setAttribute('aria-label', `${sw.label}: saturation and brightness`);
        hueIn.setAttribute('aria-label', `${sw.label}: hue`);
        hexIn.setAttribute('aria-label', `${sw.label}: hex`);
        cpDraw();
        sw.setAttribute('aria-expanded', 'true');
        sw.style.borderColor = c.fg;
        pop.style.display = 'flex';
        // Below the swatch, else above it, kept inside the visible player so a small player doesn't clip it.
        const pl = player.getBoundingClientRect();
        const top = Math.max(pl.top, 0) + 4, bottom = Math.min(pl.bottom, innerHeight) - 4, left = Math.max(pl.left, 0) + 4, right = Math.min(pl.right, innerWidth) - 4;
        svPad.style.height = '130px';
        const z = host.currentCSSZoom || 1; // measured on screen, written in the page's zoomed px
        svPad.style.height = `${Math.max(48, Math.min(130, 130 + (bottom - top) / z - pop.offsetHeight))}px`; // a short player gets a shorter square
        const hr = host.getBoundingClientRect(), r = sw.getBoundingClientRect(), pr = pop.getBoundingClientRect();
        const y = r.bottom + 6 + pr.height <= bottom ? r.bottom + 6 : r.top - 6 - pr.height >= top ? r.top - 6 - pr.height : Math.max(top, bottom - pr.height);
        pop.style.left = `${(Math.max(left, Math.min(r.left, right - pr.width)) - hr.left) / z}px`;
        pop.style.top = `${(y - hr.top) / z}px`;
      };
      const cpCloseNow = () => {
        if (!cp.target) return;
        cp.target.setAttribute('aria-expanded', 'false');
        cp.target.style.borderColor = c.edge;
        cp.target = null;
        pop.style.display = 'none';
      };
      const pickAt = (e) => {
        const r = svPad.getBoundingClientRect();
        cp.s = clamp01((e.clientX - r.left) / r.width);
        cp.v = clamp01(1 - (e.clientY - r.top) / r.height);
        cpApply();
      };
      svPad.addEventListener('pointerdown', (e) => { svPad.setPointerCapture(e.pointerId); pickAt(e); });
      svPad.addEventListener('pointermove', (e) => svPad.hasPointerCapture(e.pointerId) && pickAt(e));
      // Called from host.onKey: the window key guard stops keydown before listeners inside the panel run.
      // Arrows move the square's dot; Tab past either end of the picker closes it and returns to its swatch.
      const cpKey = (e) => {
        if (!cp.target) return false;
        const at = root.activeElement;
        if (e.key === 'Escape' || (e.key === 'Tab' && (e.shiftKey ? at === cpClose : at === hexIn))) {
          e.preventDefault();
          const sw = cp.target;
          cpCloseNow();
          sw.focus();
          return true;
        }
        const step = e.shiftKey ? 0.1 : 0.02, move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
        if (at === svPad && /^( |PageUp|PageDown|Home|End)$/.test(e.key)) return void e.preventDefault(), true;
        if (at !== svPad || !move) return false;
        e.preventDefault();
        cp.s = clamp01(cp.s + move[0]);
        cp.v = clamp01(cp.v + move[1]);
        cpApply();
        return true;
      };
      hueIn.addEventListener('input', () => {
        cp.h = +hueIn.value;
        if (cp.s < 0.05) cp.s = 1; // white, grey and black have no hue to turn
        if (cp.v < 0.05) cp.v = 1;
        cpApply();
      });
      hexIn.addEventListener('input', () => {
        const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hexIn.value.trim());
        if (!m) return;
        const full = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
        [cp.h, cp.s, cp.v] = rgbToHsv(...fromHex(`#${full}`));
        cpApply();
      });
      hexIn.addEventListener('blur', cpDraw);
      cpClose.addEventListener('click', () => { const sw = cp.target; cpCloseNow(); sw?.focus(); });
      root.addEventListener('pointerdown', (e) => {
        if (cp.target && !e.composedPath().some((n) => n === pop || n === cp.target || n.htmlFor === cp.target.id)) cpCloseNow();
      });

      // A swatch button with a .value like the native input, firing 'input' when the picker changes it.
      const color = (id, label) => {
        const sw = h('button', `flex:0 0 44px;height:28px;padding:3px;box-sizing:border-box;border:1px solid ${c.edge};border-radius:6px;background:${c.field};cursor:pointer;`, { id, type: 'button', title: label, className: 'clr' });
        const chip = h('span', 'display:block;width:100%;height:100%;border-radius:3px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.15);');
        sw.append(chip);
        sw.setAttribute('aria-label', label);
        sw.setAttribute('aria-expanded', 'false');
        sw.label = label;
        let val = '#000000';
        Object.defineProperty(sw, 'value', { get: () => val, set: (v) => { val = v; chip.style.background = v; } });
        sw.pick = (hex) => { if (hex === val) return; sw.value = hex; sw.dispatchEvent(new Event('input')); };
        sw.addEventListener('click', () => { cpOpen(sw); if (cp.target === sw) svPad.focus({ preventScroll: true }); });
        return sw;
      };
      const value = () => h('span', valueCss, { className: 'val' });
      // Per-slider reset: the icon shows once the value is off its default, and double-click on the slider does the same.
      const resets = [];
      const undo = (key, input, name) => {
        const b = h('button', `flex:0 0 24px;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:${c.muted};cursor:pointer;display:flex;align-items:center;justify-content:center;`, { type: 'button', className: 'undo', title: `Reset ${name}` });
        b.setAttribute('aria-label', `Reset ${name}`);
        b.append(svgIcon(['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'], 14));
        b.dataset.key = key;
        const back = () => { put({ [key]: DEFAULTS[key] }); input.focus(); };
        b.addEventListener('click', back);
        input.addEventListener('dblclick', back);
        input.title = 'Double-click to reset';
        resets.push(b);
        return b;
      };

      const size = range('ps-size', 50, 200, 5), sizeOut = value();
      const fontIn = h('input', fieldCss + 'flex:1 1 auto;', { id: 'ps-font', type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 60 });
      const fontList = h('datalist', null, { id: 'ps-fonts' }, ...FONTS.map((f) => h('option', null, { value: f })));
      fontIn.setAttribute('list', 'ps-fonts');
      let fileOpt = null;
      const fileIn = h('input', 'display:none;', { type: 'file', accept: '.ttf,.otf,.woff,.woff2' });
      const iconBtn = (title, paths) => {
        const b = h('button', btnCss + 'flex:0 0 auto;display:flex;align-items:center;justify-content:center;min-width:32px;padding:4px;', { type: 'button', title });
        b.setAttribute('aria-label', title);
        b.append(svgIcon(paths, 16));
        return b;
      };
      const loadFont = iconBtn('Load a font file (TTF, OTF, WOFF)', ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12']);
      const fileName = h('div', `${font}margin:2px 0 0 90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${c.muted};`, { className: 'file' });
      fileName.setAttribute('aria-live', 'polite');
      const fileError = (msg) => { fileName.textContent = msg; Object.assign(fileName.style, { display: 'block', color: c.fg }); };
      const dropFont = iconBtn('Remove the loaded font', ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2']);
      const segBtn = (name, val, text) => {
        const input = h('input', 'position:absolute;opacity:0;width:1px;height:1px;margin:0;', { type: 'radio', name, value: val });
        const face = h('span', `${font}display:flex;align-items:center;box-sizing:border-box;padding:4px 12px;border:1px solid ${c.edge};margin-left:-1px;color:${c.fg};`, { textContent: text });
        return h('label', 'position:relative;cursor:pointer;', { className: 'seg' }, input, face);
      };
      const weight = h('div', 'display:flex;', { role: 'radiogroup' }, segBtn('ps-weight', 'bold', 'Bold'), segBtn('ps-weight', 'normal', 'Normal'));
      weight.setAttribute('aria-label', 'Weight');
      weight.firstChild.lastChild.style.borderRadius = '6px 0 0 6px';
      weight.lastChild.lastChild.style.borderRadius = '0 6px 6px 0';
      // A variable font gets a slider in place of Bold/Normal.
      const weightRange = range('ps-weight-range', 100, 900, 10), weightOut = value();
      weightRange.setAttribute('aria-label', 'Weight');
      const textColor = color('ps-color', 'Text color');
      const blur = range('ps-blur', 0, 100, 5), blurOut = value();
      const spacing = range('ps-spacing', -5, 20, 1), spacingOut = value();
      const lineH = range('ps-line', 95, 200, 5), lineOut = value();
      const edge = h('select', fieldCss + 'flex:1 1 auto;width:auto;padding:4px 8px;', { id: 'ps-edge' }, ...Object.entries(EDGES).map(([v, t]) => h('option', null, { value: v, textContent: t })));
      const outline = range('ps-outline', 0.5, 4, 0.05), outlineOut = value(), outlineColor = color('ps-outline-color', 'Outline color');
      const outlineRows = h('div', null, null, row('ps-outline', 'Outline width', outline, outlineOut, undo('outline', outline, 'outline width')), row('ps-outline-color', 'Outline color', outlineColor));
      const bg = color('ps-bg', 'Background'), bgOp = range('ps-bg-op', 0, 100, 5), bgOut = value();
      const win = color('ps-window', 'Window'), winOp = range('ps-window-op', 0, 100, 5), winOut = value();
      bgOp.setAttribute('aria-label', 'Background opacity');
      winOp.setAttribute('aria-label', 'Window opacity');
      const sticky = h('input', `margin:0;width:16px;height:16px;flex:0 0 auto;accent-color:${c.accent};`, { id: 'ps-sticky', type: 'checkbox' });
      const preview = h('div', `flex:0 0 auto;margin:4px 14px 6px;padding:10px 8px;border-radius:6px;text-align:center;background:linear-gradient(135deg,#5b6b7a,#2f3b46);overflow:hidden;max-height:90px;`, { className: 'preview' });
      const previewText = h('span', null, { textContent: 'Subtitles look like this.' });
      preview.append(previewText);
      const reset = h('button', btnCss, { type: 'button', textContent: 'Reset all' });
      const turnOff = h('button', btnCss, { type: 'button', textContent: 'Turn off here', title: 'Turn the subtitle style off on this site; the userscript menu turns it back on' });
      // A font with only one weight has nothing to choose, so the row hides.
      const weightRow = h('div', rowCss, { className: 'row' }, lbl('span', 'Weight'), weight, weightRange, weightOut, h('span', 'flex:0 0 24px;')); // the empty slot keeps the number in the reset-button column
      // Players that draw subtitles without text tracks can't be found on their own; picking them once is the fix.
      const pickBtn = h('button', btnCss + 'margin-right:auto;', { type: 'button', title: 'Click the subtitle text on the video to style it on this site' });
      if (player.closest?.(`${ROOTS}, .art-video-player`)) pickBtn.style.display = 'none';
      pickBtn.addEventListener('click', () => pick());
      const forgetBtn = h('button', btnCss, { type: 'button', textContent: 'Forget pick', title: 'Forget the picked subtitles on this site' });
      forgetBtn.addEventListener('click', () => { saveRule(null); note('Picked subtitles forgotten for this site.'); pickBtn.focus(); });
      const close = h('button', btnCss + 'flex:0 0 auto;min-width:32px;padding:4px;border-color:transparent;', { type: 'button', className: 'close', title: 'Close' });
      close.setAttribute('aria-label', 'Close');
      close.append(svgIcon(['M6 6l12 12', 'M18 6L6 18'], 16));

      const fill = (el, ...kids) => (el.append(...kids), el);
      const body = h('div', 'flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;outline:none;padding:0 14px 14px;', { className: 'body', tabIndex: -1 });
      // The header stays put while the settings scroll, so Close is always in reach in small players.
      const box = h('div', `${font}box-sizing:border-box;min-height:0;display:flex;flex-direction:column;overflow:hidden;outline:none;border:1px solid ${c.line};border-radius:${c.radius}px;background:${c.bg};-webkit-backdrop-filter:${c.blur};backdrop-filter:${c.blur};color:${c.fg};box-shadow:${c.shadow};user-select:none;-webkit-user-select:none;`, { className: 'panel', tabIndex: -1 },
        h('div', 'flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px 4px 14px;', { className: 'head' },
          h('h2', `${font}margin:0;font-weight:600;font-size:14px;color:${c.fg};`, { textContent: 'Subtitle style' }), close),
        preview,
        fill(body,
        row('ps-size', 'Size', size, sizeOut, undo('size', size, 'size')),
        row('ps-font', 'Font', fontIn, fontList, loadFont, dropFont, fileIn),
        fileName,
        weightRow,
        row('ps-color', 'Text color', textColor),
        row('ps-edge', 'Edge', edge),
        outlineRows,
        row('ps-bg', 'Background', bg, bgOp, bgOut, undo('bgOpacity', bgOp, 'background opacity')),
        row('ps-blur', 'Blur', blur, blurOut, undo('blur', blur, 'background blur')),
        row('ps-window', 'Window', win, winOp, winOut, undo('windowOpacity', winOp, 'window opacity')),
        row('ps-spacing', 'Letter spacing', spacing, spacingOut, undo('spacing', spacing, 'letter spacing')),
        row('ps-line', 'Line height', lineH, lineOut, undo('lineHeight', lineH, 'line height')),
        h('label', `${font}display:flex;align-items:center;gap:8px;min-height:32px;margin-top:6px;color:${c.fg};cursor:pointer;`, { className: 'row' }, sticky, 'Keep subtitles in place when the controls show'),
        h('div', 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:12px;', { className: 'foot' }, pickBtn, forgetBtn, turnOff, reset)));
      if (instant) box.style.animation = 'none';
      root.append(box, pop);

      const pct = (v) => `${Math.round(v)}%`;
      // Video.js 10 draws cues from its own variables, which have no spacing, line height or blur; the sticky
      // option only has rules for JW, Iris, Video.js 10 and P-Stream.
      const vjsPlayer = !!(player.closest?.('media-container') || player.querySelector?.('media-container'));
      const canStick = !!(player.closest?.(`.jwplayer, ${IRIS}, media-container, ${PSTREAM}`) || player.querySelector?.('.jwplayer, media-container'));
      for (const el of [blur, spacing, lineH]) if (vjsPlayer) el.closest('.row').style.display = 'none';
      if (!canStick) sticky.closest('.row').style.display = 'none';
      host.sync = () => {
        const s = settings;
        size.value = s.size; sizeOut.textContent = pct(s.size);
        if (root.activeElement !== fontIn) fontIn.value = s.font;
        fontIn.title = s.font;
        fileName.title = fontFile?.family || '';
        if (fontFile && fontFile.family === blocked) fileError(`${blocked}: this site blocks loaded fonts`);
        else {
          fileName.textContent = fontFile ? fontFile.family : '';
          Object.assign(fileName.style, { display: fontFile ? 'block' : 'none', color: c.muted });
        }
        dropFont.style.display = fontFile ? '' : 'none';
        if (fileOpt?.value !== fontFile?.family) {
          fileOpt?.remove();
          fileOpt = fontFile && !FONTS.includes(fontFile.family) ? fontList.appendChild(h('option', null, { value: fontFile.family })) : null;
        }
        const ws = weightsOf(s.font), wn = cssWeight(s), wname = WEIGHT_NAMES[Math.round(wn / 100)] || '';
        weight.style.display = ws ? 'none' : 'flex';
        weightRow.style.display = ws && ws[0] === ws[1] ? 'none' : 'flex';
        weightRange.style.display = weightOut.style.display = ws && ws[0] < ws[1] ? '' : 'none';
        if (ws && ws[0] < ws[1]) {
          Object.assign(weightRange, { min: ws[0], max: ws[1], value: wn });
          weightOut.textContent = wn;
          weightRange.setAttribute('aria-valuetext', `${wname} ${wn}`.trim());
        }
        for (const r of weight.querySelectorAll('input')) {
          r.checked = r.value === (weightNum(s.weight) >= 550 ? 'bold' : 'normal');
          r.nextSibling.style.background = r.checked ? c.accent : 'transparent';
          r.nextSibling.style.color = r.checked ? c.onAccent : c.fg;
        }
        textColor.value = s.color;
        blur.value = s.blur; blurOut.textContent = pct(s.blur);
        spacing.value = s.spacing; spacingOut.textContent = `${s.spacing}%`;
        lineH.value = s.lineHeight || 95; lineOut.textContent = s.lineHeight ? (s.lineHeight / 100).toFixed(2) : 'Auto';
        edge.value = s.edge;
        outlineRows.style.display = s.edge === 'outline' ? 'block' : 'none';
        if (s.edge !== 'outline' && cp.target === outlineColor) cpCloseNow();
        outline.value = s.outline; outlineOut.textContent = s.outline.toFixed(2);
        outlineColor.value = s.outlineColor;
        bg.value = s.bg; bgOp.value = s.bgOpacity; bgOut.textContent = pct(s.bgOpacity);
        win.value = s.window; winOp.value = s.windowOpacity; winOut.textContent = pct(s.windowOpacity);
        sticky.checked = s.sticky;
        pickBtn.textContent = rule && !rule.auto ? 'Pick again' : 'Pick subtitles';
        forgetBtn.style.display = rule && !rule.auto && pickBtn.style.display !== 'none' ? '' : 'none';
        for (const el of body.querySelectorAll('input[type=range]')) el.setAttribute('aria-valuetext', el.parentElement.querySelector('.val')?.textContent || el.value);
        if (cp.target && cp.target.value !== toHex(hsvToRgb(cp.h, cp.s, cp.v))) { [cp.h, cp.s, cp.v] = rgbToHsv(...fromHex(cp.target.value)); cpDraw(); }
        for (const b of resets) b.style.visibility = s[b.dataset.key] === DEFAULTS[b.dataset.key] ? 'hidden' : 'visible';
        // The preview is a 720p player at 60% scale.
        const px = (v) => `${(v * 0.6).toFixed(2)}px`;
        previewText.style.cssText = `font-size:${px(38 / 1.2124 * s.size / 100)};line-height:1.3;${cueRules(s, px).replaceAll('!important', '')}`;
        preview.style.boxShadow = `inset 0 0 0 999px ${rgba(s.window, s.windowOpacity)}`;
      };
      const on = (el, type, fn) => el.addEventListener(type, fn);
      // Click a number to type it: Enter or leaving the field applies it (the slider clamps it), Escape cancels.
      let typing = null;
      const typeIn = (out, input, parse = parseFloat) => {
        out.title = 'Click to type a value';
        out.style.cursor = 'text';
        on(out, 'click', () => {
          if (typing) return;
          const old = out.textContent;
          const field = h('input', fieldCss + 'height:22px;padding:0 4px;text-align:right;', { type: 'text', inputMode: 'decimal', spellcheck: false, autocomplete: 'off', value: old.replace('%', '') });
          field.setAttribute('aria-label', input.getAttribute('aria-label') || input.closest('.row')?.querySelector('.lbl')?.title || 'Value');
          const finish = (apply, refocus) => {
            if (typing !== finish) return;
            typing = null;
            const v = parse(field.value.trim().replace(',', '.'));
            out.textContent = old;
            if (apply && Number.isFinite(v)) {
              const step = input.step;
              input.step = 'any'; // keep a typed 153, not the slider's nearest step
              input.value = v;
              input.dispatchEvent(new Event('input'));
              input.step = step;
            }
            if (refocus) input.focus({ preventScroll: true }); // the field is gone, so focus goes back to its slider
          };
          typing = finish;
          on(field, 'blur', () => finish(true));
          out.textContent = '';
          out.append(field);
          field.focus();
          field.select();
        });
      };
      typeIn(sizeOut, size);
      typeIn(outlineOut, outline);
      typeIn(bgOut, bgOp);
      typeIn(blurOut, blur);
      typeIn(winOut, winOp);
      typeIn(spacingOut, spacing);
      typeIn(weightOut, weightRange);
      typeIn(lineOut, lineH, (t) => (/^a/i.test(t) || t === '' ? 95 : parseFloat(t) <= 5 ? parseFloat(t) * 100 : parseFloat(t))); // shown as 1.20, stored as 120
      on(size, 'input', () => put({ size: +size.value }));
      let fontBefore = '';
      on(fontIn, 'input', () => { const name = fontIn.value.split(',')[0]; put({ font: name.trim() ? name : fontBefore }); });
      // The font list filters by the field's text, so it starts empty to show every suggestion.
      // Alt-tab blurs and refocuses the field; only a real leave ends the edit.
      on(fontIn, 'focus', () => { if (fontIn.placeholder) return; fontBefore = fontIn.placeholder = settings.font; fontIn.value = ''; });
      on(fontIn, 'blur', () => { if (!document.hasFocus()) return; fontIn.placeholder = ''; host.sync(); });
      on(fontIn, 'change', () => host.sync());
      on(loadFont, 'click', () => fileIn.click());
      on(fileIn, 'change', () => {
        const file = fileIn.files[0];
        fileIn.value = '';
        if (!file) return;
        if (file.size > MAX_FONT) return void fileError('Too big, 5 MB max');
        const reader = new FileReader();
        reader.onload = async () => {
          let buf;
          try {
            buf = await file.arrayBuffer();
            await new FontFace('ps-check', buf).load();
          } catch {
            fileError('Not a font file');
            return;
          }
          const family = cleanName(file.name.replace(/\.[^.]+$/, '')) || 'Custom font';
          GM_setValue('fontFile', { family, url: reader.result, weight: fontWeights(buf) || false });
          put({ font: family });
          // A site's font-src policy blocks the data: font; the load call alone can't tell, since it also matches system fonts.
          setTimeout(() => document.fonts.load(`16px "${family}"`).catch(() => {}).then(() => {
            const face = [...document.fonts].find((f) => f.family.replace(/"/g, '') === family);
            blocked = face?.status === 'loaded' ? '' : family;
            host.sync();
          }), 50);
        };
        reader.readAsDataURL(file);
      });
      on(dropFont, 'click', () => {
        const used = fontFile && settings.font === fontFile.family;
        GM_setValue('fontFile', null);
        if (used) put({ font: DEFAULTS.font });
        loadFont.focus();
      });
      on(weight, 'change', (e) => put({ weight: e.target.value }));
      on(weightRange, 'input', () => put({ weight: +weightRange.value }));
      on(textColor, 'input', () => put({ color: textColor.value }));
      on(blur, 'input', () => put({ blur: +blur.value }));
      on(spacing, 'input', () => put({ spacing: +spacing.value }));
      on(lineH, 'input', () => put({ lineHeight: +lineH.value < 100 ? 0 : +lineH.value }));
      on(edge, 'change', () => put({ edge: edge.value }));
      on(outline, 'input', () => put({ outline: +outline.value }));
      on(outlineColor, 'input', () => put({ outlineColor: outlineColor.value }));
      on(bg, 'input', () => put({ bg: bg.value, ...(settings.bgOpacity ? {} : { bgOpacity: 50 }) })); // at 0% a new colour would look like nothing happened
      on(bgOp, 'input', () => put({ bgOpacity: +bgOp.value }));
      on(win, 'input', () => put({ window: win.value, ...(settings.windowOpacity ? {} : { windowOpacity: 50 }) }));
      on(winOp, 'input', () => put({ windowOpacity: +winOp.value }));
      on(sticky, 'change', () => put({ sticky: sticky.checked }));
      // Two presses: the first asks again for 3s; a double-click or a second press within 400ms is ignored.
      const twoPress = (btn, again, act) => {
        const label = btn.textContent;
        let armed = 0, armedAt = 0;
        on(btn, 'click', (e) => {
          if (e.detail > 1 || (armed && performance.now() - armedAt < 400)) return;
          if (!armed) {
            armedAt = performance.now();
            btn.textContent = again;
            armed = setTimeout(() => { armed = 0; btn.textContent = label; }, 3000);
            return;
          }
          clearTimeout(armed);
          armed = 0;
          btn.textContent = label;
          act();
        });
      };
      twoPress(reset, 'Click again to reset all', () => put({ ...DEFAULTS }));
      twoPress(turnOff, 'Click again to turn off', () => { flush(); setOff(true); });
      on(close, 'click', (e) => host.close(e.detail === 0));

      // Clicks would reach JW's own handlers on the player (play/pause, fullscreen) without this.
      for (const type of ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel', 'contextmenu'])
        host.addEventListener(type, (e) => e.stopPropagation());
      host.addEventListener('wheel', (e) => { if (!e.composedPath().includes(body) || body.scrollHeight <= body.clientHeight) e.preventDefault(); }, { passive: false });

      host.onKey = (e) => {
        if (e.repeat && e.key === 'Enter') return void e.preventDefault(); // a held Enter would click Reset all twice
        if (cpKey(e)) return;
        if (typing && (e.key === 'Escape' || e.key === 'Enter')) return void (e.preventDefault(), typing(e.key === 'Enter', true));
        if (e.key === 'Escape') host.close(true);
      };
      // Small players get a tighter panel that uses more of the player; fullscreen brings the full one back.
      const fit = new ResizeObserver(() => {
        const z = host.currentCSSZoom || 1, { width: w, height: hgt } = player.getBoundingClientRect(), width = w / z, height = hgt / z;
        const small = height < 520 || width < 440;
        box.classList.toggle('compact', small);
        box.classList.toggle('narrow', width < 360);
        cpCloseNow(); // the swatch moved
        fit.gap = small ? 8 : 12;
        // Room is left for the control bar unless the player is too short to spare it.
        fit.room = !small ? 72 : height >= 260 ? 56 : 16;
        Object.assign(host.style, { width: `min(380px,calc(100% - ${fit.gap * 2}px))`, maxHeight: `calc(100% - ${fit.room}px)` });
        fit.place();
      });
      // A panel for an unpositioned player is fixed to the viewport, so it follows the player's box instead.
      fit.place = () => {
        const g = fit.gap ?? 12;
        if (host.style.position !== 'fixed') return Object.assign(host.style, { top: `${g}px`, right: `${g}px` });
        // Measurements are on screen, but CSS zoom on the page scales what is written back.
        const z = host.currentCSSZoom || 1, px = (n) => `${n / z}px`, gz = g * z;
        const r = player.getBoundingClientRect(), top = Math.max(0, r.top);
        host.style.visibility = r.bottom <= 0 || r.top >= innerHeight ? 'hidden' : '';
        const right = Math.max(0, innerWidth - r.right) + gz;
        Object.assign(host.style, { top: px(top + gz), right: px(right), width: px(Math.max(0, Math.min(380 * z, r.width - gz * 2, innerWidth - gz * 2))), maxHeight: px(Math.max(120, Math.min(r.bottom, innerHeight) - top - (fit.room ?? 72) * z)) });
        // A transformed ancestor makes "fixed" relative to itself, not the viewport: correct by the measured offset.
        const hr = host.getBoundingClientRect(), mx = drag.x * z, my = drag.y * z;
        Object.assign(host.style, { top: px(2 * (top + gz) - (hr.top - my)), right: px(right + (hr.right - mx) - (innerWidth - right)) });
      };
      // Drag any empty part of the panel to move it. Not saved: it opens in the corner again next time.
      const drag = { x: 0, y: 0 }, goal = { x: 0, y: 0 }, head = box.querySelector('.head');
      // The panel eases toward the pointer (the user found 1:1 tracking too abrupt); drag holds the drawn position.
      let glideFrame = 0, glideAt = 0;
      const glide = (t) => {
        const k = 1 - Math.exp(-(t - glideAt) / 45); // about 45ms to cover two thirds of the gap, at any frame rate
        glideAt = t;
        drag.x += (goal.x - drag.x) * k;
        drag.y += (goal.y - drag.y) * k;
        const done = Math.abs(goal.x - drag.x) < 0.1 && Math.abs(goal.y - drag.y) < 0.1;
        if (done) Object.assign(drag, goal);
        host.style.translate = `${drag.x}px ${drag.y}px`;
        glideFrame = done ? 0 : requestAnimationFrame(glide);
      };
      head.style.touchAction = 'none';
      box.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest(NO_DRAG)) return;
        if (e.pointerType === 'touch' && !head.contains(e.target)) return; // a finger on the body scrolls it
        if (e.target === body && e.offsetX >= body.clientWidth) return; // the scrollbar
        const z = host.currentCSSZoom || 1, r = host.getBoundingClientRect(), { clientX: sx, clientY: sy } = e, { x: ox, y: oy } = drag;
        cancelAnimationFrame(glideFrame);
        glideFrame = 0;
        const instant = matchMedia('(prefers-reduced-motion: reduce)').matches;
        // Players clip their content, so the limits are the player's visible box, not only the screen.
        const p = player.getBoundingClientRect(), L = Math.max(0, p.left), T = Math.max(0, p.top), W = Math.min(innerWidth, p.right), H = Math.min(innerHeight, p.bottom);
        box.setPointerCapture(e.pointerId);
        box.classList.add('dragging');
        cpCloseNow();
        const move = (m) => {
          // Keep 40px of the panel on screen so it can always be grabbed back.
          goal.x = ox + Math.min(Math.max(m.clientX - sx, L + 40 - r.right), W - 40 - r.left) / z;
          goal.y = oy + Math.min(Math.max(m.clientY - sy, T - r.top), H - 40 - r.top) / z;
          if (instant) {
            Object.assign(drag, goal);
            host.style.translate = `${drag.x}px ${drag.y}px`;
          } else if (!glideFrame) {
            glideAt = performance.now();
            glideFrame = requestAnimationFrame(glide);
          }
        };
        const up = () => {
          box.classList.remove('dragging');
          box.removeEventListener('pointermove', move);
          box.removeEventListener('pointerup', up);
          box.removeEventListener('pointercancel', up);
        };
        box.addEventListener('pointermove', move);
        box.addEventListener('pointerup', up);
        box.addEventListener('pointercancel', up);
      });
      fit.observe(player);
      body.addEventListener('scroll', cpCloseNow);
      addEventListener('scroll', fit.place, true);
      const outside = (e) => { if (!e.composedPath().includes(host)) cpCloseNow(); };
      addEventListener('pointerdown', outside, true); // capture, so a page that stops the press can't keep it open
      const framed = window !== top;
      if (framed) addEventListener('blur', cpCloseNow); // a press on the parent page never reaches this frame
      addEventListener('resize', fit.place);
      host.close = (byKey, instant = byKey) => {
        cancelAnimationFrame(glideFrame);
        if (panel !== host) return;
        panel = null;
        flush();
        removeEventListener('scroll', fit.place, true);
        removeEventListener('pointerdown', outside, true);
        if (framed) removeEventListener('blur', cpCloseNow);
        removeEventListener('resize', fit.place);
        fit.disconnect();
        const done = () => host.remove();
        if (byKey && opener?.isConnected) opener.focus(); // after a mouse close, Space would reopen it
        if (instant) return done();
        box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' });
        setTimeout(done, 160); // a timer, since a background tab never finishes the animation
      };
      host.sync();
      if (getComputedStyle(player).position === 'static') host.style.position = 'fixed';
      player.append(host);
      body.focus({ preventScroll: true }); // the scroller, so Space and Page keys scroll the panel, not the page
      return host;
    }

    function findPlayer(from) {
      const v = biggestVideo();
      if (from?.classList?.contains('ps-float')) return from.parentElement;
      return from?.closest?.(ROOTS) || (v ? v.closest(ROOTS) || floatChecked.get(v)?.parentElement || playerBox(v) : [...document.querySelectorAll(ROOTS)].find((e) => e.offsetWidth));
    }
    // The outermost wrapper the size of the video is the player box. Inner layers, like a slotted video host,
    // sit under the player's controls, so a panel or button placed there can't be clicked.
    function playerBox(v) {
      const r = v.getBoundingClientRect(), fs = document.fullscreenElement;
      let b = v;
      while (b !== fs && b.parentElement && b.parentElement !== document.body) {
        const p = b.parentElement.getBoundingClientRect();
        if (Math.abs(p.width - r.width) > 2 || Math.abs(p.height - r.height) > 2) break;
        b = b.parentElement;
      }
      return b === v ? v.parentElement : b;
    }
    function toggle(from, e) {
      stopPick?.();
      if (!from && panel?.isConnected) return panel.close();
      const player = findPlayer(from);
      if (panel?.isConnected && panel.player === player) {
        if (e?.detail) from.blur(); // Space would reopen it
        return panel.close(false, e?.detail === 0);
      }
      panel?.close(); // gone with a rebuilt player, or open on another one

      if (player) panel = Object.assign(buildPanel(player, from instanceof HTMLElement ? from : null, e?.detail === 0), { player });
    }

    // From the page's view a key typed in the closed panel has the host as target, so JW's shortcuts
    // (space = pause, f = fullscreen, arrows = seek) would act on it. Stop those keys at window, before JW sees them.
    for (const type of ['keydown', 'keypress', 'keyup'])
      window.addEventListener(type, (e) => {
        if (!panel) return;
        // Escape still closes the panel after a click on the video or Tab out of it; the key goes on to the page.
        if (e.target !== panel) return void (e.type === 'keydown' && e.key === 'Escape' && !picking && panel.close(false, true));
        e.stopImmediatePropagation();
        if (e.type === 'keydown') panel.onKey(e);
      }, true);

    // The players' own subtitle style menus open this panel instead, since their changes would be overridden anyway:
    // JW "Subtitle Settings", Iris "Style", P-Stream "Customize".
    // English plus the common translations of the two players' labels; the style button covers any other language.
    const JW_STYLE = /^(subtitle settings|configuración de subtítulos|paramètres des sous-titres|untertiteleinstellungen|configurações de legendas|impostazioni sottotitoli|altyazı ayarları)$/i;
    const PS_STYLE = /^(customi[sz]e|personalizar|personnaliser|anpassen|personalizza|özelleştir)$/i;
    const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().split(/\n/)[0].trim();
    window.addEventListener('click', (e) => {
      const t = e.target, jw = t.closest?.('.jwplayer .jw-settings-content-item, .jwplayer [role=menuitem]');
      const own = jw || t.closest?.(`${IRIS} button, ${PSTREAM} button`);
      if (!own || !(jw ? JW_STYLE : own.closest(IRIS) ? /^style$/i : PS_STYLE).test(label(own))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (jw) findPlayer(own)?.querySelector('.jw-settings-close')?.click();
      else if (own.closest(IRIS)) own.closest(IRIS).querySelector('button[aria-label="Settings"]')?.click();
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      if (!panel?.isConnected || panel.player !== findPlayer(own)) toggle(own);
    }, true);

    // A control bar button next to JW's settings gear; re-added if JW rebuilds the bar.
    function addButton() {
      for (const bar of document.querySelectorAll('.jwplayer .jw-button-container')) {
        if (bar.querySelector('.ps-style-button')) continue;
        const btn = h('div', 'display:flex;align-items:center;justify-content:center;cursor:pointer;', {
          className: 'jw-icon jw-icon-inline jw-button-color jw-reset ps-style-button', tabIndex: 0, role: 'button', title: 'Subtitle style',
        });
        btn.setAttribute('aria-label', 'Subtitle style');
        btn.append(svgIcon(STYLE_ICON, 22));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggle(btn, e);
        });
        btn.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          toggle(btn, e);
        });
        bar.insertBefore(btn, bar.querySelector('.jw-icon-settings') || null);
      }
      // Iris and Video.js 10: a copy of the player's own settings button, so it takes the player's look.
      for (const gear of document.querySelectorAll(`${IRIS} button[aria-label="Settings"], media-container button[aria-label="Settings"]`)) {
        const spot = gear.parentElement.classList.contains('settings-root') ? gear.parentElement : gear;
        if (spot.parentElement.querySelector(':scope > .ps-style-button')) continue;
        const btn = h('button', null, { type: 'button', className: `${gear.className} ps-style-button`, title: 'Subtitle style' });
        btn.setAttribute('aria-label', 'Subtitle style');
        btn.append(svgIcon(STYLE_ICON, gear.closest(IRIS) ? 20 : 24));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggle(btn, e);
        });
        spot.before(btn);
      }
      for (const menu of document.querySelectorAll('media-player media-menu.vds-settings-menu')) {
        if (menu.parentElement.querySelector(':scope > .ps-style-button')) continue;
        const btn = h('button', null, { type: 'button', className: 'vds-button ps-style-button', title: 'Subtitle style' });
        btn.setAttribute('aria-label', 'Subtitle style');
        btn.append(svgIcon(STYLE_ICON, 24));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggle(btn, e);
        });
        menu.before(btn);
        menu.closest('media-player').querySelector('.ps-float')?.drop();
      }
      // P-Stream buttons have no labels; the gear is found by its icon (upstream, lucide and feather versions).
      for (const gear of document.querySelectorAll(`${PSTREAM} button.tabbable`)) {
        if (!/^M(48\.4,24\.2|9\.671 4\.136|12\.22 2h|19\.4 15a1\.65)/.test(gear.querySelector('path')?.getAttribute('d') || '')) continue;
        if (gear.previousElementSibling?.classList.contains('ps-style-button')) continue;
        const btn = h('button', null, { type: 'button', className: `${gear.className} ps-style-button`, title: 'Subtitle style' });
        btn.setAttribute('aria-label', 'Subtitle style');
        const icon = h('span', null, { className: gear.firstElementChild?.className || 'text-4xl' });
        icon.append(svgIcon(STYLE_ICON, '1em'));
        btn.append(icon);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggle(btn, e);
        });
        gear.before(btn);
        gear.closest(PSTREAM).querySelector('.ps-float')?.drop();
      }
    }
    // Unknown players have no control bar to join: the button floats over the video and shows on hover.
    const floatChecked = new WeakMap(); // video -> its button, or null when it gets none
    function addFloat() {
      const v = biggestVideo();
      // Vidstack, ArtPlayer and YouTube draw captions without native tracks, so their players get the button (Vidstack until its own bar has one).
      const own = v?.closest(`media-player, ${PSTREAM}, .art-video-player, ${YT}`);
      if (!v || (floatChecked.has(v) && floatChecked.get(v)?.isConnected !== false) || (v.closest(ROOTS) && !own)) return;
      // Without tracks a full episode or film still gets it, so players that draw their own subtitles can be picked;
      // ten minutes leaves out ads and trailers.
      if (!own && !rule && !(Number.isFinite(v.duration) && v.duration > 600) && ![...v.textTracks].some((t) => t.kind === 'subtitles' || t.kind === 'captions')) return;
      // Last: clientWidth forces a layout, and this runs on every DOM-change frame.
      if (v.clientWidth < 50 || own?.querySelector('.vds-settings-menu, .ps-style-button')) return;
      // The outermost same-size wrapper is often an unpositioned layout div; the button needs a positioned one inside it.
      let box = null;
      const outer = own || playerBox(v);
      for (let b = v.parentElement; b; b = b.parentElement) {
        if (getComputedStyle(b).position !== 'static') box = b;
        if (b === outer) break;
      }
      if (!box && !outer) return; // checked again later; the menu command still opens the panel
      floatChecked.set(v, null);
      const btn = h('button', 'position:absolute;top:12px;left:12px;z-index:2147483646;width:36px;height:36px;display:flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:8px;background:rgba(0,0,0,.55);color:#fff;cursor:pointer;', {
        type: 'button', className: 'ps-float ps-style-button', title: 'Subtitle style',
      });
      btn.setAttribute('aria-label', 'Subtitle style');
      btn.append(svgIcon(STYLE_ICON, 20));
      for (const type of ['pointerdown', 'mousedown', 'dblclick', 'keydown', 'keyup']) btn.addEventListener(type, (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggle(btn, e);
      });
      // No positioned wrapper at all (full-page embeds): line it up with the video by measuring where it lands.
      const loose = !box;
      if (loose) box = outer;
      const align = () => {
        if (!loose || !btn.isConnected) return;
        Object.assign(btn.style, { top: '12px', left: '12px' });
        const r = v.getBoundingClientRect(), b = btn.getBoundingClientRect(), z = btn.currentCSSZoom || 1;
        Object.assign(btn.style, { top: `${12 + (r.top + 12 * z - b.top) / z}px`, left: `${12 + (r.left + 12 * z - b.left) / z}px` });
      };
      // Listeners go with the button, so a player that rebuilds it doesn't pile up old ones.
      const ac = new AbortController(), signal = ac.signal;
      btn.drop = () => { ac.abort(); btn.remove(); };
      // Shows while the mouse moves over the player and fades when it rests, like player controls.
      let idle = 0;
      const show = () => { align(); btn.classList.add('on'); clearTimeout(idle); idle = setTimeout(() => btn.classList.remove('on'), 2500); };
      box.addEventListener('pointermove', show, { signal });
      btn.addEventListener('focus', align);
      box.addEventListener('pointerleave', () => { clearTimeout(idle); btn.classList.remove('on'); }, { signal });
      box.querySelector(':scope > .ps-float')?.drop();
      box.append(btn);
      align();
      addEventListener('resize', () => (btn.isConnected ? align() : ac.abort()), { signal });
      document.addEventListener('fullscreenchange', () => {
        if (!btn.isConnected) return ac.abort(); // the page removed it
        const fs = document.fullscreenElement;
        if (fs?.contains(v) && !fs.contains(btn)) fs.append(btn);
        else if (!fs && btn.parentElement !== box) box.append(btn);
        align();
      }, { signal });
      floatChecked.set(v, btn);
    }
    let domQueued = false;
    const onDom = () => {
      domQueued = false;
      if (jw.length && !tracking) {
        if (!list('jwSites').includes(host)) GM_setValue('jwSites', [...list('jwSites'), host]);
        rememberTrack();
      }
      addButton();
      trackVideos();
      addFloat();
    };
    onDom();
    new MutationObserver(() => { if (!domQueued) domQueued = !!requestAnimationFrame(onDom); }).observe(document, { childList: true, subtree: true });

    GM_registerMenuCommand('Subtitle style', () => toggle(null));
  }

  // Runs on every page but stays idle until a video or JW player appears; the JW track memory must run before JW reads it,
  // so it starts at once on hosts where JW was seen before.
  const host = location.hostname;
  const list = (key) => (Array.isArray(GM_getValue(key)) ? GM_getValue(key) : typeof GM_getValue(key) === 'string' && GM_getValue(key) ? [GM_getValue(key)] : []);
  function setOff(off) {
    if (off) try {
      const a = JSON.parse(localStorage.getItem('strmcx:accessibility') || 'null');
      if (a?.assRendering === false && list('assOff').includes(host)) {
        localStorage.setItem('strmcx:accessibility', JSON.stringify({ ...a, assRendering: true }));
        GM_setValue('assOff', list('assOff').filter((x) => x !== host));
      }
    } catch {}
    GM_setValue('offSites', off ? [...list('offSites'), host] : list('offSites').filter((x) => x !== host));
    if (OFF_FIRST) GM_setValue('onSites', off ? list('onSites').filter((x) => x !== host) : [...list('onSites'), host]);
    location.reload();
  }
  // YouTube has its own caption style menu, so the script stays off there until turned on from the menu.
  const OFF_FIRST = /(^|\.)youtube(-nocookie)?\.com$/.test(host);
  const off = list('offSites').includes(host) || (OFF_FIRST && !list('onSites').includes(host));
  if (!off && list('jwSites').includes(host)) rememberTrack();
  // strm.cx draws ASS subtitles on a canvas that CSS can't reach; its own off switch gives styleable text instead.
  if (!off) try {
    const KEY = 'strmcx:accessibility', a = JSON.parse(localStorage.getItem(KEY) || 'null');
    if ((host === 'strm.cx' || a) && a?.assRendering !== false) {
      localStorage.setItem(KEY, JSON.stringify({ ...a, assRendering: false }));
      if (!list('assOff').includes(host)) GM_setValue('assOff', [...list('assOff'), host]); // so turning off the script gives back only what it changed
    }
  } catch {} // blocked storage or junk stored value
  const jw = document.getElementsByClassName('jwplayer'), videos = document.getElementsByTagName('video');
  const present = () => jw.length > 0 || videos.length > 0;
  function found() {
    if (off) return GM_registerMenuCommand('Turn on subtitle style on this site', () => setOff(false));
    start();
  }
  if (present()) found();
  else {
    const watch = new MutationObserver(() => {
      if (!present()) return;
      watch.disconnect();
      found();
    });
    watch.observe(document, { childList: true, subtree: true });
  }
})();
