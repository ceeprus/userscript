// ==UserScript==
// @name         Firple Everywhere
// @namespace    ceeprus
// @version      1.4.7
// @description  Shows every site in the Firple font and keeps each site's line height. Icon fonts and code editors keep their own fonts. Size, letter and word spacing and ligatures can be changed from the Settings panel. Needs Firple installed.
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/ceeprus.png
// @homepage     https://github.com/ceeprus/userscript
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/fonts/firple-everywhere.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/fonts/firple-everywhere.user.js
// @supportURL   https://github.com/ceeprus/userscript/issues
// @match        *://*/*
// @exclude      *://challenges.cloudflare.com/*
// @exclude      *://*/cdn-cgi/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-start
// @license      MIT
// ==/UserScript==

(function () {
  "use strict";

  const FACE = "Firple Everywhere";
  const FACES = [
    ["Firple Regular", "Firple-Regular", "400", "normal"],
    ["Firple Bold", "Firple-Bold", "700", "normal"],
    ["Firple Italic", "Firple-Italic", "400", "italic"],
    ["Firple Bold Italic", "Firple-BoldItalic", "700", "italic"],
  ];
  const ADVANCE = 1200 / 1950; // every Firple Latin glyph is this wide, in em
  const CJK_SCALE = 81; // percent; Firple's CJK glyphs are 2 x ADVANCE = 1.23em, CJK fonts use 1em
  const MAX_TIGHTEN = 0.02; // em; Firple's side bearings are ~0.05em, past ~0.02 letters look cramped
  const SAMPLE = "The quick brown fox jumps over the lazy dog 0123456789";
  // Firple carries Nerd Font icons in the private-use area (E000-F8FF), where icon fonts live: leave those to the
  // site's font. CJK gets its own face, scaled to 1em.
  const LATIN_RANGE = "U+0-2FFF, U+A000-DFFF, U+FB00-FEFF, U+FFF0-EFFFF";
  const CJK_RANGE = "U+3000-9FFF, U+F900-FAFF, U+FF00-FFEF";
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE", "BR", "IMG", "PICTURE", "VIDEO", "AUDIO", "CANVAS", "IFRAME", "OBJECT", "EMBED"]);
  // Icon fonts that draw icons from plain letters or words (Material: "home"; WooCommerce star: "sssss").
  // Icon fonts on private-use code points are already safe through LATIN_RANGE.
  const ICON_FONT = /icon|awesome|symbol|glyph|material|dashicons|octicon|codicon|feather|lucide|tabler|remix|phosphor|fontello|icomoon|^"?fa[-\s"]|^"?(star|ETmodules)"?$/i;
  // Sites put emoji fonts first (X: XEmojiOverrides); they only cover emoji, so Firple goes right after them.
  const EMOJI_FONT = /emoji|^"?segoe ui symbol/i;
  // Editors and terminals measure their own font; swapping it under them misplaces the cursor.
  const KEEP = ".monaco-editor, .cm-editor, .CodeMirror, .ace_editor, .xterm, .excalidraw-wysiwyg, [data-firple-keep]";
  // CSS percent -> the keywords canvas fontStretch takes
  const STRETCH = { "50%": "ultra-condensed", "62.5%": "extra-condensed", "75%": "condensed", "87.5%": "semi-condensed", "112.5%": "semi-expanded", "125%": "expanded", "150%": "extra-expanded", "200%": "ultra-expanded" };

  // size: smallest size in percent (fitting a site font's width can only shrink Firple down to this). 100 = the site's
  // font size, so text is never smaller than the site's own. letters, words: extra spacing in hundredths of an em.
  const DEFAULTS = { size: 100, letters: 0, words: 0, ligatures: false };
  let cfg = { ...DEFAULTS, ...GM_getValue("settings", {}) };

  const host = location.hostname;
  const offSites = GM_getValue("off", []);
  if (offSites.includes(host)) {
    GM_registerMenuCommand(`Turn on for ${host}`, () => {
      GM_setValue("off", GM_getValue("off", []).filter((h) => h !== host));
      location.reload();
    });
    return;
  }
  GM_registerMenuCommand("Settings", () => openPanel());

  // "A, B, C" -> { lead: emoji families in front, rest: the text fonts }
  function families(list) {
    const parts = list.split(",").map((s) => s.trim());
    let i = 0;
    while (i < parts.length && EMOJI_FONT.test(parts[i])) i++;
    return { lead: parts.slice(0, i), rest: parts.slice(i) };
  }
  const ctx = document.createElement("canvas").getContext("2d");

  // One FontFace alias per size/line-box combination. FontFace with local() is plain JS,
  // so a strict page CSP can't block it the way it blocks an injected <style>.
  const aliases = new Set();
  function alias(scale, ascent, descent, gap) {
    const name = `${FACE} ${scale} ${ascent} ${descent} ${gap}${cfg.ligatures ? " L" : ""}`;
    if (aliases.has(name)) return name;
    aliases.add(name);
    for (const [full, ps, weight, style] of FACES) {
      for (const [range, s] of [[LATIN_RANGE, scale], [CJK_RANGE, CJK_SCALE]]) {
        // Overrides get multiplied by size-adjust, so divide first to keep the site's line box.
        const face = new FontFace(name, `local("${full}"), local("${ps}")`, {
          weight, style, unicodeRange: range, sizeAdjust: `${s}%`,
          ascentOverride: `${(ascent / s) * 100}%`, descentOverride: `${(descent / s) * 100}%`, lineGapOverride: `${(gap / s) * 100}%`,
          // Fira Code ligatures turn prose like "->", "!=" or "www" into symbols: off unless asked for.
          featureSettings: cfg.ligatures ? "normal" : '"calt" 0, "liga" 0',
        });
        document.fonts.add(face);
        face.load().catch(() => {});
      }
    }
    return name;
  }

  // Line gap is not in canvas metrics: read it from a hidden line box once per site font.
  const probe = document.createElement("div");
  probe.textContent = "x";
  Object.assign(probe.style, { position: "absolute", top: "-9999px", visibility: "hidden", lineHeight: "normal", whiteSpace: "nowrap", fontSize: "100px" });
  function lineHeight(cs) {
    Object.assign(probe.style, { fontFamily: cs.fontFamily, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, fontStretch: cs.fontStretch });
    document.documentElement.appendChild(probe);
    const h = probe.getBoundingClientRect().height;
    probe.remove();
    return h;
  }

  // Per site font: how to size Firple so a line of text keeps its width and height.
  const fits = new Map();
  const waiting = new Map();
  function fit(cs, el) {
    const stretch = STRETCH[cs.fontStretch] || "normal";
    const font = `${cs.fontStyle === "normal" ? "normal" : "italic"} ${cs.fontWeight} ${stretch} 100px ${cs.fontFamily}`;
    if (fits.has(font)) return fits.get(font);
    if (!waiting.has(font) && !document.fonts.check(font, SAMPLE)) {
      // Web font still loading: measuring now would size Firple to the fallback font.
      waiting.set(font, new Set());
      document.fonts.load(font, SAMPLE).catch(() => {}).then(() => {
        const els = waiting.get(font);
        waiting.set(font, null); // measure whatever renders from now on, even if the load failed
        els.forEach(enqueue);
      });
    }
    if (waiting.get(font)) return void (el && waiting.get(font).add(el));
    ctx.font = font;
    ctx.fontStretch = stretch;
    const m = ctx.measureText(SAMPLE);
    const width = m.width / SAMPLE.length / 100;
    const tighten = width < ADVANCE ? Math.max(-MAX_TIGHTEN, width - ADVANCE) : 0;
    const scale = Math.max(cfg.size, Math.min(100, Math.round(((width - tighten) / ADVANCE) * 100)));
    const ascent = Math.round(m.fontBoundingBoxAscent);
    const descent = Math.round(m.fontBoundingBoxDescent);
    const result = {
      family: alias(scale, ascent, descent, Math.max(0, Math.round(lineHeight(cs) - ascent - descent))),
      letters: Math.round((tighten + cfg.letters / 100) * 1000) / 1000,
      words: cfg.words / 100,
    };
    fits.set(font, result);
    return result;
  }

  // Spacing we add, per CSS property: [computed name, inline name, info key for the base, info key for the em amount].
  // Both inherit as px, so the ancestor's base and amount are needed to tell our value from the site's.
  const SPACING = [["letterSpacing", "letter-spacing", "base", "letters"], ["wordSpacing", "word-spacing", "wbase", "words"]];
  const px = (v) => (v === "normal" ? 0 : parseFloat(v));
  // Some custom elements replace .style with their own value (YouTube's yt-attributed-string): use the real one.
  const styleGetter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "style").get;
  const styleOf = (el) => styleGetter.call(el);
  const spacing = (info, base, amount) => (info[amount] ? `calc(${info[base]} + ${info[amount]}em)` : null);

  // element -> { letters, base, words, wbase, keep }; keep marks an editor we gave its own font back
  let swapped = new WeakMap();
  // element -> scan generation in which it was found to just inherit the swap; skipped until a stylesheet changes
  const settled = new WeakMap();
  let generation = 0;
  const upgrading = new WeakSet();
  let kept = new WeakSet(); // editor roots and everything inheriting their restored font
  function nearestSwapped(el) {
    for (let p = el.parentElement; p; p = p.parentElement) if (swapped.has(p)) return swapped.get(p);
    return null;
  }

  // Pushes { el, family, size, letter-spacing, word-spacing } (missing = leave alone) to todo.
  function check(el, todo, unsure) {
    if (SKIP_TAGS.has(el.tagName) || !(el instanceof HTMLElement) || el === panelHost) return;
    // Inside rich-text editors (ProseMirror, Gmail compose) our inline styles would be saved with the text, and
    // editors that re-render touched nodes loop with us. The editable root itself is fine: it isn't its own content.
    if (el.parentElement && el.parentElement.isContentEditable) return;
    if (el.shadowRoot) watchShadow(el.shadowRoot);
    // A custom element defined after it was inserted gets its shadow root without any DOM change.
    else if (el.localName.includes("-") && !upgrading.has(el) && window.customElements && !customElements.get(el.localName)) {
      upgrading.add(el);
      customElements.whenDefined(el.localName).then(() => enqueue(el));
    }
    if (swapped.has(el) || kept.has(el) || settled.get(el) === generation) return;
    const cs = getComputedStyle(el);
    const fam = cs.fontFamily;
    if (!fam || !cs.fontWeight) return; // no computed style (MyAnimeList has some): nothing to swap
    const { lead, rest } = families(fam);
    if (!rest.length || ICON_FONT.test(rest[0])) return;
    const parent = el.parentElement;
    if (rest[0].startsWith(`"${FACE}`)) {
      settled.set(el, generation);
      checkPseudo(el, fam);
      const info = nearestSwapped(el);
      if (el.matches(KEEP)) {
        // An editor inherited the swap: give it back the page's own font and spacing.
        swapped.set(el, { keep: true });
        kept.add(el);
        const job = { el, family: [...lead, ...rest.slice(1)].join(", ") };
        if (info) for (const [, prop, base, amount] of SPACING) if (info[amount]) job[prop] = info[base];
        return void todo.push(job);
      }
      if (!parent || !info) return;
      // Spacing inherits as px, so a different font size needs its own em value. Only when the parent's spacing is
      // still exactly ours: a site's own spacing in between stays.
      const pcs = getComputedStyle(parent);
      if (cs.fontSize === pcs.fontSize || el.closest(KEEP)) return;
      const job = { el };
      for (const [name, prop, base, amount] of SPACING) {
        if (info[amount] && cs[name] === pcs[name] && Math.abs(px(pcs[name]) - (px(info[base]) + info[amount] * parseFloat(pcs.fontSize))) < 0.01) job[prop] = spacing(info, base, amount);
      }
      if (job["letter-spacing"] || job["word-spacing"]) todo.push(job);
      return;
    }
    const pcs = parent && getComputedStyle(parent);
    // Same family as the parent usually means inherited, but the site may set the same family on it too:
    // look again once the parent is swapped.
    if (pcs && pcs.fontFamily === fam) return void (kept.has(parent) ? kept.add(el) : unsure.push(el));
    if (el.closest(KEEP)) return; // checked last: it walks every ancestor
    const f = fit(cs, el);
    if (!f) return;
    const job = { el, family: [...lead, `"${f.family}"`, ...rest].join(", ") };
    const info = { letters: f.letters, words: f.words, fam, family: job.family };
    for (const [name, prop, base, amount] of SPACING) {
      // An inherited spacing already holds an ancestor's addition: start from that ancestor's base.
      const anc = pcs && cs[name] === pcs[name] && nearestSwapped(el);
      info[base] = anc && anc[base] ? anc[base] : cs[name] === "normal" ? "0px" : cs[name];
      job[prop] = spacing(info, base, amount);
    }
    swapped.set(el, info);
    // Chrome shrinks text whose only font is "monospace" (16px -> 13px); naming another font first undoes that.
    if (/^monospace(, monospace)*$/.test(fam)) job.size = cs.fontSize;
    todo.push(job);
    checkPseudo(el, fam);
  }

  // ::before/::after/::placeholder with their own font rule (Gemini's prompt placeholder) don't see the element's
  // inline style. They get a rule in a constructed sheet, which page CSP doesn't block. Read once per element:
  // rescans would otherwise read pseudo styles on every element again.
  let sheet = null;
  let pseudoId = 0;
  const pseudoRules = [];
  let pseudoSeen = new WeakSet();
  function checkPseudo(el, fam) {
    if (pseudoSeen.has(el)) return;
    pseudoSeen.add(el);
    for (const p of el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? ["::before", "::after", "::placeholder"] : ["::before", "::after"]) {
      const ps = getComputedStyle(el, p);
      if (ps.fontFamily === fam || (p !== "::placeholder" && /^(none|normal)$/.test(ps.content))) continue;
      const { lead, rest } = families(ps.fontFamily);
      if (!rest.length || ICON_FONT.test(rest[0])) continue;
      const f = fit(ps, null);
      if (!f) continue; // its web font is still loading; rare enough to skip
      el.dataset.firplePseudo ||= ++pseudoId;
      pseudoRules.push(`[data-firple-pseudo="${el.dataset.firplePseudo}"]${p}{font-family:${[...lead, `"${f.family}"`, ...rest].join(", ")} !important}`);
    }
  }
  function pseudoSheet() {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    return sheet;
  }
  function writePseudo() {
    if (!pseudoRules.length) return;
    pseudoSheet();
    for (const r of pseudoRules.splice(0)) sheet.insertRule(r, sheet.cssRules.length);
  }

  // Everything we wrote inline, so a settings change can take it all back and swap again, and what the site had
  // inline before (body style="font-family:Arial"), so taking ours back puts the site's value back, not nothing.
  let touched = [];
  let touchedSet = new WeakSet();
  const original = new WeakMap(); // element -> Map(property -> [value, priority])
  function write(el, prop, value, priority) {
    const st = styleOf(el);
    let o = original.get(el);
    if (!o) original.set(el, (o = new Map()));
    if (!o.has(prop)) o.set(prop, [st.getPropertyValue(prop), st.getPropertyPriority(prop)]);
    st.setProperty(prop, value, priority);
  }
  function unwrite(el, prop) {
    const o = original.get(el);
    if (!o || !o.has(prop)) return;
    const [value, priority] = o.get(prop);
    o.delete(prop);
    if (value) styleOf(el).setProperty(prop, value, priority);
    else styleOf(el).removeProperty(prop);
  }
  const unwriteAll = (el) => { for (const p of [...(original.get(el)?.keys() || [])]) unwrite(el, p); };

  function swap(root) {
    let els = root.nodeType === 1 ? [root, ...root.querySelectorAll("*")] : [...root.querySelectorAll("*")];
    // Each pass reads everything, then writes, so the page restyles once per pass instead of once per element.
    // A `* { font-family }` reset makes every level "unsure", so a pass gets one level deeper: allow deep pages.
    for (let pass = 0; els.length && pass < 100; pass++) {
      const todo = [];
      const unsure = [];
      for (const el of els) {
        try {
          check(el, todo, unsure);
        } catch {} // one odd element must not stop the rest of the page
      }
      for (const job of todo) {
        try {
          if (job.family) write(job.el, "font-family", job.family, "important");
          if (job.size) write(job.el, "font-size", job.size, "");
          for (const [, prop] of SPACING) if (job[prop]) write(job.el, prop, job[prop], "important");
          if (!touchedSet.has(job.el)) {
            touchedSet.add(job.el);
            touched.push(new WeakRef(job.el));
          }
        } catch {}
      }
      try {
        writePseudo();
      } catch {
        pseudoRules.length = 0;
      }
      if (!todo.length) break; // nothing changed, so a second look would see the same (parent's font still loading)
      els = unsure;
    }
  }

  // Settings changed: take back every inline value and every pseudo rule, then swap the page again right away.
  function restyle() {
    const old = touched;
    touched = [];
    touchedSet = new WeakSet();
    swapped = new WeakMap();
    kept = new WeakSet();
    pseudoSeen = new WeakSet();
    generation++;
    fits.clear();
    for (const ref of old) {
      const el = ref.deref();
      if (el) unwriteAll(el);
    }
    if (sheet) while (sheet.cssRules.length) sheet.deleteRule(0);
    queue.add(document);
    flush();
  }

  const queue = new Set();
  let scheduled = false;
  let ready = false;
  let soon = false;
  let microBudget = 50; // before-paint flushes allowed per frame, so a site that answers our writes can't hang the tab
  // added: a new element. Once the page has loaded those are swapped before the next paint: hover cards and menus
  // that sites add from their own frame callbacks would otherwise show the old font for a frame (YouTube).
  // Everything else (class changes, page load) batches per frame, as some apps toggle classes every frame.
  function enqueue(node, added) {
    queue.add(node);
    if (!ready) return;
    if (added && !soon && microBudget > 0 && document.readyState === "complete") {
      microBudget--;
      soon = true;
      queueMicrotask(flush);
    }
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      microBudget = 50;
      flush();
    });
  }
  const rechecks = new Set();
  function flush() {
    soon = false;
    for (const r of rechecks) if (r.isConnected) recheckSwapped(r);
    rechecks.clear();
    for (const s of shadows) if (!s.isConnected) shadows.delete(s);
    const nodes = queue.has(document) ? [document, ...shadows] : [...queue];
    queue.clear();
    for (const n of nodes) if (n.isConnected) swap(n);
  }

  // Open shadow roots (web components) have their own tree: watch and scan each one like the page.
  const shadows = new Set();
  function watchShadow(root) {
    if (shadows.has(root)) return;
    shadows.add(root);
    observer.observe(root, OBSERVE);
    try {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, pseudoSheet()]; // pseudo rules for elements inside it
    } catch {}
    enqueue(root);
  }
  // Attaching a shadow root fires no mutation. Only takes effect when the script runs in the page's world.
  try {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      if (init && init.mode === "open") queueMicrotask(() => ready && watchShadow(root));
      return root;
    };
  } catch {}

  // A stylesheet that arrives late changes fonts without touching the elements, so look over the whole page again,
  // including elements that only inherited before. Each rescan waits longer (0.5 s up to 5 s): apps that add
  // styles all the time would otherwise rescan big pages twice a second.
  let rescanTimer = 0;
  let rescanDelay = 500;
  function rescan() {
    if (rescanTimer) return;
    rescanTimer = setTimeout(() => {
      rescanTimer = 0;
      rescanDelay = Math.min(5000, rescanDelay * 1.5);
      touched = touched.filter((ref) => ref.deref()); // drop elements the page has thrown away (endless feeds)
      generation++;
      rechecks.add(document);
      enqueue(document);
    }, rescanDelay);
  }

  // The inline swap hides a later change of the site's own font (Steam: body is Arial until a Motiva Sans sheet
  // lands; Web Font Loader's wf-active class). Peel the swaps off, read once, put back the unchanged ones and redo
  // the rest. All in one task, so nothing flickers.
  function recheckSwapped(root) {
    const els = (root.nodeType === 1 ? [root] : [...root.querySelectorAll('[style*="Firple Everywhere"]')]).filter((el) => swapped.get(el)?.fam);
    for (const el of els) unwrite(el, "font-family");
    const changed = els.filter((el) => getComputedStyle(el).fontFamily !== swapped.get(el).fam);
    for (const el of els) if (!changed.includes(el)) write(el, "font-family", swapped.get(el).family, "important");
    for (const el of changed) {
      unwriteAll(el);
      swapped.delete(el);
    }
  }

  // A class change re-checks only that element: some apps toggle classes on <body> every frame, and a walk of the
  // whole subtree each time stalls big pages. Classes that restyle descendants' fonts come with a font load
  // (Web Font Loader's wf-active on <html>), which rescans the whole page below.
  function onClass(t) {
    settled.delete(t);
    // Not <html>/<body>: peeling their font off restyles the whole page, and apps flip their classes constantly.
    if (swapped.has(t) && t !== document.documentElement && t !== document.body) rechecks.add(t);
    enqueue(t);
  }
  // A site font that finished loading changes its size, and sites switch fonts at that moment (wf-active):
  // measure again and look over the page again.
  document.fonts.addEventListener("loadingdone", (e) => {
    if (!e.fontfaces.some((f) => !f.family.startsWith(FACE))) return;
    fits.clear();
    rescan();
  });
  const isSheet = (n) => n.tagName === "STYLE" || (n.tagName === "LINK" && /stylesheet/i.test(n.rel));

  // Do nothing unless Firple is installed: sizing a fallback font as if it were Firple would squash it.
  new FontFace(FACE, 'local("Firple Regular"), local("Firple-Regular")').load().then(() => {
    ready = true;
    requestAnimationFrame(flush);
  }, () => observer.disconnect());

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      const t = r.target;
      if (r.attributeName === "style") {
        const info = swapped.get(t);
        const inline = t instanceof HTMLElement ? styleOf(t).getPropertyValue("font-family") : "";
        if (info && (info.keep ? !inline : !inline.includes(FACE))) {
          // The site rewrote the style attribute and dropped the swap (or an editor's restored font): do it again.
          // Drop our spacing too, or the next swap reads it as the site's and adds to it (Excalidraw, per keystroke).
          if (!info.keep) for (const [, prop] of SPACING) unwrite(t, prop);
          original.delete(t); // the site's new style attribute is its own now
          swapped.delete(t);
          kept.delete(t);
          enqueue(t);
        } else if (!info && inline) {
          // The site set a font on an element that only inherited the swap.
          settled.delete(t);
          enqueue(t);
        }
      } else if (r.type === "attributes") onClass(t);
      else if (t.nodeName === "STYLE") rescan(); // CSS-in-JS rewrites a <style>'s text
      else for (const n of r.addedNodes) if (n.nodeType === 1) isSheet(n) ? rescan() : enqueue(n, true);
    }
  });
  const OBSERVE = { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] };
  observer.observe(document, OBSERVE);
  document.addEventListener("load", (e) => e.target.tagName === "LINK" && rescan(), true);
  window.addEventListener("load", rescan);
  enqueue(document);

  // ---------- Settings panel ----------
  // Closed shadow root: the page's CSS can't reach in, and the scan above never walks into it.
  const ROWS = [
    // key, word, full name, min, max, step, unit, Tabler outline icon paths
    ["size", "Size", "Text size. Firple is shrunk to fit each site's font, never below this; 100% matches the site's font size", 75, 120, 1, "%", '<path d="M3 7v-2h13v2"/><path d="M10 5v14"/><path d="M12 19h-4"/><path d="M15 13v-1h6v1"/><path d="M18 12v7"/><path d="M17 19h2"/>'],
    ["letters", "Letters", "Letter spacing, in hundredths of a letter", -5, 10, 0.5, "", '<path d="M5 12v-5.5a2.5 2.5 0 0 1 5 0v5.5m0 -4h-5"/><path d="M13 4l3 8l3 -8"/><path d="M5 18h14"/><path d="M17 20l2 -2l-2 -2"/><path d="M7 16l-2 2l2 2"/>'],
    ["words", "Words", "Word spacing, in hundredths of a letter (Firple's spaces are wide)", -40, 40, 1, "", '<path d="M4 10v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1 -1v-3"/>'],
  ];
  const ICON_LIG = '<path d="M9 15l6 -6"/><path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464"/><path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463"/>';
  const ICON_RESET = '<path d="M9 14l-4 -4l4 -4"/><path d="M5 10h11a4 4 0 1 1 0 8h-1"/>';
  const ICON_CLOSE = '<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>';
  const svg = (paths) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const CSS = `
    :host { all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647; }
    .panel { width: 284px; box-sizing: border-box; color-scheme: dark; color: #e6e6e9; font: 13px/1.4 system-ui, sans-serif;
      background: rgba(22,22,26,.88); backdrop-filter: blur(12px); border: 1px solid rgba(255,255,255,.09); border-radius: 12px;
      box-shadow: 0 12px 32px rgba(0,0,0,.45); padding: 6px 12px 12px; cursor: grab; touch-action: none; -webkit-user-select: none; user-select: none;
      transform-origin: top right; }
    .panel.dragging { cursor: grabbing; }
    @media (prefers-reduced-motion: no-preference) {
      .panel { animation: in 180ms cubic-bezier(0.22, 1, 0.36, 1); }
      @keyframes in { from { opacity: 0; transform: scale(.95); } }
    }
    header { display: flex; align-items: center; justify-content: space-between; height: 36px; }
    h1 { font-size: 13px; font-weight: 600; margin: 0; }
    button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; border-radius: 8px; }
    .icon { display: grid; place-items: center; width: 28px; height: 28px; color: #a1a1aa; }
    @media (hover: hover) and (pointer: fine) { .icon:hover, .foot button:hover { background: rgba(255,255,255,.08); color: #fff; } }
    .icon:active, .foot button:active { transform: scale(.97); }
    .row { display: grid; grid-template-columns: 18px 60px 1fr 50px 28px; align-items: center; gap: 6px; height: 36px; }
    .row > svg { color: #8b8b94; }
    input[type=range] { width: 100%; margin: 0; accent-color: #8ab4ff; cursor: pointer; }
    .num { width: 50px; box-sizing: border-box; font: inherit; font-variant-numeric: tabular-nums; text-align: right; color: inherit;
      background: none; border: 1px solid transparent; border-radius: 6px; padding: 2px 4px; cursor: text; }
    .num:focus { -webkit-user-select: text; user-select: text; outline: none; border-color: #8ab4ff; background: rgba(255,255,255,.06); }
    .reset[hidden] { visibility: hidden; display: grid; }
    .switch { width: 34px; height: 20px; border-radius: 10px; background: #3f3f46; position: relative; justify-self: end; grid-column: 3 / 5; }
    .switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #e6e6e9; transition: transform 160ms ease-out; }
    .switch[aria-checked=true] { background: #8ab4ff; }
    .switch[aria-checked=true]::after { transform: translateX(14px); }
    .foot { display: flex; gap: 8px; margin-top: 8px; }
    .foot button { flex: 1; height: 32px; background: rgba(255,255,255,.05); }
    .foot button.armed { background: rgba(255,90,90,.2); color: #ffb4b4; }
    :focus-visible { outline: 2px solid #8ab4ff; outline-offset: 1px; }
  `;

  let panelHost = null;
  let closePanel = null;
  function openPanel() {
    if (panelHost) return closePanel();
    panelHost = document.createElement("firple-settings");
    const root = panelHost.attachShadow({ mode: "closed" });
    const css = new CSSStyleSheet();
    css.replaceSync(CSS);
    root.adoptedStyleSheets = [css];
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Firple Everywhere settings");
    panel.innerHTML = `<header><h1>Firple</h1><button class="icon close" aria-label="Close" title="Close (Esc)">${svg(ICON_CLOSE)}</button></header>`
      + ROWS.map(([key, word, full, min, max, step, unit, icon]) => `<div class="row" data-key="${key}" title="${full}">${svg(icon)}<span>${word}</span>`
        + `<input type="range" min="${min}" max="${max}" step="${step}" aria-label="${full}">`
        + `<input class="num" type="text" inputmode="decimal" aria-label="${word} value">`
        + `<button class="icon reset" aria-label="Reset ${word}" title="Reset">${svg(ICON_RESET)}</button></div>`).join("")
      + `<div class="row" title="Programming ligatures: -> and != become arrows and symbols">${svg(ICON_LIG)}<span>Ligatures</span>`
      + `<button class="switch" role="switch" aria-label="Ligatures"></button></div>`
      + `<div class="foot"><button class="off">Off here</button><button class="all">Reset all</button></div>`;
    root.appendChild(panel);
    document.documentElement.appendChild(panelHost);

    const units = Object.fromEntries(ROWS.map((r) => [r[0], r[6]]));
    function show() {
      for (const row of panel.querySelectorAll(".row[data-key]")) {
        const k = row.dataset.key;
        row.querySelector("input[type=range]").value = cfg[k];
        if (root.activeElement !== row.querySelector(".num")) row.querySelector(".num").value = cfg[k] + units[k];
        row.querySelector(".reset").hidden = cfg[k] === DEFAULTS[k];
      }
      panel.querySelector(".switch").setAttribute("aria-checked", cfg.ligatures);
    }
    let saveTimer = 0;
    let frame = 0;
    function set(patch) {
      cfg = { ...cfg, ...patch };
      show();
      // Live apply once per frame while a slider moves; save after it settles.
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; restyle(); });
      clearTimeout(saveTimer);
      // Only what differs from the defaults, so a later default change still reaches people who moved one slider.
      saveTimer = setTimeout(() => GM_setValue("settings", Object.fromEntries(Object.entries(cfg).filter(([k, v]) => v !== DEFAULTS[k]))), 400);
    }
    for (const [key, , , min, max] of ROWS) {
      const row = panel.querySelector(`.row[data-key="${key}"]`);
      const num = row.querySelector(".num");
      row.querySelector("input[type=range]").addEventListener("input", (e) => set({ [key]: +e.target.value }));
      row.addEventListener("dblclick", (e) => e.target.type !== "text" && set({ [key]: DEFAULTS[key] }));
      row.querySelector(".reset").addEventListener("click", () => set({ [key]: DEFAULTS[key] }));
      const typed = () => {
        const v = parseFloat(num.value.replace(",", "."));
        if (Number.isFinite(v)) set({ [key]: Math.min(max, Math.max(min, v)) });
        else show();
      };
      num.addEventListener("focus", () => { num.value = cfg[key]; num.select(); });
      num.addEventListener("blur", () => { typed(); num.value = cfg[key] + units[key]; });
      num.addEventListener("keydown", (e) => { if (e.key === "Enter") num.blur(); });
    }
    panel.querySelector(".switch").addEventListener("click", () => set({ ligatures: !cfg.ligatures }));
    // Two presses for anything that reloads the page or throws settings away.
    function twoPress(btn, label, armedLabel, action) {
      let armed = 0;
      btn.addEventListener("click", () => {
        if (armed) return action();
        btn.textContent = armedLabel;
        btn.classList.add("armed");
        armed = setTimeout(() => { armed = 0; btn.textContent = label; btn.classList.remove("armed"); }, 3000);
      });
    }
    twoPress(panel.querySelector(".off"), "Off here", `Turn off on ${host}?`, () => {
      GM_setValue("off", [...GM_getValue("off", []), host]);
      location.reload();
    });
    twoPress(panel.querySelector(".all"), "Reset all", "Press again", () => {
      set({ ...DEFAULTS });
      const btn = panel.querySelector(".all");
      btn.textContent = "Reset all";
      btn.classList.remove("armed");
    });

    function close() {
      if (!panelHost) return;
      panelHost.remove();
      panelHost = null;
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", esc, true);
    }
    const outside = (e) => !e.composedPath().includes(panelHost) && close();
    const esc = (e) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", esc, true);
    panel.querySelector(".close").addEventListener("click", close);
    closePanel = close;

    // Drag from any empty part. The panel eases after the pointer (~45ms) unless reduced motion asks for 1:1.
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let pos = { x: 0, y: 0 };
    let goal = { x: 0, y: 0 };
    let start = null;
    let raf = 0;
    let last = 0;
    const place = () => (panelHost.style.translate = `${pos.x}px ${pos.y}px`);
    function follow(t) {
      const dt = last ? t - last : 16;
      last = t;
      const k = 1 - Math.exp(-dt / 45);
      pos = { x: pos.x + (goal.x - pos.x) * k, y: pos.y + (goal.y - pos.y) * k };
      place();
      raf = Math.abs(goal.x - pos.x) + Math.abs(goal.y - pos.y) > 0.5 ? requestAnimationFrame(follow) : ((pos = { ...goal }), place(), 0);
    }
    panel.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, input")) return;
      start = { x: e.clientX - goal.x, y: e.clientY - goal.y };
      panel.setPointerCapture(e.pointerId);
      panel.classList.add("dragging");
    });
    panel.addEventListener("pointermove", (e) => {
      if (!start) return;
      // Keep 40px of the panel on screen.
      const r = panelHost.getBoundingClientRect();
      const baseX = r.left - pos.x, baseY = r.top - pos.y;
      goal = {
        x: Math.min(innerWidth - 40 - baseX, Math.max(40 - r.width - baseX, e.clientX - start.x)),
        y: Math.min(innerHeight - 40 - baseY, Math.max(-baseY, e.clientY - start.y)),
      };
      if (calm.matches) return void ((pos = { ...goal }), place());
      if (!raf) { last = 0; raf = requestAnimationFrame(follow); }
    });
    const stop = () => { start = null; panel.classList.remove("dragging"); };
    panel.addEventListener("pointerup", stop);
    panel.addEventListener("pointercancel", stop);

    show();
  }
})();
