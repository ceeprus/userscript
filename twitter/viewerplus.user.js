// ==UserScript==
// @name         Twitter - Viewer +
// @namespace    https://github.com/ceeprus
// @version      1.61
// @description  Adds a panel to X profiles that hides pinned posts, replies, quotes, retweets, plain posts, media posts or text-only posts, each with a live count. Hides promoted posts and the "Discover more" posts under a thread. Also has toggles for compact media, hiding post text, media or the engagement bar, a "show only checked" mode, fast retweets, hiding "Post Video" from the video menu, and the browser's own right-click menu on photos. Matches your X theme and accent colour.
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-x.png
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/twitter/viewerplus.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/twitter/viewerplus.user.js
// ==/UserScript==

// Re-applies on every timeline change, since X recycles tweet nodes.
// Relies on some hashed X classes and English UI strings.

(function () {
  'use strict';

  const BOX_ID     = 'cee-vp-box';
  const BODY_ID    = 'cee-vp-body';
  const TITLE_ID   = 'cee-vp-title';
  const TITLE_TEXT = 'Twitter - Viewer +';
  const DOCK_ID    = 'cee-vp-dock';
  const STORE_KEY  = 'cee-vp-state';

  // X sets its font per-element, not on a parent, so apply Chirp explicitly (else serif).
  const FONT_STACK = 'TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  // X serves two web apps at once (the 2026 rewrite has almost no data-testids), so each selector
  // lists the old form first, then the new one. New-app tweets are the <article> directly under a
  // [data-href] link wrapper; a quoted tweet has its own wrapper inside the embedded-tweet frame.
  const NEW_TWEET = '[data-href] > article:not([data-slot="embedded-tweet-frame"] article)';
  const TWEET_SEL = '[data-testid="tweet"], ' + NEW_TWEET;
  const CELL_SEL  = '[data-testid="cellInnerDiv"], main li[data-index]';
  const TEXT_SEL  = '[data-testid="tweetText"], [data-href] > article div[dir="auto"]:not(.x-middot-group *)';
  const NAME_SEL  = '[data-testid="User-Name"], .x-middot-group';
  const QUOTE_SEL = '[data-slot="embedded-tweet-frame"]';
  const REPLY_BTN = '[data-testid="reply"], [data-engagement-action="reply"]';

  // Leaf media nodes, for detection and the media modifiers.
  const MEDIA_SEL = '[data-testid="tweetPhoto"], [data-testid="videoComponent"], ' +
                    '[data-testid="card.wrapper"], [data-testid="card.layoutLarge.media"], ' +
                    '[data-href] > article [data-slot="xds-context-menu-trigger"], [data-href] > article video, ' +
                    '[data-href] > article a[href^="https://t.co/"]:has(img), [data-href] > article a:has(> [style*="aspect-ratio"])';
  const COMPACT_MEDIA_MAX = 120; // px tall

  // Whole-post filters, each with a hidden/total count. Pinned goes last because its row hides off a profile.
  const FILTERS = [
    { key: 'posts',      label: 'Hide just posts' },
    { key: 'replies',    label: 'Hide replies' },
    { key: 'quotes',     label: 'Hide quote retweets' },
    { key: 'retweets',   label: 'Hide retweets' },
    { key: 'mediaposts', label: 'Hide media posts' },
    { key: 'textonly',   label: 'Hide text-only posts' },
    { key: 'pinned',     label: 'Hide Pinned post' },
  ];

  // Display modifiers: change parts of each post.
  const MODIFIERS = [
    { key: 'compact',        label: 'Compact media' },
    { key: 'hideMedia',      label: 'Hide media' },
    { key: 'hideText',       label: 'Hide post text' },
    { key: 'hideEngagement', label: 'Hide engagement bar' },
  ];

  // Row icons (24x24 paths). X's own glyphs where it has them.
  const ICONS = {
    pinned:         'M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z',
    replies:        'M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067c-4.49.1-8.183-3.51-8.183-8.01zm8.005-6c-3.317 0-6.005 2.69-6.005 6 0 3.37 2.77 6.08 6.138 6.01l.351-.01h1.761v2.3l5.087-2.81c1.951-1.08 3.163-3.13 3.163-5.36 0-3.39-2.744-6.13-6.129-6.13H9.756z',
    quotes:         'M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z',
    retweets:       'M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z',
    posts:          'M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM14 17H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z',
    mediaposts:     'M3 5.5C3 4.119 4.119 3 5.5 3h13C19.881 3 21 4.119 21 5.5v13c0 1.381-1.119 2.5-2.5 2.5h-13C4.119 21 3 19.881 3 18.5v-13zM5.5 5c-.276 0-.5.224-.5.5v9.086l3-3 3 3 5-5 3 3V5.5c0-.276-.224-.5-.5-.5h-13zM19 15.414l-3-3-5 5-3-3-3 3V18.5c0 .276.224.5.5.5h13c.276 0 .5-.224.5-.5v-3.086zM9.75 7C8.784 7 8 7.784 8 8.75s.784 1.75 1.75 1.75 1.75-.784 1.75-1.75S10.716 7 9.75 7z',
    textonly:       'M14 17H4v2h10v-2zm6-8H4v2h16V9zM4 15h16v-2H4v2zM4 5v2h16V5H4z',
    compact:        'M7.41 18.59L8.83 20 12 16.83 15.17 20l1.41-1.41L12 14l-4.59 4.59zm9.18-13.18L15.17 4 12 7.17 8.83 4 7.41 5.41 12 10l4.59-4.59z',
    hideText:       'M3.27 5 2 6.27l6.97 6.97L6.5 19h3l1.57-3.66L16.73 21 18 19.73 3.55 5.27 3.27 5zM6 5v.18L8.82 8h2.4l-.72 1.68 2.1 2.1L14.21 8H20V5H6z',
    hideMedia:      'M21 5c0-1.1-.9-2-2-2H5.83L21 18.17V5zM2.81 2.81 1.39 4.22 3 5.83V19c0 1.1.9 2 2 2h13.17l1.61 1.61 1.41-1.41L2.81 2.81zM6 17l3-4 2.25 3 .82-1.1 2.1 2.1H6z',
    hideEngagement: 'M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91zm4.187 7.69c-1.351 2.48-4.001 5.12-8.379 7.67l-.503.3-.504-.3c-4.379-2.55-7.029-5.19-8.382-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.798 2.01 1.429-1.45 3.146-2.1 4.796-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z',
    invert:         'M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3L5 6.99h3V14h2V6.99h3L9 3z',
    fastRetweet:    'M7 2v11h3v9l7-12h-4l4-8z',
    hidePostVideo:  'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z',
    loadAhead:      'M18 6.41 16.59 5 12 9.58 7.41 5 6 6.41l6 6zm0 6.59-1.41-1.41L12 16.17l-4.59-4.58L6 13l6 6z',
    nativePhotoMenu: 'M3 3h18v4H3V3zm0 6h18v2H3V9zm0 4h18v2H3v-2zm0 4h12v2H3v-2z',
    feedFilter:     'M4.25 5.61C6.27 8.2 10 13 10 13v6c0 .55.45 1 1 1h2c.55 0 1-.45 1-1v-6s3.72-4.8 5.74-7.39A.998.998 0 0 0 18.95 4H5.04c-.83 0-1.3.95-.79 1.61z',
    chevron:        'M3.543 8.96l1.414-1.42L12 14.59l7.043-7.05 1.414 1.42L12 17.41z',
    reset:          'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
    hideDiscover:   'M12 10.9c-.61 0-1.1.49-1.1 1.1s.49 1.1 1.1 1.1c.61 0 1.1-.49 1.1-1.1s-.49-1.1-1.1-1.1zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm2.19 12.19L6 18l3.81-8.19L18 6l-3.81 8.19z',
    hideAds:        'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 13.85 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z',
  };

  // Toggle state + cumulative id sets so counters survive node recycling. The sets are capped so
  // a marathon scroll can't grow them without bound (oldest ids drop once over the limit).
  const ID_CAP    = 4000;
  const state     = {};
  const seen      = {}; // ids ever classified into a filter
  const hiddenIds = {}; // ids actually hidden while a filter was on
  FILTERS.forEach(f => { state[f.key] = false; seen[f.key] = new Set(); hiddenIds[f.key] = new Set(); });
  const allSeen      = new Set(); // every post id classified, for the "Show only checked" count
  const invertHidden = new Set(); // ids hidden by "Show only checked" under the current filter set
  let lastInvertSig  = false;
  MODIFIERS.forEach(m => { state[m.key] = false; });
  state.invert = false; // filters become "show only checked" instead of "hide checked"
  state.fastRetweet = false; // the repost button confirms instantly, skipping the Quote menu
  state.hidePostVideo = false; // removes "Post Video" from the video right-click menu
  state.nativePhotoMenu = false; // right-clicking a photo opens the browser's menu, not X's
  state.hideAds = true; // hides promoted posts ("Ad from ...")
  state.hideDiscover = true; // hides the "Discover more" posts X appends under a thread
  state.feedFilter = false; // drops hidden posts from X's feed data instead of shrinking their rows
  state.loadAhead = true; // asks X for the next page early while filtering, so scrolling never stalls

  // Each kind of page keeps its own filter set (the Filters rows plus "Show only checked"). Ads, "Discover more",
  // Display and Tools are shared. state always holds the current page's set; syncScope swaps it on navigation.
  const SCOPES = { home: 'Home', profile: 'Profiles', notifications: 'Notifications', other: 'Other pages' };
  const SCOPE_KEYS = FILTERS.map(f => f.key).concat('invert');
  const scopes = {};
  Object.keys(SCOPES).forEach(sc => { scopes[sc] = {}; SCOPE_KEYS.forEach(k => { scopes[sc][k] = false; }); });
  let activeScope = null;

  // Hidden-row rules kept: each is a :has() rule the browser checks on every row, so far fewer than ids.
  // Past the cap the oldest rows drop their rule and size back up if they remount.
  const ROW_CAP = 600;

  // Add to a Set, evicting the oldest entry if it would exceed the cap (insertion order = age).
  function addCapped(set, id, cap = ID_CAP) {
    if (set.has(id)) return;
    if (set.size >= cap) set.delete(set.values().next().value);
    set.add(id);
  }

  // Secondary grey for the active X theme; X's own #71767b is under 4.5:1 on the dark cards.
  let MUTED = '#8b98a5';
  function mutedColor() {
    const m = (getComputedStyle(document.body).backgroundColor || '').match(/\d+/g);
    if (!m) return '#8b98a5';
    return (+m[0] + +m[1] + +m[2]) > 382 ? '#536471' : '#8b98a5';
  }

  let collapsed       = false; // panel minimised
  const sidebarHidden = { people: false, trends: false }; // sidebar boxes folded into chips
  const groupCollapsed = { filters: false, display: false, tools: false }; // each section's minimise state
  let activeProfile   = null;  // handle of the profile the counters currently belong to
  let activeHomeTab   = null;  // home feed tab the counters belong to
  let textWasActive   = false; // whether hide-post-text ran last pass (so we can undo "Show more")
  let filtersWereActive = false; // ran the tweet-hiding pass last time (so we can restore once)
  let modsWereActive    = false; // ran the modifier pass last time (so we can restore once)

  function loadState() {
    let saved = null;
    try { if (typeof GM_getValue === 'function') saved = GM_getValue(STORE_KEY, null); } catch (e) {}
    if (!saved || typeof saved !== 'object') return;
    if (saved.toggles) Object.keys(state).forEach(k => {
      if (typeof saved.toggles[k] === 'boolean') state[k] = saved.toggles[k];
    });
    // 1.58 and older kept one set for every page and never filtered notifications: copy it, notifications start off.
    Object.keys(scopes).forEach(sc => SCOPE_KEYS.forEach(k => {
      const v = saved.scopes ? saved.scopes[sc] && saved.scopes[sc][k] : sc !== 'notifications' && state[k];
      if (typeof v === 'boolean') scopes[sc][k] = v;
    }));
    if (typeof saved.collapsed === 'boolean') collapsed = saved.collapsed;
    if (saved.groups && typeof saved.groups === 'object') Object.keys(groupCollapsed).forEach(k => {
      if (typeof saved.groups[k] === 'boolean') groupCollapsed[k] = saved.groups[k];
    });
    if (saved.sidebar && typeof saved.sidebar === 'object') Object.keys(sidebarHidden).forEach(k => {
      if (typeof saved.sidebar[k] === 'boolean') sidebarHidden[k] = saved.sidebar[k];
    });
  }

  function saveState() {
    try {
      if (typeof GM_setValue !== 'function') return;
      if (activeScope) SCOPE_KEYS.forEach(k => { scopes[activeScope][k] = state[k]; });
      const toggles = {};
      Object.keys(state).forEach(k => { toggles[k] = state[k]; });
      GM_setValue(STORE_KEY, { toggles, scopes, collapsed, groups: groupCollapsed, sidebar: sidebarHidden });
    } catch (e) {}
  }

  // Sidebar modules the panel sits above: people modules first (single-post pages lead with "Relevant
  // people"), then trends, since the home sidebar sometimes has only news and trends.
  const PEOPLE = ['you might like', 'who to follow', 'relevant people'];
  const TRENDS = ["what's happening", 'trending now', 'trends for you'];
  const HEAD_SEL = 'aside section h2, aside[role="complementary"] [role="heading"], [data-testid="sidebarColumn"] [role="heading"]';
  const headName = h => h.textContent.trim().toLowerCase().replace(/\u2019/g, "'");
  // The sidebar module whose heading is in the list (new app: a rounded <section> with an <h2>).
  // Falls back to a markup marker (new app), so other languages and renamed headings still match.
  const MARKERS = { people: 'main + aside section:has([data-who-to-follow])', trends: 'main + aside section:has(a[href^="/i/trending/"])' };
  function findModule(list, heads = document.querySelectorAll(HEAD_SEL), marker) {
    const h = Array.from(heads).find(x => list.includes(headName(x)));
    if (h) return { section: h.closest('section, aside') || h.parentElement, label: h.textContent.trim() };
    const sec = marker && document.querySelector(marker);
    const sh = sec && sec.querySelector('h2, [role="heading"]');
    return sec ? { section: sec, label: sh ? sh.textContent.trim() : '' } : null;
  }
  function findSection() {
    const aside = document.querySelector('aside[aria-label="Who to follow"]');
    if (aside) return aside;
    const heads = document.querySelectorAll(HEAD_SEL);
    const m = findModule(PEOPLE, heads, MARKERS.people) || findModule(TRENDS, heads, MARKERS.trends);
    return m && m.section;
  }

  // X's sidebar footer (Terms, Privacy, Cookies, ... and the X Corp. line): always hidden, no toggle.
  // The climb stops below anything that also holds a module, the search box or the timeline.
  function hideFooter() {
    // The exact Terms page: a substring match also hits handles such as /toshi in the sidebar or search results.
    // The last one: the footer ends the page, and a profile bio can link /tos before it.
    const link = Array.from(document.querySelectorAll('a[href*="tos"]'))
      .findLast(l => /^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?tos\/?$/i.test(l.pathname) && /(^|\.)(x|twitter)\.com$/.test(l.hostname) &&
        !l.closest('[role="dialog"], [data-testid="primaryColumn"], article, li[data-index]'));
    if (!link) return;
    let node = link;
    while (node.parentElement && node.parentElement !== document.body &&
           !node.parentElement.querySelector('section, h2, [role="heading"], input, main, [data-testid="primaryColumn"], #' + BOX_ID)) {
      node = node.parentElement;
    }
    if (node.style.display !== 'none') node.style.display = 'none';
  }

  // "You might like" and "What's happening" can fold into chips (arrow points right while folded), kept across visits.
  // A card that also holds the panel, the search box or the timeline is never hidden.
  function sidebarCards() {
    const heads = document.querySelectorAll(HEAD_SEL);
    const out = {};
    for (const [key, list] of [['people', PEOPLE], ['trends', TRENDS]]) {
      const m = findModule(list, heads, MARKERS[key]);
      if (!m || !m.label) continue;
      const card = findCard(m.section);
      if (card.querySelector('#' + BOX_ID + ', #' + DOCK_ID + ', input, main')) continue;
      out[key] = { card, label: m.label };
    }
    return out;
  }

  function setSidebarHidden(key, hide) {
    sidebarHidden[key] = hide;
    saveState();
    applySidebar();
  }

  // A round icon button; click, Enter and Space all run it.
  function iconButton(cls, label, icon, onPress) {
    const btn = document.createElement('div');
    btn.className = cls;
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', label);
    btn.tabIndex = 0;
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style="fill:currentColor">' +
      '<path d="' + ICONS[icon] + '"/></svg>';
    const run = (e) => { e.preventDefault(); e.stopPropagation(); onPress(); };
    btn.addEventListener('click', run);
    btn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') run(e); });
    return btn;
  }

  // Writes only on change: the body observer re-runs this pass after every DOM write.
  function applySidebar() {
    const cards = sidebarCards();
    Object.keys(cards).forEach(key => {
      const { card, label } = cards[key];
      const display = sidebarHidden[key] ? 'none' : '';
      if (card.style.display !== display) card.style.display = display;
      if (!card.querySelector(':scope > .cee-vp-fold')) {
        if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
        card.appendChild(iconButton('cee-vp-fold', 'Hide ' + label, 'chevron', () => setSidebarHidden(key, true)));
      }
    });

    const hidden = Object.keys(cards).filter(k => sidebarHidden[k]);
    let dock = document.getElementById(DOCK_ID);
    if (!hidden.length) { if (dock) dock.remove(); return; }
    const box = document.getElementById(BOX_ID);
    const sig = hidden.map(k => cards[k].label).join('|') + '|' + (box ? box.dataset.theme + box.dataset.ink : '');
    if (!dock || dock.dataset.sig !== sig) {
      if (dock) dock.remove();
      dock = document.createElement('div');
      dock.id = DOCK_ID;
      dock.dataset.sig = sig;
      Object.assign(dock.style, { display: 'flex', gap: '12px', marginBottom: '16px', fontFamily: FONT_STACK, userSelect: 'none' });
      const look = getComputedStyle(box || cards[hidden[0]].card); // chips copy the panel's own look
      hidden.forEach(k => {
        const chip = iconButton('cee-vp-chip', 'Show ' + cards[k].label, 'chevron', () => setSidebarHidden(k, false));
        const text = document.createElement('span');
        text.textContent = cards[k].label;
        Object.assign(text.style, { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
        chip.prepend(text);
        Object.assign(chip.style, {
          flex: '1 1 0', minWidth: '0', minHeight: '44px', boxSizing: 'border-box', padding: '0 14px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
          backgroundColor: look.backgroundColor, border: look.borderTopWidth + ' solid ' + look.borderTopColor,
          borderRadius: look.borderTopLeftRadius, color: look.color, fontSize: '15px', fontWeight: '700',
        });
        dock.appendChild(chip);
      });
    }
    // Right under the panel, or where the first hidden card sits when there is no panel.
    if (box) { if (dock.previousElementSibling !== box) box.after(dock); }
    else if (dock.nextElementSibling !== cards[hidden[0]].card) cards[hidden[0]].card.before(dock);
  }

  function findHeadingTextEl(section) {
    const heading = section.querySelector('[role="heading"], h2');
    return heading ? (heading.querySelector('span') || heading) : null;
  }

  // The rounded sidebar card (first ancestor with a real border-radius).
  function findCard(aside) {
    let el = aside;
    for (let i = 0; i < 6 && el && el !== document.body; i++) {
      if ((parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) >= 12) return el;
      el = el.parentElement;
    }
    return aside.parentElement ? (aside.parentElement.parentElement || aside.parentElement) : aside;
  }

  function buildBox(referenceCard, headingTextEl) {
    const ref = getComputedStyle(referenceCard);
    MUTED = mutedColor();

    const box = document.createElement('div');
    box.id = BOX_ID;
    box.dataset.theme = themeKey();
    box.dataset.scope = activeScope;
    if (headingTextEl) box.dataset.ink = getComputedStyle(headingTextEl).color;
    Object.assign(box.style, {
      backgroundColor: ref.backgroundColor,
      border: ref.borderTopWidth + ' solid ' + ref.borderTopColor,
      borderRadius: ref.borderTopLeftRadius,
      fontFamily: FONT_STACK,
      // currentColor for the focus rings; text and icons set their own colours
      color: headingTextEl ? getComputedStyle(headingTextEl).color : getComputedStyle(document.body).color,
      marginBottom: '16px', padding: '12px 16px', boxSizing: 'border-box',
      userSelect: 'none', WebkitUserSelect: 'none', // a panel of controls, not text to copy
    });

    box.appendChild(buildHeader(headingTextEl));

    const inner = document.createElement('div');
    inner.style.paddingTop = '12px';
    const body = collapsible(inner, collapsed);
    body.id = BODY_ID;

    // Ads are a filter with a count, but "Show only checked" never applies to them.
    const filterRows = FILTERS.concat(
      { key: 'hideAds', label: 'Hide ads' },
      { key: 'hideDiscover', label: 'Hide Discover more' },
      { key: 'invert',  label: 'Show only checked' });
    const tools = [
      { key: 'fastRetweet',   label: 'Fast retweet' },
      { key: 'hidePostVideo', label: 'Hide Post Video' },
      { key: 'nativePhotoMenu', label: 'Browser menu on photos' },
      { key: 'feedFilter', label: 'Remove from feed',
        hint: 'Drops hidden posts and ads from the feed before X loads them, so they leave no gaps. Turning a filter off brings its posts back after a refresh.' },
      { key: 'loadAhead', label: 'Load ahead',
        hint: 'While a filter is on, asks X for more posts 8 screens before the end, so scrolling never waits on a load.' },
    ];

    inner.appendChild(buildGroup('Filters · ' + SCOPES[activeScope], 'filters', headingTextEl, filterRows, true));
    inner.appendChild(buildSeparator(ref));
    inner.appendChild(buildGroup('Display', 'display', headingTextEl, MODIFIERS, false));
    inner.appendChild(buildSeparator(ref));
    inner.appendChild(buildGroup('Tools', 'tools', headingTextEl, tools, false));

    box.appendChild(body);
    return box;
  }

  // Panel motion: sections open and close as an accordion so the rows below slide instead of jumping,
  // and a new checkmark scales in. Off under reduced motion.
  const panelStyle = document.createElement('style');
  panelStyle.textContent =
    '.cee-vp-collapse{display:grid;grid-template-rows:1fr}' +
    '.cee-vp-collapse[data-closed]{grid-template-rows:0fr}' +
    '.cee-vp-collapse>*{min-height:0;overflow:clip}' +
    '.cee-vp-collapse:not([data-closed])>*{overflow-clip-margin:4px}' + // room for the focus rings
    '#' + BOX_ID + ' [data-counter]{font-variant-numeric:tabular-nums}' +
    // The controls are divs, so they get an explicit focus ring. Hover lifts muted icons and empty boxes to
    // the panel's text colour (inline styles hold the resting colour, hence !important).
    '#' + BOX_ID + ' [role="button"]:focus-visible,#' + BOX_ID + ' [role="checkbox"]:focus-visible' +
      '{outline:2px solid currentColor;outline-offset:2px;border-radius:4px}' +
    '.cee-vp-fold{position:absolute;top:10px;right:10px;width:32px;height:32px;display:flex;align-items:center;' +
      'justify-content:center;border-radius:9999px;cursor:pointer;color:inherit;opacity:.6;z-index:1}' +
    '.cee-vp-chip{cursor:pointer}.cee-vp-chip svg{opacity:.6;flex:0 0 auto;transform:rotate(-90deg)}' +
    '.cee-vp-fold:focus-visible,.cee-vp-chip:focus-visible{outline:2px solid currentColor;outline-offset:2px}' +
    '@media (hover:hover) and (pointer:fine){.cee-vp-fold:hover,.cee-vp-chip:hover svg{opacity:1}}' +
    '@media (hover:hover) and (pointer:fine){' +
      '#' + BOX_ID + ' [role="button"]:hover,#' + BOX_ID + ' [role="button"]:hover>span,' +
        '#' + BOX_ID + ' .cee-vp-head:hover [aria-label="Minimise panel"]{color:inherit!important}' +
      '#' + BOX_ID + ' label:hover [aria-checked="false"]{border-color:currentColor!important}}' +
    '@keyframes cee-vp-check{from{transform:scale(.8);opacity:0}}' +
    '@media (prefers-reduced-motion:no-preference){' +
      '.cee-vp-collapse{transition:grid-template-rows 200ms cubic-bezier(0.22,1,0.36,1)}' +
      '.cee-vp-check{animation:cee-vp-check 160ms cubic-bezier(0.22,1,0.36,1)}' +
      '#' + BOX_ID + ' [role="checkbox"]{transition:background-color .15s ease,border-color .15s ease,transform 160ms cubic-bezier(0.22,1,0.36,1)}' +
      '#' + BOX_ID + ' [role="checkbox"]:active{transform:scale(.9)}}';

  // A grid row animating 0fr to 1fr, so the content keeps its natural height. Closed content is inert.
  // The extra wrapper has no padding: a padded grid item can't shrink below its padding.
  function collapsible(content, closed) {
    const clip = document.createElement('div');
    clip.className = 'cee-vp-collapse';
    setClosed(clip, closed);
    clip.appendChild(document.createElement('div')).appendChild(content);
    return clip;
  }
  function setClosed(clip, closed) {
    clip.toggleAttribute('data-closed', closed);
    clip.inert = closed;
  }

  function buildSeparator(ref) {
    const sep = document.createElement('div');
    Object.assign(sep.style, { borderTop: '1px solid ' + ref.borderTopColor, margin: '12px 0' });
    return sep;
  }

  // A labelled, individually collapsible section of toggle rows.
  function buildGroup(title, key, headingTextEl, items, withCounter) {
    const wrap = document.createElement('div');

    const rows = document.createElement('div');
    Object.assign(rows.style, { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '8px' });
    const clip = collapsible(rows, groupCollapsed[key]);
    items.forEach(it => rows.appendChild(buildRow(it, headingTextEl, withCounter)));

    const head = document.createElement('div');
    head.setAttribute('role', 'button');
    head.setAttribute('aria-expanded', String(!groupCollapsed[key]));
    head.tabIndex = 0;
    Object.assign(head.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      cursor: 'pointer',
    });

    const label = document.createElement('span');
    label.textContent = title;
    Object.assign(label.style, {
      fontFamily: FONT_STACK, fontSize: '13px', fontWeight: '700', color: MUTED,
    });

    const chev = document.createElement('span');
    Object.assign(chev.style, { flex: '0 0 auto', display: 'flex', alignItems: 'center', color: MUTED });
    chev.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" ' +
      'style="transition:transform .15s ease;fill:currentColor">' +
      '<path d="' + ICONS.chevron + '"/></svg>';
    const svg = chev.firstChild;
    const applyChev = () => { svg.style.transform = groupCollapsed[key] ? 'rotate(-90deg)' : 'rotate(0deg)'; };
    applyChev();

    const toggle = (e) => {
      e.preventDefault();
      e.stopPropagation();
      groupCollapsed[key] = !groupCollapsed[key];
      setClosed(clip, groupCollapsed[key]);
      head.setAttribute('aria-expanded', String(!groupCollapsed[key]));
      applyChev();
      saveState();
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') toggle(e); });

    head.append(label, chev);
    wrap.append(head, clip);
    return wrap;
  }

  // Header: title + (reset, minimise) controls on the right.
  function buildHeader(headingTextEl) {
    const header = document.createElement('div');
    header.className = 'cee-vp-head';
    Object.assign(header.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer',
    });

    const title = document.createElement('div');
    title.id = TITLE_ID;
    title.textContent = TITLE_TEXT;
    title.style.minWidth = '0';
    if (headingTextEl) {
      const h = getComputedStyle(headingTextEl);
      Object.assign(title.style, {
        fontFamily: FONT_STACK, fontSize: h.fontSize, fontWeight: h.fontWeight,
        fontStyle: h.fontStyle, lineHeight: h.lineHeight, letterSpacing: h.letterSpacing, color: h.color,
      });
    }

    const controls = document.createElement('div');
    Object.assign(controls.style, { flex: '0 0 auto', display: 'flex', alignItems: 'center' });
    const minimize = buildMinimize(header);
    controls.append(buildReset(), minimize);

    // The whole header minimises the panel, like a section heading; the buttons handle their own clicks.
    header.addEventListener('click', (e) => { if (!controls.contains(e.target)) minimize.click(); });
    header.append(title, controls);
    return header;
  }

  function buildMinimize(header) {
    const btn = document.createElement('div');
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', 'Minimise panel');
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.tabIndex = 0;
    Object.assign(btn.style, {
      flex: '0 0 auto', marginLeft: '8px', padding: '2px', cursor: 'pointer',
      color: MUTED, display: 'flex', alignItems: 'center',
    });
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" ' +
      'style="transition:transform .15s ease;fill:currentColor">' +
      '<path d="' + ICONS.chevron + '"/></svg>';
    const svg = btn.firstChild;
    const apply = () => { svg.style.transform = collapsed ? 'rotate(-90deg)' : 'rotate(0deg)'; };
    apply();

    const toggle = (e) => {
      e.preventDefault();
      e.stopPropagation();
      collapsed = !collapsed;
      apply();
      btn.setAttribute('aria-expanded', String(!collapsed));
      const body = document.getElementById(BODY_ID);
      if (body) setClosed(body, collapsed);
      saveState();
    };
    btn.addEventListener('click', toggle);
    btn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') toggle(e); });
    return btn;
  }

  // 18px row icon, or null if no glyph for the key.
  function buildIcon(key, color) {
    if (!ICONS[key]) return null;
    const span = document.createElement('span');
    Object.assign(span.style, { flex: '0 0 auto', display: 'inline-flex', alignItems: 'center' });
    span.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" ' +
      'style="fill:' + color + '"><path d="' + ICONS[key] + '"/></svg>';
    return span;
  }

  // One toggle row: icon + bold label (+ optional counter) on the left, checkbox on the right.
  function buildRow(item, headingTextEl, withCounter) {
    const themedColor = headingTextEl ? getComputedStyle(headingTextEl).color : '#e7e9ea';

    const row = document.createElement('label');
    row.dataset.row = item.key;
    if (item.hint) row.title = item.hint;
    Object.assign(row.style, {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      width: '100%', minHeight: '24px', cursor: 'pointer',
    });

    const left = document.createElement('span');
    Object.assign(left.style, { display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: '0' });

    const icon = buildIcon(item.key, themedColor);
    if (icon) left.append(icon);

    const text = document.createElement('span');
    text.textContent = item.label;
    Object.assign(text.style, {
      fontFamily: FONT_STACK, fontSize: '15px', fontWeight: '700', lineHeight: '20px',
      color: themedColor,
    });
    left.append(text);

    if (withCounter) {
      const counter = document.createElement('span');
      counter.dataset.counter = item.key;
      counter.textContent = '';
      Object.assign(counter.style, { fontSize: '13px', color: MUTED, whiteSpace: 'nowrap' });
      left.append(counter);
    }

    const box = buildCheckbox(item.key, item.label);
    row.append(left, box);
    // A <label> only forwards clicks to real form controls, and the box is a div.
    row.addEventListener('click', (e) => {
      if (box.contains(e.target)) return;
      box.click();
    });
    return row;
  }

  // "Reset all" as a refresh-icon button (sits left of the minimise chevron in the header).
  function buildReset() {
    const btn = iconButton('', 'Reset all', 'reset', resetAll);
    btn.title = 'Reset all';
    Object.assign(btn.style, {
      flex: '0 0 auto', marginLeft: '8px', padding: '2px', cursor: 'pointer',
      color: MUTED, display: 'flex', alignItems: 'center',
    });
    return btn;
  }

  function resetAll() {
    Object.keys(state).forEach(k => { state[k] = k === 'hideAds' || k === 'hideDiscover' || k === 'loadAhead'; }); // back to defaults
    Object.keys(scopes).forEach(sc => SCOPE_KEYS.forEach(k => { scopes[sc][k] = false; }));
    Object.keys(sidebarHidden).forEach(k => { sidebarHidden[k] = false; });
    FILTERS.forEach(f => hiddenIds[f.key].clear());
    invertHidden.clear();
    hiddenRows.clear();
    saveState();
    const box = document.getElementById(BOX_ID);
    if (box) box.remove();
    ensureBox();
    applySidebar();
    applyFilters();
  }

  // Checkmark colour for an accent (black on light accents, else white).
  function contrastOn(color) {
    let r, g, b;
    const rgb = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (rgb) { r = +rgb[1]; g = +rgb[2]; b = +rgb[3]; }
    else {
      const h = color.replace('#', '').trim();
      if (h.length < 6) return '#fff';
      r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    }
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#0f1419' : '#fff';
  }

  // The user's X accent: Control Panel for Twitter's CSS var, else the sidebar Post button's fill,
  // else an accent-coloured link (logged out).
  let lastAccent = '';
  let brandProbe = null;
  function accentColors() {
    let bg = '';
    try { bg = getComputedStyle(document.body).getPropertyValue('--cpft-theme').trim(); } catch (e) {}
    // New app: the accent is a CSS var (its Post button is plain white). Resolve it to a colour.
    if (!bg && getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim()) {
      // Kept outside <body>: adding it there would wake the body observer every frame.
      if (!brandProbe || !brandProbe.isConnected) {
        brandProbe = document.createElement('i');
        brandProbe.style.cssText = 'display:none;color:var(--color-brand)';
        document.documentElement.appendChild(brandProbe);
      }
      bg = getComputedStyle(brandProbe).color;
    }
    const post = !bg && document.querySelector('[data-testid="SideNav_NewTweet_Button"]');
    if (post) {
      // hover and press shade the fill, so keep the last clean read meanwhile
      bg = post.matches(':hover, :active') ? lastAccent : getComputedStyle(post).backgroundColor;
      if (bg === 'rgba(0, 0, 0, 0)') bg = '';
    }
    if (!bg) {
      const link = document.querySelector('[data-testid="tweetText"] a[href], a[href*="/hashtag/"]');
      if (link) bg = getComputedStyle(link).color || '';
    }
    if (!bg) bg = '#1d9bf0';
    lastAccent = bg;
    return { bg, fg: contrastOn(bg) };
  }

  // Theme colours are copied into the panel at build time, so a change to either means a rebuild.
  function themeKey() {
    return getComputedStyle(document.body).backgroundColor + '|' + accentColors().bg;
  }

  // X-style square checkbox; checked fill uses the live accent colour.
  function buildCheckbox(key, label) {
    const box = document.createElement('div');
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-label', label);
    box.tabIndex = 0;
    Object.assign(box.style, {
      flex: '0 0 auto', width: '20px', height: '20px', marginLeft: '12px',
      borderRadius: '4px', boxSizing: 'border-box',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      cursor: 'pointer',
    });

    const render = (animate) => {
      const accent = accentColors();
      box.setAttribute('aria-checked', String(state[key]));
      box.style.border = '2px solid ' + (state[key] ? accent.bg : MUTED);
      box.style.backgroundColor = state[key] ? accent.bg : 'transparent';
      box.innerHTML = state[key]
        ? '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"' + (animate ? ' class="cee-vp-check"' : '') + '>' +
          '<path fill="' + accent.fg + '" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>'
        : '';
    };
    render();

    const toggle = (e) => {
      e.preventDefault();
      e.stopPropagation();
      state[key] = !state[key];
      if (key === 'feedFilter' && state[key]) hookFeed();
      if (!state[key] && hiddenIds[key]) hiddenIds[key].clear(); // filters only; modifiers have none
      hiddenRows.clear(); // rows out of view keep their rule otherwise; the pass re-adds what still hides
      render(true);
      applyFilters();
      saveState();
    };
    box.addEventListener('click', toggle);
    box.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') toggle(e); });
    return box;
  }

  // Profile handle from the URL, or null when not on a profile feed.
  function getProfileOwner() {
    const seg = location.pathname.split('/').filter(Boolean);
    if (!seg.length) return null;
    const reserved = new Set(['home', 'explore', 'notifications', 'messages', 'settings', 'i', 'search',
      'compose', 'hashtag', 'bookmarks', 'lists', 'jobs', 'communities', 'tos', 'privacy', 'about']);
    if (reserved.has(seg[0].toLowerCase())) return null;
    if (seg.includes('status')) return null; // single-tweet page, not a feed
    return seg[0];
  }

  // Author handle + status id from a tweet's permalink (handles relative and absolute hrefs).
  function permalinkInfo(article) {
    const wrapHref = article.parentElement && article.parentElement.getAttribute('data-href'); // new app
    const link = article.querySelector('a[href*="/status/"]');
    const href = wrapHref || (link && link.getAttribute('href'));
    if (!href) return { author: null, id: null };
    const m = href.match(/(?:https?:\/\/[^/]+)?\/([^/]+)\/status\/(\d+)/);
    return m ? { author: m[1].toLowerCase(), id: m[2] } : { author: null, id: null };
  }

  // Notification rows ("liked your post") look like text-only posts: filters leave those tabs alone. Mentions are real posts.
  let notifRows = false; // set by syncScope, once per pass
  const onNotifications = () => notifRows;

  // X's id for the timeline on screen ("urt:notifications:..."). The new app can open Notifications from Home without
  // changing the URL, so this is checked before the URL. Empty on the old app.
  function timelineId() {
    const row = Array.from(document.querySelectorAll('main li[data-index]')).find(r => r.getClientRects().length);
    const p = row && reactProps(row.parentElement, p => typeof p.timelineId === 'string');
    return p ? String(p.timelineId) : '';
  }
  // The filter set this page uses. The notifications set only acts on the Mentions tab.
  function scopeOf(id) {
    if (/^urt:notifications/.test(id) || (!id && /^\/notifications(\/|$)/.test(location.pathname))) return 'notifications';
    if (/^urt:home/.test(id) || /^\/home\/?$/.test(location.pathname)) return 'home';
    return getProfileOwner() ? 'profile' : 'other';
  }
  // The selected tab's label is the surest sign: the URL can lag behind the page.
  function onMentions(id) {
    const tab = document.querySelector('main [role="tab"]:is([aria-selected="true"], [data-selected])');
    if (tab) return /^mentions$/i.test(tab.textContent.trim());
    return id ? /mention/i.test(id) : /^\/notifications\/mentions\/?$/.test(location.pathname);
  }
  function syncScope() {
    const id = timelineId();
    const sc = scopeOf(id);
    notifRows = sc === 'notifications' && !onMentions(id);
    if (sc === activeScope) return;
    activeScope = sc;
    SCOPE_KEYS.forEach(k => { state[k] = scopes[sc][k]; });
  }

  // Classify a cell (may be a multi-tweet conversation) returns { id, cats }, or null.
  function classify(cell) {
    if (onNotifications()) return null;
    const articles = Array.from(cell.querySelectorAll(TWEET_SEL));
    if (!articles.length) return null;

    const owner = (activeProfile || '').toLowerCase();
    const infos = articles.map(a => {
      const { author, id } = permalinkInfo(a);
      const s = socialContext(a).toLowerCase();

      // The quoted-tweet wrapper, so its nested text/avatars don't leak into this tweet's signals.
      const quoteEl = a.querySelector(QUOTE_SEL) || a.querySelector('div[role="link"]');
      const hasQuote = !!(quoteEl && quoteEl.querySelector(NAME_SEL));

      // Thread connector beside the avatar (new app): a line above = the reply, one below = its parent.
      const av = a.querySelector('[data-post-avatar]');
      const upNew = !!(av && av.previousElementSibling);
      const downNew = !!(av && av.nextElementSibling);

      // "Replying to" that belongs to this tweet, not to a reply shown inside the quoted tweet.
      let replyingTo = false;
      for (const d of a.querySelectorAll('div[dir="ltr"], div.text-secondary')) {
        if (hasQuote && quoteEl.contains(d)) continue;
        if (/^\s*replying to/i.test(d.textContent)) { replyingTo = true; break; }
      }

      return {
        author, id, replyingTo,
        pinned: /pinned/.test(s),
        retweet: /repost|retweet/.test(s),
        quote: hasQuote,
        // Thread-connector line: anyLine = in a thread; upLine = the reply itself.
        anyLine: upNew || downNew || !!a.querySelector('.r-1bnu78o.r-f8sm7e.r-m5arl1'),
        upLine:  upNew || !!a.querySelector('.r-1bnu78o.r-f8sm7e.r-m5arl1.r-1p0dtai'),
      };
    });

    const last        = infos[infos.length - 1];
    const multi       = articles.length >= 2;
    const otherAuthor = !!owner && infos.some(x => x.author && x.author !== owner);

    // "Reposted" context always means a retweet, even of a reply or quote: the owner's action is
    // the repost, so it outranks reply/quote/thread.
    const isRetweet = infos.some(x => x.retweet);

    // Reply: thread line, "Replying to", or in-cell convo with another author. Reposts are excluded.
    const isReply = !isRetweet && (infos.some(x => x.upLine || x.replyingTo) || (multi && otherAuthor));
    // A reply's parent context: hidden with replies but not counted.
    const isThreadPart = !isRetweet && (infos.some(x => x.anyLine) || isReply);
    const replyContext = isThreadPart && !isReply;

    const isPinned = infos.some(x => x.pinned);
    const isQuote  = !isRetweet && !isThreadPart && last.quote;
    const isPost   = !isPinned && !isRetweet && !isQuote && !isThreadPart;

    const hasMedia = !!cell.querySelector(MEDIA_SEL);

    let id = null;
    for (let i = infos.length - 1; i >= 0; i--) { if (infos[i].id) { id = infos[i].id; break; } }

    return {
      id, replyContext,
      cats: {
        pinned: isPinned, replies: isReply, quotes: isQuote, retweets: isRetweet, posts: isPost,
        mediaposts: hasMedia, textonly: !hasMedia,
      },
    };
  }

  // "Pinned" / "<name> reposted" line above a tweet. The new app has no test id for it: it is the
  // article's leading row(s) before the avatar row.
  function socialContext(article) {
    const old = article.querySelector('[data-testid="socialContext"]');
    if (old) return old.textContent;
    const av = article.querySelector('[data-post-avatar]');
    if (!av) return '';
    let s = '';
    for (const child of article.children) {
      if (child.contains(av)) break;
      s += child.textContent + ' ';
    }
    return s;
  }

  // The new app's timeline is a virtual list of absolutely placed rows that ignores 0-height rows, so
  // display:none leaves a gap where the post was. A 1px row is the smallest size it re-flows around.
  // It also measures each row the moment React mounts it and shifts the scroll when a row above the
  // viewport changes size, so a row hidden only after mounting makes the page jump. Rows are therefore
  // hidden by a stylesheet rule keyed on the post link, which already applies when a row remounts.
  const hiddenRows = new Set(); // data-href of each hidden row's first post
  const rowStyle = document.createElement('style');
  let rowCss = '';
  function rowKey(cell) {
    const post = cell.querySelector(':scope > [data-href], :scope > * > [data-href]');
    return post ? post.getAttribute('data-href') : null;
  }
  function writeRowCss() {
    const sels = Array.from(hiddenRows, k => {
      const pin = k.match(/^#(\d+) (.*)$/); // pinned row: "#<data-index> <href>"
      const q = '[data-href="' + CSS.escape(pin ? pin[2] : k) + '"]';
      return 'main li[data-index' + (pin ? '="' + pin[1] + '"' : '') + ']:has(> ' + q + ', > * > ' + q + ')';
    });
    const css = sels.length
      ? sels.join(',\n') + '{height:1px!important;overflow:hidden!important;visibility:hidden!important;overflow-anchor:none}'
      : '';
    if (css !== rowCss) rowStyle.textContent = rowCss = css;
  }

  // Promoted posts. "Ad from <site>" links carry X's twclid click id, so a :has() rule hides those rows
  // from the moment they mount, with no scroll jump. Ads without one (carousels have no [data-href]
  // wrapper either) show an "Ad" label by the More button instead; those rows get a marker attribute.
  // Runs regardless of the panel.
  const adStyle = document.createElement('style');
  const AD_MARK = 'data-cee-vp-ad';
  const AD_NEW = 'main li[data-index]:is(:has(article a[href*="twclid="]), [' + AD_MARK + '])';
  // Old app: promoted posts sit in a placementTracking wrapper. Boosted posts carry a rocket icon.
  const AD_OLD = '[data-testid="cellInnerDiv"]:is(:has([data-testid="placementTracking"] [data-testid="tweet"], ' +
    '[data-testid="tweet"] a[href*="twclid="]), [' + AD_MARK + '])';
  const AD_CSS = AD_NEW + '{height:1px!important;overflow:hidden!important;visibility:hidden!important;overflow-anchor:none}' +
    AD_OLD + '{display:none!important}';
  const adIds = new Set(); // status id of each ad row seen, for the counter
  // The X-Posed extension hides filtered rows with display:none, which X's list keeps at their old height (a blank gap).
  // Collapsed to 1px instead, syncRowSizes can hand X the new height.
  const XPOSED_CSS = 'main li[data-index][data-x-cell-hidden="true"]{display:block!important;height:1px!important;' +
    'overflow:hidden!important;visibility:hidden!important;overflow-anchor:none}';
  function hasAdLabel(cell) {
    if (cell.querySelector('article :is(span, button) > [data-icon="icon-rocket"]')) return true;
    return Array.from(cell.querySelectorAll('article a, article span')).some(el =>
      el.childElementCount === 0 && el.textContent.trim() === 'Ad' &&
      !el.closest(QUOTE_SEL + ', ' + TEXT_SEL + ', ' + NAME_SEL + ', [dir="auto"]'));
  }
  // "Discover more" under a thread: a heading, then unrelated posts as later sibling cells. Old app: the heading
  // is its own cell. New app: it shares a row with the first post. That cell gets a marker and a sibling rule
  // hides it and what follows, up to the next section ("Show probable spam" button, "Probable spam" heading).
  const DISC_MARK = 'data-cee-vp-discover';
  const DISC_END  = 'data-cee-vp-discover-end';
  const DISC_RANGE = ':is([' + DISC_MARK + '], [' + DISC_MARK + '] ~ *):not([' + DISC_END + '], [' + DISC_END + '] ~ *)';
  const DISC_CSS = '[data-testid="cellInnerDiv"]' + DISC_RANGE + '{display:none!important}' +
    'main li[data-index]' + DISC_RANGE +
    '{height:1px!important;overflow:hidden!important;visibility:hidden!important;overflow-anchor:none}';
  const discIds = new Set(); // posts under the heading on this page, for the counter
  let discPath = null;
  function markDiscover() {
    if (location.pathname !== discPath) { discPath = location.pathname; discIds.clear(); }
    if (!/\/status\/\d+/.test(discPath)) return;
    let inside = false, endFound = false;
    document.querySelectorAll(CELL_SEL).forEach(cell => {
      const h = cell.querySelector('h2');
      const mark = !inside && !!h && h.textContent.trim() === 'Discover more';
      // The first later cell that opens another section: a heading of its own, or a button row with no post.
      const end = inside && !endFound && cell.textContent.trim() !== '' && (!!h || !cell.querySelector(TWEET_SEL));
      if (mark) inside = true;
      if (end) endFound = true;
      if (mark !== cell.hasAttribute(DISC_MARK)) cell.toggleAttribute(DISC_MARK, mark);
      if (end !== cell.hasAttribute(DISC_END)) cell.toggleAttribute(DISC_END, end);
    });
    document.querySelectorAll(CELL_SEL.split(', ').map(c => c + DISC_RANGE).join(', ')).forEach(cell => {
      const link = cell.querySelector('[data-href], a[href*="/status/"]');
      const id = link && (link.getAttribute('data-href') || link.getAttribute('href')).match(/\/status\/(\d+)/);
      if (id) addCapped(discIds, id[1]);
    });
  }
  function writeAdCss() {
    markDiscover();
    const css = XPOSED_CSS + (state.hideAds ? AD_CSS : '') + (state.hideDiscover ? DISC_CSS : '');
    if (adStyle.textContent !== css) adStyle.textContent = css;
    document.querySelectorAll(CELL_SEL).forEach(cell => {
      const mark = hasAdLabel(cell);
      if (mark !== cell.hasAttribute(AD_MARK)) cell.toggleAttribute(AD_MARK, mark);
    });
    document.querySelectorAll(AD_NEW + ', ' + AD_OLD).forEach(cell => {
      const link = cell.querySelector('[data-href], a[href*="/status/"]');
      const id = link && (link.getAttribute('data-href') || link.getAttribute('href')).match(/\/status\/(\d+)/);
      if (id) addCapped(adIds, id[1]);
    });
  }

  // A pinned post often shows again further down the feed with the same link. Its rule is pinned to its
  // row index too, so hiding one copy never hides or unhides the other.
  function setCellHidden(cell, hide, pinned) {
    let key = cell.tagName === 'LI' && rowKey(cell);
    if (key) {
      if (pinned) key = '#' + cell.getAttribute('data-index') + ' ' + key;
      if (hide) addCapped(hiddenRows, key, ROW_CAP); else hiddenRows.delete(key);
      return;
    }
    if (cell.tagName === 'LI') {
      cell.style.height = hide ? '1px' : '';
      cell.style.overflow = hide ? 'hidden' : '';
      cell.style.visibility = hide ? 'hidden' : '';
      cell.style.overflowAnchor = hide ? 'none' : '';
    } else {
      cell.style.display = hide ? 'none' : '';
    }
  }

  // A reply-expander cell (conversation link, no tweet).
  function isReplyExpander(cell) {
    if (cell.querySelector(TWEET_SEL)) return false;
    if (cell.querySelector('a[href*="/i/status/"]')) return true;
    // Bare "Show replies" too: a reply with its own replies gets one under it, with no /i/status/ link.
    return /show\s+(?:(?:more|additional|this)\b[^]*?)?(?:repl|thread)/i.test(cell.textContent || '');
  }

  // X fixes the media height on several wrappers (multi-photo posts are a swipe carousel), so shrink or hide
  // the topmost wrapper that is still just the media. Found once while unstyled, then cached with its
  // height: once a block is scaled its own size no longer gives that back.
  const blockOf = new WeakMap();
  const isBlock = new WeakSet();
  const blockHeight = new WeakMap(); // each block's height, measured unstyled
  function mediaBlock(el, tweet) {
    const cached = blockOf.get(el);
    if (cached && cached.contains(el)) return cached;
    const h = el.getBoundingClientRect().height;
    if (!h) return null; // hidden or not laid out: styling now would cache a clipped size; a later pass gets it
    let top = el;
    while (!isBlock.has(top)) {
      const p = top.parentElement;
      // No height test: a letterboxed video is shorter than its frame.
      if (!p || p === tweet || p.querySelector(TEXT_SEL + ', ' + NAME_SEL + ', [role="group"]')) break;
      top = p;
    }
    blockOf.set(el, top);
    if (!isBlock.has(top)) {
      const bh = top.getBoundingClientRect().height;
      if (bh) blockHeight.set(top, bh);
    }
    isBlock.add(top);
    return top;
  }

  function applyTweetMods() {
    const modsActive = state.compact || state.hideText || state.hideMedia || state.hideEngagement;
    if (!modsActive && !modsWereActive) return; // nothing to apply, nothing left to restore

    document.querySelectorAll(TWEET_SEL).forEach(tweet => {
      tweet.querySelectorAll(TEXT_SEL).forEach(el => {
        el.style.display = state.hideText ? 'none' : '';
      });
      // "Show more" and the translation line ("Translated from X · Show original", "Translate post")
      // sit beside tweetText, so hide/restore them too.
      if (state.hideText || textWasActive) {
        const LINE = /^(show more|translated from .+|show original|translate post|show translation)$/i;
        tweet.querySelectorAll('span').forEach(sp => {
          if (!LINE.test(sp.textContent.trim())) return;
          if (sp.closest(QUOTE_SEL + ', ' + TEXT_SEL)) return; // a quoted post's own line is its frame's business
          let node = sp;
          while (node.parentElement && node.parentElement !== tweet &&
                 LINE.test(node.parentElement.textContent.trim()) &&
                 !node.parentElement.querySelector(TEXT_SEL)) node = node.parentElement;
          node.style.display = state.hideText ? 'none' : '';
        });
      }

      // Media (photos, videos, link-card embeds). Outermost block only: a video's videoComponent sits inside its tweetPhoto.
      tweet.querySelectorAll(MEDIA_SEL).forEach(el => {
        if (el.parentElement.closest(MEDIA_SEL)) return;
        const target = mediaBlock(el, tweet);
        if (!target) return;
        // Scale the whole block, so nothing is cropped. A width cap is not enough: X gives tall media a
        // fixed height. The negative margin hands the freed space back to the layout.
        const bh = blockHeight.get(target);
        const z = state.compact && !state.hideMedia && bh > COMPACT_MEDIA_MAX ? COMPACT_MEDIA_MAX / bh : 1;
        target.style.transform = z < 1 ? 'scale(' + z + ')' : '';
        target.style.transformOrigin = z < 1 ? 'top left' : '';
        target.style.marginBottom = z < 1 ? -Math.round(bh * (1 - z)) + 'px' : '';
        target.style.display = state.hideMedia ? 'none' : '';
        if (state.hideMedia) target.querySelectorAll('video').forEach(v => { if (!v.paused) v.pause(); });
      });
      // Engagement bar (the reply / repost / like / views action row).
      tweet.querySelectorAll(REPLY_BTN).forEach(btn => {
        const bar = btn.closest('[role="group"]');
        if (bar) bar.style.display = state.hideEngagement ? 'none' : '';
      });
    });
    textWasActive = state.hideText;
    modsWereActive = modsActive;
  }

  // Reset cumulative counts when switching to a different profile, or between home feeds (For you,
  // Following, pinned lists). The home tab is remembered across a detour to a post and back.
  let countScope = null; // filter set the counters belong to
  function checkFeed() {
    syncScope();
    const owner = getProfileOwner();
    const tabEl = activeScope === 'home' &&
      document.querySelector('main [role="tab"]:is([aria-selected="true"], [data-selected])');
    const tab = tabEl ? tabEl.textContent.trim() : null;
    const tabChanged = tab !== null && tab !== activeHomeTab;
    if (tabChanged) activeHomeTab = tab;
    if (owner !== activeProfile || tabChanged || activeScope !== countScope) {
      activeProfile = owner;
      countScope = activeScope;
      FILTERS.forEach(f => { seen[f.key].clear(); hiddenIds[f.key].clear(); });
      allSeen.clear(); invertHidden.clear();
      hiddenRows.clear();
      adIds.clear();
    }
  }

  // On a profile's Replies tab nearly every post is a reply: hiding them empties the page and X then
  // loads more forever. "Show only checked" (only replies there) is still fine. Off a profile the pinned
  // row is hidden, so its toggle must not count (it would empty "show only checked").
  function isOn(k) {
    if (!state[k]) return false;
    if (k === 'replies') return state.invert || !/\/with_replies\/?$/.test(location.pathname);
    if (k === 'pinned') return !!getProfileOwner();
    return true;
  }

  // "Remove from feed": hidden posts and ads are dropped from X's timeline data before X builds its list,
  // so they leave no 1px rows behind and their media never loads. A dropped post only comes back when X
  // fetches the feed again. Response shapes it doesn't know pass through untouched, and the stylesheet
  // hiding still covers whatever reaches the page.
  const FEED_URL = /\/graphql\/[\w-]+\/(Home\w*Timeline|UserTweets\w*|UserMedia|Likes|SearchTimeline|List\w*Timeline|Bookmarks)(Query)?\b/;
  const unwrap = r => (r && r.tweet) || r; // TweetWithVisibilityResults wraps the tweet
  // The post inside a timeline entry or module item: itemContent (x.com/i/api), or content (api.x.com relay feed).
  const itemOf = c => c && (c.itemContent || (c.content && c.content.tweet_results ? c.content : null));
  // Ad flag on the post or on its entry wrapper; the relay feed spells it in snake_case.
  const isPromoted = (...os) => os.some(o => o && (o.promotedMetadata || o.promoted_metadata));
  function feedTweet(itemContent) {
    const r = unwrap(itemContent && itemContent.tweet_results && itemContent.tweet_results.result);
    return r && r.legacy ? r : null;
  }
  function dataHasMedia(t) {
    if (!t) return false;
    const m = t.legacy && t.legacy.extended_entities && t.legacy.extended_entities.media;
    const m2 = t.media_entities2; // relay feed
    return !!((m && m.length) || (m2 && (m2.length || Object.keys(m2).length)) || t.card);
  }
  // The categories classify() reads from the page, plus the id the page shows (a repost's original post).
  function dataInfo(t) {
    const L = t.legacy;
    const rsr = L.retweeted_status_result || L.retweeted_status_results; // relay feed: plural
    const rt = unwrap(rsr && rsr.result);
    const retweets = !!(rt && rt.legacy);
    const inner = retweets ? rt : t;
    const qsr = inner.quoted_status_result || inner.quoted_tweet_results; // relay feed: quoted_tweet_results
    const q = unwrap(qsr && qsr.result);
    const quotes = !retweets && !!(L.is_quote_status || t.quoted_tweet_results);
    const replies = !retweets && !!(L.in_reply_to_status_id_str || t.reply_to_results); // relay feed: reply_to_results
    const media = dataHasMedia(inner) || dataHasMedia(q);
    return { id: inner.rest_id || t.rest_id, cats: { retweets, quotes, replies,
      posts: !retweets && !quotes && !replies, mediaposts: media, textonly: !media } };
  }
  // Counts the post like the page pass would, and says whether it goes.
  function dropPost(t, promoted, inReplyThread, anyOn) {
    const info = dataInfo(t);
    if (promoted) {
      if (!state.hideAds) return false;
      addCapped(adIds, info.id);
      return true;
    }
    if (!anyOn) return false;
    let matched = inReplyThread;
    FILTERS.forEach(f => {
      if (!info.cats[f.key]) return;
      addCapped(seen[f.key], info.id);
      if (isOn(f.key)) { matched = true; addCapped(hiddenIds[f.key], info.id); }
    });
    const hide = state.invert ? !matched : matched;
    addCapped(allSeen, info.id);
    if (hide && state.invert) addCapped(invertHidden, info.id);
    return hide;
  }
  // Keeps entry order and cursors. Never empties a whole batch: X may read that as the end of the feed,
  // so the last dropped post stays and the page pass hides it.
  function trimEntries(entries, anyOn) {
    const keep = new Set(entries);
    let changed = false, lastDropped = null;
    for (const e of entries) {
      const c = e.content || {};
      const promoted = /^promoted-/.test(e.entryId || e.entry_id || ''); // relay feed: entry_id
      const ic = itemOf(c);
      if (ic) {
        const t = feedTweet(ic);
        if (t && dropPost(t, promoted || isPromoted(ic, c), false, anyOn)) {
          keep.delete(e); lastDropped = e; changed = true;
        }
      } else if (Array.isArray(c.items)) { // a conversation: a reply and the posts it answers
        const ts = c.items.map(it => feedTweet(itemOf(it.item)));
        if (!ts.some(Boolean)) continue;
        const thread = isOn('replies') && ts.some(t => t && dataInfo(t).cats.replies);
        const items = c.items.filter((it, i) => !(ts[i] && dropPost(ts[i], isPromoted(itemOf(it.item), it.item), thread, anyOn)));
        if (!items.length) { keep.delete(e); lastDropped = e; changed = true; }
        else if (items.length !== c.items.length) { c.items = items; changed = true; }
      }
    }
    if (!changed) return null;
    const isPost = e => { const c = e.content || {}; return !!(itemOf(c) || c.items); };
    if (lastDropped && !entries.some(e => keep.has(e) && isPost(e))) keep.add(lastDropped);
    return entries.filter(e => keep.has(e));
  }
  function filterFeed(text) {
    if (!state.feedFilter) return text;
    checkFeed();
    const anyOn = FILTERS.some(f => isOn(f.key));
    if (!anyOn && !state.hideAds) return text;
    let data;
    try { data = JSON.parse(text); } catch (e) { return text; }
    let changed = false;
    const visit = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 8) return;
      if (Array.isArray(o.instructions)) {
        o.instructions = o.instructions.filter(ins => {
          // A profile's pinned post comes as its own instruction; it also shows unpinned further down.
          if (ins.type === 'TimelinePinEntry' && !state.invert && isOn('pinned')) {
            const t = ins.entry && feedTweet(itemOf(ins.entry.content));
            if (t) {
              const id = dataInfo(t).id;
              addCapped(seen.pinned, id); addCapped(hiddenIds.pinned, id);
              changed = true;
              return false;
            }
          }
          const out = Array.isArray(ins.entries) && trimEntries(ins.entries, anyOn);
          if (out) { ins.entries = out; changed = true; }
          return true;
        });
        return;
      }
      for (const k in o) visit(o[k], depth + 1);
    };
    visit(data, 0);
    if (!changed) return text;
    if (document.body) schedule(); // counters
    return JSON.stringify(data);
  }

  // Firefox runs this script in a sandbox, so it patches the page's own objects through wrappedJSObject and
  // hands them functions made with exportFunction. Old app: XHR. New app: fetch.
  let feedHooked = false;
  function hookFeed() {
    if (feedHooked) return;
    feedHooked = true;
    const W = window.wrappedJSObject || window;
    const exp = fn => (typeof exportFunction === 'function' ? exportFunction(fn, W) : fn);
    const want = url => state.feedFilter && FEED_URL.test(String(url || ''));
    const safe = t => { try { return filterFeed(t); } catch (e) { return t; } };
    try {
      const xp = W.XMLHttpRequest.prototype;
      const cache = new WeakMap(); // X reads the body more than once; filter it once
      ['responseText', 'response'].forEach(prop => {
        const d = Object.getOwnPropertyDescriptor(xp, prop);
        if (!d || !d.get) return;
        Object.defineProperty(xp, prop, { configurable: true, enumerable: d.enumerable, get: exp(function () {
          const raw = d.get.call(this);
          try { // a failure here must never cost X its own data
            if (!raw || this.readyState !== 4 || !want(this.responseURL)) return raw;
            let c = cache.get(this);
            if (!c || c.raw !== raw) {
              let out = raw;
              if (typeof raw === 'string') out = filterFeed(raw);
              else if (typeof raw === 'object') { // new app: responseType 'json'
                const t = W.JSON.stringify(raw), f = filterFeed(t);
                if (f !== t) out = W.JSON.parse(f);
              }
              c = { raw, out };
              cache.set(this, c);
            }
            return c.out;
          } catch (e) { return raw; }
        }) });
      });
      const rp = W.Response.prototype;
      const text = rp.text, json = rp.json;
      rp.text = exp(function () {
        const p = text.call(this);
        return want(this.url) ? p.then(exp(safe)) : p;
      });
      rp.json = exp(function () {
        return want(this.url) ? text.call(this).then(exp(t => W.JSON.parse(safe(t)))) : json.call(this);
      });
    } catch (e) { /* the stylesheet hiding still works without the hook */ }
  }

  function applyFilters() {
    checkFeed();
    const owner = getProfileOwner();
    // "Show only checked" counts what it hides across all filters, so a different filter set starts over.
    const invertSig = state.invert && FILTERS.filter(f => state[f.key]).map(f => f.key).join();
    if (invertSig !== lastInvertSig) { lastInvertSig = invertSig; invertHidden.clear(); }

    writeAdCss();

    // Strip "Post Video" from the video right-click menu.
    document.querySelectorAll('[data-testid="postVideoContextMenuItem"]').forEach(el => {
      el.style.display = state.hidePostVideo ? 'none' : '';
    });
    document.querySelectorAll('[role="menuitem"]').forEach(el => { // new app: no test id, match the label
      if (/^post video$/i.test(el.textContent.trim())) el.style.display = state.hidePostVideo ? 'none' : '';
    });

    const box = document.getElementById(BOX_ID);
    const anyFilterOn = FILTERS.some(f => isOn(f.key)); // not tied to the panel: X drops the sidebar below 1024px
    filtering = anyFilterOn;
    loadAhead();

    // Only scan/classify cells while filtering is engaged, plus one pass to restore when it stops.
    if (anyFilterOn || filtersWereActive) {
      document.querySelectorAll(CELL_SEL).forEach(cell => {
        const info = classify(cell);
        if (!info) {
          // Non-tweet cell: "Show more replies" expanders track the replies filter.
          let hideCell = false;
          if (isReplyExpander(cell)) {
            hideCell = state.invert ? (anyFilterOn && !isOn('replies')) : isOn('replies');
          }
          setCellHidden(cell, hideCell);
          return;
        }

        let matched = false;
        FILTERS.forEach(f => {
          if (!info.cats[f.key]) {
            // A link card can load after the first pass and move a post from text-only to media. Only these two:
            // the pinned post also shows unpinned further down, and that copy must not uncount it.
            if (info.id && (f.key === 'mediaposts' || f.key === 'textonly')) {
              seen[f.key].delete(info.id); hiddenIds[f.key].delete(info.id);
            }
            return;
          }
          if (info.id) addCapped(seen[f.key], info.id);
          if (isOn(f.key)) { matched = true; if (info.id) addCapped(hiddenIds[f.key], info.id); }
        });
        // A reply's parent context counts with the replies filter.
        if (info.replyContext && isOn('replies')) matched = true;

        const hide = state.invert ? (anyFilterOn && !matched) : matched;
        if (info.id) {
          addCapped(allSeen, info.id);
          if (hide && state.invert) addCapped(invertHidden, info.id);
        }
        setCellHidden(cell, hide, info.cats.pinned);
      });
      writeRowCss();
      filtersWereActive = anyFilterOn;
    }
    // After every stylesheet write (ads and "Discover more" rows collapse too). X's internals must never stop the pass.
    try { syncRowSizes(); } catch (e) {}

    if (box) {
      // Only on change: every write is a mutation, and the body observer would re-run this pass
      // on the next frame, forever. A count shows only while its toggle is on and has seen something.
      const setCount = (key, hidden, total) => {
        const el = box.querySelector('[data-counter="' + key + '"]');
        const text = state[key] && total ? '(' + hidden + '/' + total + ')' : '';
        if (el && el.textContent !== text) el.textContent = text;
      };
      // In "Show only checked" mode the filters' own counts would read as hidden while those posts stay,
      // so only the invert row counts: posts hidden / posts seen.
      FILTERS.forEach(f => setCount(f.key, state.invert ? 0 : hiddenIds[f.key].size, state.invert ? 0 : seen[f.key].size));
      setCount('invert', invertHidden.size, anyFilterOn ? allSeen.size : 0);
      setCount('hideAds', adIds.size, adIds.size);
      setCount('hideDiscover', discIds.size, discIds.size);
      // Pinned posts only exist on a profile feed.
      const pinRow = box.querySelector('[data-row="pinned"]');
      const pinDisplay = owner ? 'flex' : 'none'; // the row is a flex line; '' would drop that
      if (pinRow && pinRow.style.display !== pinDisplay) pinRow.style.display = pinDisplay;
    }

    applyTweetMods();
  }

  function ensureBox() {
    const old = document.getElementById(BOX_ID);
    const section = findSection();
    if (old) {
      // X can colour the headings after the page background on a fresh load, so a panel built in between
      // keeps light-theme text on a dark card. Rebuild when either changes.
      const head = section && findHeadingTextEl(section);
      if (old.dataset.theme === themeKey() && old.dataset.scope === activeScope && (!head || old.dataset.ink === getComputedStyle(head).color)) return;
      old.remove();
    }
    if (!section) return;
    const card = findCard(section);
    if (!card || !card.parentNode) return;
    card.parentNode.insertBefore(buildBox(card, findHeadingTextEl(section)), card);
  }

  // Fast retweet: after the repost button is clicked, auto-confirm the repost when X's menu opens,
  // skipping the Repost/Quote chooser. Observes only for a short window after each click.
  function setupFastRetweet() {
    let timer = null;
    const obs = new MutationObserver(() => {
      const confirm = document.querySelector('[data-testid="retweetConfirm"], [data-testid="unretweetConfirm"]') ||
        // new app: plain menu items, matched by label
        Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'))
          .find(el => /^(repost|undo repost)$/i.test(el.textContent.trim()));
      if (confirm) { stop(); confirm.click(); }
    });
    function stop() { obs.disconnect(); if (timer) { clearTimeout(timer); timer = null; } }
    document.addEventListener('click', (e) => {
      if (!state.fastRetweet) return;
      const t = e.target;
      if (!t || !t.closest ||
          !t.closest('[data-testid="retweet"], [data-testid="unretweet"], [data-engagement-action="retweet"]')) return;
      obs.observe(document.body, { childList: true, subtree: true });
      if (timer) clearTimeout(timer);
      timer = setTimeout(stop, 1500); // give up if the menu never appears
    }, true);
  }

  // X's player keeps running inside a hidden media block, sound included, so pause it. 'play' does not
  // bubble, hence capture; this also catches X's autoplay when the hidden post scrolls into view.
  document.addEventListener('play', (e) => {
    const v = e.target;
    if (state.hideMedia && v instanceof HTMLVideoElement && v.closest(TWEET_SEL) && !v.getClientRects().length) v.pause();
  }, true);

  // X cancels the browser's menu on feed photos and draws its own (Copy photo link, Post Photo). A capture
  // listener on window runs before X's handlers on its React root, so stopping the event there lets the
  // browser's menu open on the photo's own <img>.
  window.addEventListener('contextmenu', (e) => {
    if (!state.nativePhotoMenu) return;
    const t = e.target;
    if (!t || !t.closest || !t.closest('[data-testid="tweetPhoto"] img, a[data-engagement-action="media"] img')) return;
    // Videos and GIFs sit inside tweetPhoto too, with an <img> poster; they keep X's menu.
    if (t.closest('[data-testid="videoComponent"], [data-testid="videoPlayer"]')) return;
    const trigger = t.closest('[data-slot="xds-context-menu-trigger"]');
    if (trigger && trigger.querySelector('video')) return;
    e.stopImmediatePropagation();
  }, true);

  // New app: X asks for the next page once, 1.75 screens before the end. With most rows hidden that is
  // too late and scrolling stalls at the bottom while the page loads, so ask from 8 screens out
  // ("Remove from feed" makes each page shorter, so a nearer trigger still stalls).
  // X ignores the call while that page is already loading.
  let filtering = false;
  let lastLoadAhead = 0;
  function loadAhead() {
    if (!filtering || !state.loadAhead || onNotifications() || Date.now() - lastLoadAhead < 500) return;
    if (document.documentElement.scrollHeight - scrollY - innerHeight > innerHeight * 8) return;
    const row = document.querySelector('main li[data-index]');
    const p = row && reactProps(row, p => typeof p.onNearEnd === 'function'); // no row: old app
    if (!p) return;
    lastLoadAhead = Date.now();
    p.onNearEnd();
  }
  window.addEventListener('scroll', loadAhead, { passive: true });

  // The first React props above el that pass test.
  function reactProps(el, test) {
    const raw = el.wrappedJSObject || el; // Firefox sandbox hides the page's React keys
    const key = Object.keys(raw).find(k => k.startsWith('__reactFiber$'));
    for (let f = key && raw[key], i = 0; f && i < 60; f = f.return, i++) {
      const p = f.memoizedProps;
      if (p && typeof p === 'object' && test(p)) return p;
    }
    return null;
  }

  // X's virtual list places each row by the height it has cached for it. A row our CSS collapses before X
  // starts watching it keeps its old or estimated height there, which leaves a full-height blank gap. So every
  // collapsed row, and each row collapsed last pass that may have grown back, gets its real height written
  // into the list (the same call X's own resize watcher makes).
  const isVirtualizer = v => !!v && typeof v.resizeItem === 'function' && !!v.options &&
    typeof v.options.getItemKey === 'function' && !!v.itemSizeCache && typeof v.itemSizeCache.get === 'function';
  function virtualizerOf(list) {
    let v = null;
    reactProps(list, p => !!(v = isVirtualizer(p.virtualizer) ? p.virtualizer : Object.values(p).find(isVirtualizer)));
    return v || null;
  }
  let shrunkRows = new Set();
  let warnedNoVirtualizer = false;
  function syncRowSizes() {
    const rows = Array.from(document.querySelectorAll('main li[data-index]'));
    const shrunk = new Set(rows.filter(r => r.offsetHeight <= 1));
    const todo = rows.filter(r => shrunk.has(r) || shrunkRows.has(r));
    shrunkRows = shrunk;
    const lists = new Map();
    const updates = [];
    // Read every height first: a resize can make X render and shift the scroll.
    for (const row of todo) {
      const list = row.parentElement;
      if (!lists.has(list)) lists.set(list, virtualizerOf(list));
      const v = lists.get(list);
      const index = +row.getAttribute('data-index'), h = row.offsetHeight;
      if (!v || !(h > 0) || !(index < v.options.count)) continue;
      const key = v.options.getItemKey(index);
      if (v.itemSizeCache.get(key) !== h) updates.push({ row, v, index, key, h });
    }
    for (const { row, v, index, key, h } of updates) {
      if (row.isConnected && +row.getAttribute('data-index') === index && v.options.getItemKey(index) === key) v.resizeItem(index, h);
    }
    if (!warnedNoVirtualizer && Array.from(lists.values()).includes(null)) {
      warnedNoVirtualizer = true;
      console.warn('Twitter - Viewer +: X changed its timeline list, so hidden posts may leave blank gaps.');
    }
  }

  // X's sidebar sticks at top = window height - sidebar height, so a sidebar taller than the window scrolls
  // until its bottom shows, and the panel slides off the top. Stop it once the panel reaches the top instead;
  // whatever is still below then scrolls inside the sidebar.
  const pinStyle = document.createElement('style');
  let pinned = null; // the sticky sidebar wrapper around the panel
  function pinSidebar() {
    const box = document.getElementById(BOX_ID);
    if (!box) { if (pinStyle.textContent) pinStyle.textContent = ''; return; }
    if (!pinned || !pinned.isConnected || !pinned.contains(box)) {
      if (pinned) pinned.removeAttribute('data-cee-vp-pin');
      pinned = box.parentElement;
      while (pinned && pinned !== document.body && getComputedStyle(pinned).position !== 'sticky') pinned = pinned.parentElement;
      if (!pinned || pinned === document.body) { pinned = null; return; }
      pinned.setAttribute('data-cee-vp-pin', '');
    }
    const offset = box.getBoundingClientRect().top - pinned.getBoundingClientRect().top + pinned.scrollTop;
    const top = Math.round(Math.min(0, Math.max(innerHeight - pinned.scrollHeight, -offset)));
    const css = '[data-cee-vp-pin]{top:' + top + 'px!important;max-height:calc(100vh + ' + -top + 'px);' +
      'overflow-y:auto;scrollbar-width:none}';
    if (pinStyle.textContent !== css) pinStyle.textContent = css;
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; syncScope(); ensureBox(); applySidebar(); hideFooter(); applyFilters(); pinSidebar(); });
  }
  window.addEventListener('resize', schedule);

  // Runs at document-start so the feed hook is in place before X's first timeline request; the rest waits
  // for the page.
  function init() {
    document.head.appendChild(rowStyle);
    document.head.appendChild(adStyle);
    document.head.appendChild(panelStyle);
    document.head.appendChild(pinStyle);
    setupFastRetweet();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  }
  loadState();
  syncScope();
  if (state.feedFilter) hookFeed();
  if (document.body) init(); else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
