// ==UserScript==
// @name         Steam - Curator Tools
// @namespace    https://github.com/ceeprus
// @version      3.0.18
// @description  Tools for Steam Curator admin pages: import review links and text from Backloggd, review several products at once through a paced post queue, a character ring on the review text, icons on review types, game images in Manage Reviews, a Pending games count, hideable sidebar items and a compact Curator Connect box.
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-steam.png
// @match        https://store.steampowered.com/curator/*/admin/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      backloggd.com
// @run-at       document-idle
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/steam/steam-curator-tools.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/steam/steam-curator-tools.user.js
// ==/UserScript==

(function () {
    'use strict';

    const USERNAME_KEY = 'backloggd_username';
    const CACHE_KEY_PREFIX = 'bglg_reviews_cache_';
    const CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
    const MAX_RESULTS_SHOWN = 8;
    // Bump whenever cached review items change (a new field, or text read differently),
    // so old caches are refetched instead of served.
    const CACHE_SCHEMA_VERSION = 3;

    const SETTINGS_KEY = 'sct_settings';
    const QUEUE_KEY = 'sct_queue';
    const PENDING_KEY = 'sct_pending_count';
    const PENDING_TTL_MS = 1000 * 60 * 5;
    // Gap between queued posts, so a batch doesn't hit Steam back to back.
    const QUEUE_GAP_MIN_MS = 2000;
    const QUEUE_GAP_MAX_MS = 2000;
    const BLURB_FALLBACK_MAX = 200;
    const AVATAR_URL = 'https://raw.githubusercontent.com/ceeprus/userscript/main/assets/ceeprus.png';
    const ICON_BASE = 'https://store.fastly.steamstatic.com/public/images/v6/ico/';
    const TYPE_ICONS = { 0: 'ico_curator_up.png', 2: 'ico_curator_info.png', 1: 'ico_curator_dn.png' };

    // Not the old script's id: with both installed, its style tag would make this one skip its own CSS.
    const STYLE_ID = 'sct-style';

    // Feature switches shown in the settings panel. A switched-off feature is hidden by a class on <html>,
    // so toggling works live without a reload.
    const FEATURES = [
        ['multi', 'Review several products at once'],
        ['counter', 'Character ring on review text'],
        ['typeIcons', 'Icons on review types'],
        ['autoMatch', 'Suggest a matching Backloggd review'],
        ['rowImages', 'Game images in Manage Reviews'],
        ['pendingBadge', 'Pending games count'],
        ['compactCC', 'Compact Curator Connect text'],
        ['listsTab', 'Show the Lists tab'],
    ];

    function loadSettings() {
        const saved = GM_getValue(SETTINGS_KEY, {}) || {};
        const features = {};
        FEATURES.forEach(([key]) => { features[key] = saved.features?.[key] !== false; });
        return { features, hidden: Array.isArray(saved.hidden) ? saved.hidden : [] };
    }
    let settings = loadSettings();
    function saveSettings() {
        GM_setValue(SETTINGS_KEY, settings);
        applyFeatureClasses();
    }
    const on = (key) => settings.features[key];

    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    // Steam's own list of products this curator has reviewed (appid, name, header image).
    function curatedApps() {
        const list = pageWindow.g_rgAppsCurated;
        const map = new Map();
        if (Array.isArray(list)) list.forEach((a) => { if (a && a.appid) map.set(String(a.appid), a); });
        return map;
    }

    function applyFeatureClasses() {
        FEATURES.forEach(([key]) => {
            document.documentElement.classList.toggle('sct-off-' + key, !on(key));
        });
    }

    // https://store.steampowered.com/curator/<id-name>/admin/
    function adminBase() {
        const m = location.pathname.match(/^\/curator\/[^/]+\/admin\//);
        return m ? location.origin + m[0] : null;
    }
    const adminPage = () => (location.pathname.split('/admin/')[1] || '').split('/')[0];

    // Saved Backloggd username; prompts for one on first use when asked to.
    function getUsername(promptIfMissing) {
        let username = GM_getValue(USERNAME_KEY, '').trim();
        if (!username && promptIfMissing) {
            username = promptForUsername();
        }
        return username || null;
    }

    function promptForUsername() {
        const input = window.prompt(
            'Enter your Backloggd username (the part after backloggd.com/u/ in your profile URL):'
        );
        const trimmed = (input || '').trim();
        if (trimmed) {
            GM_setValue(USERNAME_KEY, trimmed);
            return trimmed;
        }
        return '';
    }

    function changeUsername() {
        const current = GM_getValue(USERNAME_KEY, '');
        const input = window.prompt(
            'Enter your Backloggd username (the part after backloggd.com/u/ in your profile URL):',
            current
        );
        if (input === null) return;
        const trimmed = input.trim();
        if (!trimmed) return;
        GM_setValue(USERNAME_KEY, trimmed);
    }

    if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('Set/change Backloggd username', changeUsername);
    }

    function cacheKey(username) {
        return CACHE_KEY_PREFIX + username.toLowerCase();
    }

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .bglg-import-container {
                position: relative;
                display: inline-block;
                margin-left: 10px;
                vertical-align: middle;
                font-family: inherit;
            }
            .bglg-import-toggle {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 4px 10px;
                border: 1px solid #2a475e;
                border-radius: 4px;
                background: #16202d;
                color: #67c1f5;
                font-family: inherit;
                font-size: 12px;
                line-height: inherit;
                text-decoration: none;
                text-align: left;
                cursor: pointer;
                transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
            }
            .bglg-import-toggle:hover {
                background: #2a475e;
                border-color: #67c1f5;
                color: #fff;
            }
            .bglg-import-toggle:focus-visible,
            .bglg-import-item:focus-visible,
            .bglg-import-refresh:focus-visible,
            .bglg-import-loadmore:focus-visible,
            .bglg-import-blurb-prompt button:focus-visible,
            .sct-match button:focus-visible,
            .sct-btn:focus-visible,
            .sct-add:focus-visible,
            .sct-chip button:focus-visible,
            .sct-panel input:focus-visible {
                outline: 2px solid #67c1f5;
                outline-offset: 1px;
            }
            .bglg-import-toggle-icon {
                width: 16px;
                height: 16px;
                border-radius: 2px;
                flex-shrink: 0;
            }
            .bglg-import-picked {
                display: flex;
                align-items: center;
                gap: 8px;
                min-width: 0;
            }
            .bglg-import-picked .bglg-import-item-cover {
                flex-basis: 24px;
                width: 24px;
                height: 34px;
            }
            .bglg-import-picked-title {
                color: #c6d4df;
                max-width: 260px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .bglg-import-toggle:hover .bglg-import-picked-title { color: #fff; }
            .bglg-import-panel {
                position: absolute;
                top: 100%;
                left: 0;
                z-index: 1000;
                margin-top: 4px;
                width: min(340px, calc(100vw - 24px));
                max-height: 340px;
                overflow-y: auto;
                background: #1b2838;
                border: 1px solid #2a475e;
                border-radius: 4px;
                padding: 8px;
                box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
                font-size: 12px;
                color: #c6d4df;
            }
            .bglg-import-search {
                width: 100%;
                box-sizing: border-box;
                padding: 6px 8px;
                margin-bottom: 6px;
                background: #0f1923;
                border: 1px solid #2a475e;
                color: #c6d4df;
                border-radius: 3px;
                font-size: 12px;
            }
            .bglg-import-search:focus {
                outline: none;
                border-color: #67c1f5;
                box-shadow: 0 0 0 1px #67c1f5;
            }
            .bglg-import-status {
                margin-bottom: 6px;
                color: #8f98a0;
            }
            .bglg-import-item {
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 5px 6px;
                border-radius: 3px;
                cursor: pointer;
            }
            .bglg-import-item-cover {
                flex: 0 0 32px;
                width: 32px;
                height: 45px;
                object-fit: cover;
                border-radius: 2px;
                background: #0f1923;
            }
            .bglg-import-item-cover-placeholder {
                border: 1px solid #2a475e;
                box-sizing: border-box;
            }
            .bglg-import-item-text {
                flex: 1 1 auto;
                min-width: 0;
            }
            .bglg-import-item-title {
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .bglg-import-item-date {
                font-size: 11px;
                color: #8f98a0;
                margin-top: 1px;
            }
            .bglg-import-item:hover,
            .bglg-import-item:focus {
                background: #2a475e;
                color: #fff;
            }
            .bglg-import-item:hover .bglg-import-item-date,
            .bglg-import-item:focus .bglg-import-item-date {
                color: #c6d4df;
            }
            .bglg-import-empty {
                padding: 5px 6px;
                color: #8f98a0;
            }
            .bglg-import-bottom-row {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-top: 6px;
            }
            .bglg-import-refresh,
            .bglg-import-loadmore,
            .bglg-import-blurb-prompt button,
            .sct-match button,
            .sct-link {
                margin: 0;
                padding: 0;
                border: 0;
                background: none;
                color: #67c1f5;
                font-family: inherit;
                font-size: 11px;
                text-decoration: none;
                cursor: pointer;
            }
            .bglg-import-refresh:hover,
            .bglg-import-loadmore:hover,
            .sct-match button:hover,
            .sct-link:hover {
                color: #fff;
                text-decoration: underline;
            }
            .bglg-import-arrow {
                display: inline-block;
                font-size: 10px;
            }
            .bglg-import-blurb-prompt,
            .sct-match {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                margin-top: 6px;
                padding: 4px 10px;
                border: 1px solid #2a475e;
                border-radius: 4px;
                background: #16202d;
                color: #c6d4df;
                font-size: 12px;
            }
            .bglg-import-blurb-prompt button,
            .sct-match button {
                font-size: 12px;
            }
            .bglg-import-blurb-prompt button:hover {
                color: #fff;
                text-decoration: underline;
            }
            .sct-match { display: flex; width: fit-content; gap: 8px; padding: 4px 8px; }
            html.sct-off-autoMatch .sct-match { display: none !important; }
            .sct-match .bglg-import-item-cover { flex-basis: 24px; width: 24px; height: 34px; }
            .sct-match-date { color: #8f98a0; font-size: 11px; }
            .bglg-import-toggle:active,
            .bglg-import-refresh:active,
            .bglg-import-loadmore:active,
            .sct-btn:active,
            .sct-add:active {
                transform: scale(0.97);
            }

            /* Settings and hide buttons in the tab bar */
            .sct-btn {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                margin: 0;
                padding: 8px 6px;
                border: 0;
                background: none;
                cursor: pointer;
                color: #fff;
                opacity: 0.5;
                transition: opacity 0.15s ease;
            }
            .sct-btn:hover, .sct-btn[aria-expanded="true"], .sct-btn[aria-pressed="true"] { opacity: 1; }
            .sct-btn svg { width: 16px; height: 16px; display: block; }
            .sct-eye-btn { align-self: center; margin-left: 6px; }
            .sct-eye-btn[aria-pressed="true"] { color: #67c1f5; }
            /* A white square with the avatar's lines cut out; at the button's 50% it matches the gear. */
            .sct-avatar {
                width: 16px;
                height: 16px;
                display: block;
                background: currentColor;
                -webkit-mask: var(--sct-avatar) center / contain no-repeat, linear-gradient(#000, #000);
                -webkit-mask-composite: xor;
                mask: var(--sct-avatar) center / contain no-repeat exclude, linear-gradient(#000, #000);
            }
            .sct-settings-wrap { position: relative; display: flex; align-items: center; }
            .sct-panel {
                position: absolute;
                z-index: 1001;
                width: 280px;
                padding: 10px 12px;
                background: #1b2838;
                border: 1px solid #2a475e;
                border-radius: 4px;
                box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
                color: #c6d4df;
                font-size: 12px;
                text-align: left;
                text-transform: none;
                letter-spacing: normal;
            }
            .sct-panel h5 {
                margin: 0 0 8px;
                color: #fff;
                font-size: 13px;
                font-weight: normal;
            }
            .sct-panel label {
                display: flex;
                align-items: center;
                gap: 8px;
                min-height: 24px;
                cursor: pointer;
            }
            .sct-panel hr { border: 0; border-top: 1px solid #2a475e; margin: 8px 0; }
            .sct-panel-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; }
            .sct-panel input[type="text"] {
                flex: 1;
                min-width: 0;
                padding: 4px 6px;
                background: #0f1923;
                border: 1px solid #2a475e;
                border-radius: 3px;
                color: #c6d4df;
                font-size: 12px;
            }
            .sct-muted { color: #8f98a0; }

            /* Hidden sidebar items */
            .sct-hidden { display: none !important; }
            html.sct-editing .sct-hidden { display: revert !important; opacity: 0.4; }
            html.sct-editing .admin_nav > a,
            html.sct-editing .admin_nav > h4,
            html.sct-editing .navigation_bar > a.option_lists { cursor: pointer; outline: 1px dashed #2a475e; outline-offset: -1px; }
            .sct-eye-mark { display: none; float: right; margin-left: 8px; color: #8f98a0; }
            .sct-eye-mark svg { width: 14px; height: 14px; display: block; }
            html.sct-editing .sct-eye-mark { display: inline-block; }
            html.sct-off-listsTab .navigation_bar > a.option_lists { display: none; }
            html.sct-off-listsTab.sct-editing .navigation_bar > a.option_lists { display: revert; opacity: 0.4; }

            /* Pending games count */
            .sct-badge {
                display: inline-block;
                min-width: 16px;
                margin-left: 6px;
                padding: 0 5px;
                border-radius: 8px;
                background: #67c1f5;
                color: #0f1923;
                font-size: 11px;
                line-height: 16px;
                text-align: center;
                font-variant-numeric: tabular-nums;
                box-sizing: border-box;
            }
            html.sct-off-pendingBadge .sct-badge { display: none; }

            /* Compact Curator Connect box */
            .sct-cc-compact > ul, .sct-cc-compact > br { display: none; }
            /* A line clamp, not nowrap: nowrap widens the column and squeezes Steam's sidebar. */
            .sct-cc-compact > p { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; line-clamp: 1; overflow: hidden; margin-bottom: 0; }
            .sct-cc-toggle { display: none; margin-top: 4px; }
            .sct-cc-ready .sct-cc-toggle { display: inline-block; }
            html.sct-off-compactCC .sct-cc-toggle { display: none; }
            html.sct-off-compactCC .sct-cc-compact > ul { display: block; }
            html.sct-off-compactCC .sct-cc-compact > p { display: block; }

            /* Game images in Manage Reviews */
            .sct-cap {
                position: relative;
                display: inline-block;
                width: 64px;
                height: 24px;
                margin-right: 8px;
                vertical-align: middle;
                border-radius: 2px;
                background: #0f1923;
                overflow: hidden;
            }
            .sct-cap-img { width: 100%; height: 100%; object-fit: cover; display: block; }
            .sct-cap > img:not(.sct-cap-img) {
                position: absolute;
                left: 2px;
                bottom: 2px;
                padding: 2px;
                border-radius: 2px;
                background: rgba(15, 25, 35, 0.85);
            }
            html.sct-off-rowImages .sct-cap { display: contents; }
            html.sct-off-rowImages .sct-cap-img { display: none; }
            html.sct-off-rowImages .sct-cap > img:not(.sct-cap-img) { position: static; padding: 0; background: none; }

            /* Review type icons */
            /* Steam's icons are 10px on an opaque dark square: native size stays sharp, lighten lets the lighter panel show through. */
            .sct-type-ico { width: 10px; height: 10px; margin: 0 7px 0 6px; vertical-align: middle; position: relative; top: -1px; mix-blend-mode: lighten; }
            html.sct-off-typeIcons .sct-type-ico { display: none; }

            /* Character ring */
            .sct-count-row { display: flex; align-items: center; gap: 6px; }
            .sct-count-row .length_note { margin: 0; }
            .sct-ring { width: 18px; height: 18px; flex: 0 0 18px; transform: rotate(-90deg); }
            .sct-ring circle { fill: none; stroke-width: 2.5; }
            .sct-ring-track { stroke: #3d4450; }
            .sct-ring-bar { stroke: #67c1f5; transition: stroke-dashoffset 0.12s ease-out; }
            .sct-count { font-size: 11px; color: #8f98a0; font-variant-numeric: tabular-nums; }
            .sct-warn .sct-ring-bar { stroke: #e8b84a; }
            .sct-warn .sct-count { color: #e8b84a; }
            .sct-over .sct-ring-bar { stroke: #ff7a7a; }
            .sct-over .sct-count { color: #ff7a7a; }
            .sct-count-row:not(.sct-ready) .sct-ring,
            .sct-count-row:not(.sct-ready) .sct-count { display: none; }
            .sct-count-row.sct-ready #review_len { display: none; }
            html.sct-off-counter .sct-ring, html.sct-off-counter .sct-count { display: none; }
            html.sct-off-counter .sct-count-row #review_len { display: block; }
            .sct-ta-wrap { position: relative; }
            .sct-ta-mirror {
                position: absolute;
                inset: 0;
                margin: 0;
                overflow: hidden;
                pointer-events: none;
                white-space: pre-wrap;
                overflow-wrap: break-word;
                color: transparent;
                border-color: transparent !important;
                display: none;
            }
            .sct-ta-wrap.sct-over .sct-ta-mirror { display: block; }
            html.sct-off-counter .sct-ta-mirror { display: none !important; }
            .sct-ta-mirror mark { background: rgba(255, 90, 90, 0.4); color: transparent; border-radius: 2px; }

            /* Multi-product picks */
            .with_capsules .suggestion_item.sct-has-add { position: relative; padding-right: 44px !important; }
            .sct-add {
                position: absolute;
                top: 50%;
                right: 6px;
                width: 26px;
                height: 26px;
                margin: -13px 0 0;
                padding: 0;
                border: 1px solid #4b6a85;
                border-radius: 3px;
                background: rgba(15, 25, 35, 0.6);
                color: #c6d4df;
                font: 16px/1 sans-serif;
                cursor: pointer;
            }
            .sct-add::before { content: '+'; }
            .sct-add.sct-main { width: auto; padding: 0 6px; font-size: 11px; cursor: default; border-color: #2a475e; color: #8f98a0; }
            .sct-add.sct-main::before { content: 'Main'; }
            .sct-add[aria-pressed="true"]::before { content: '✓'; }
            .sct-add:hover { border-color: #67c1f5; color: #fff; }
            .sct-add[aria-pressed="true"] { background: #67c1f5; border-color: #67c1f5; color: #0f1923; }
            .sct-add-all {
                position: absolute;
                padding: 2px 8px;
                border: 1px solid #4b6a85;
                border-radius: 3px;
                background: #16202d;
                color: #c6d4df;
                font-size: 11px;
                cursor: pointer;
                display: none;
            }
            .sct-add-all.sct-visible { display: block; }
            .sct-add-all:hover { border-color: #67c1f5; color: #fff; }
            html.sct-off-multi .sct-add,
            html.sct-off-multi .sct-add-all,
            html.sct-off-multi .sct-picks { display: none !important; }
            html.sct-off-multi .with_capsules .suggestion_item.sct-has-add { padding-right: 12px !important; }
            .sct-picks { margin-top: 8px; }
            .sct-picks-head { color: #8f98a0; font-size: 12px; margin-bottom: 4px; }
            .sct-picks-list { display: flex; flex-wrap: wrap; gap: 6px; }
            .sct-chip {
                cursor: pointer;
                user-select: none;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 2px 2px 2px 2px;
                border: 1px solid #2a475e;
                border-radius: 3px;
                background: #16202d;
                color: #c6d4df;
                font-size: 12px;
                max-width: 100%;
            }
            .sct-chip img { width: 48px; height: 18px; object-fit: cover; border-radius: 2px; background: #0f1923; }
            .sct-chip span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 240px; }
            .sct-chip button {
                width: 24px;
                height: 24px;
                padding: 0;
                border: 0;
                background: none;
                color: #8f98a0;
                font: 14px/1 sans-serif;
                cursor: pointer;
            }
            .sct-chip button:hover, .sct-chip:hover button { color: #fff; }
            .sct-chip:hover { border-color: #67c1f5; }
            .sct-chip em { font-style: normal; font-size: 11px; color: #e8b84a; white-space: nowrap; }
            .sct-chip-warn { border-color: #7a6326; }

            /* Post queue */
            .sct-queue {
                margin: 10px 0;
                padding: 8px 12px;
                border: 1px solid #2a475e;
                border-radius: 4px;
                background: #16202d;
                color: #c6d4df;
                font-size: 13px;
                display: flex;
                align-items: center;
                gap: 12px;
                flex-wrap: wrap;
            }
            .sct-queue-msg { flex: 1; min-width: 200px; }
            .sct-queue-msg.sct-error { color: #ff7a7a; }
            .sct-queue .sct-link { font-size: 13px; }

            @media (prefers-reduced-motion: reduce) {
                .bglg-import-toggle:active,
                .bglg-import-refresh:active,
                .bglg-import-loadmore:active,
                .sct-btn:active,
                .sct-add:active { transform: none; }
                .sct-ring-bar { transition: none; }
            }
        `;
        document.head.appendChild(style);
    }

    function svgIcon(paths) {
        return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    }
    const EYE = svgIcon('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
    const EYE_OFF = svgIcon('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>');

    // Walk up from the "open review" link to find the related game's title.
    function findGameTitle(reviewLink) {
        const card = reviewLink.closest('.review-card');
        if (card) {
            let sib = card.previousElementSibling;
            while (sib) {
                if (sib.classList && sib.classList.contains('game-name')) {
                    const h3 = sib.querySelector('h3');
                    if (h3 && h3.textContent.trim()) return h3.textContent.trim();
                }
                sib = sib.previousElementSibling;
            }

            // Fallback: cover image alt text within the card
            const img = card.querySelector('img[alt]');
            if (img && img.alt && img.alt.trim()) return img.alt.trim();
        }

        // Last-resort generic fallback
        let el = reviewLink;
        for (let i = 0; i < 6 && el; i++) {
            el = el.parentElement;
            if (!el) break;
            const img = el.querySelector('img[alt]');
            if (img && img.alt && img.alt.trim()) return img.alt.trim();
        }
        return null;
    }

    // Find the review date (e.g. "Jun 12, 2026") from the card's <time> element.
    function findReviewDate(reviewLink) {
        const card = reviewLink.closest('.review-card');
        if (!card) return null;
        const time = card.querySelector('time');
        if (!time) return null;
        return (time.getAttribute('aria-label') || time.textContent || '').trim() || null;
    }

    function findReviewText(reviewLink) {
        const card = reviewLink.closest('.review-card');
        if (!card) return null;
        const textEl = card.querySelector('.card-text');
        if (!textEl) return null;
        // A <br> has no text of its own, so textContent would glue the lines on either side together.
        textEl.querySelectorAll('br').forEach((br) => br.replaceWith(' '));
        const text = textEl.textContent.replace(/\s+/g, ' ').trim();
        return text || null;
    }

    function findGameImage(reviewLink) {
        const card = reviewLink.closest('.review-card');
        if (!card) return null;

        const img = card.querySelector('.game-cover img, img[alt]');
        if (!img) return null;

        const candidates = [
            img.getAttribute('src'),
            img.getAttribute('data-src'),
            img.getAttribute('data-srcset'),
            img.getAttribute('srcset'),
        ];

        for (const candidate of candidates) {
            if (!candidate) continue;
            // srcset-style values may contain "url size, url size" - take the first URL
            const firstUrl = candidate.split(',')[0].trim().split(/\s+/)[0];
            if (!firstUrl || firstUrl.startsWith('data:')) continue;
            try {
                return new URL(firstUrl, 'https://backloggd.com').href;
            } catch (e) {
                continue;
            }
        }

        return null;
    }

    function fetchPage(username, page) {
        return new Promise((resolve, reject) => {
            const url = `https://backloggd.com/u/${encodeURIComponent(username)}/reviews/?page=${page}`;
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                timeout: 20000,
                onload(resp) {
                    // Backloggd's bot check (Anubis) answers 200 with a challenge page; a browser tab
                    // passes it and leaves a cookie that later requests carry.
                    const body = resp.responseText || '';
                    const challenged = /id="anubis_challenge"/.test(body) && !/open-review-link/.test(body);
                    if (resp.status === 403 || challenged) {
                        if (typeof GM_openInTab === 'function') {
                            GM_openInTab(`https://backloggd.com/u/${encodeURIComponent(username)}/`, { active: true });
                        }
                        reject(new Error(challenged
                            ? 'Backloggd wants a quick browser check. Your profile opened in a new tab: let it finish, then press refresh list.'
                            : 'Blocked (403). Your Backloggd profile opened in a new tab: complete any check there, then press refresh list.'));
                        return;
                    }
                    if (resp.status < 200 || resp.status >= 300) {
                        reject(new Error(`HTTP ${resp.status}`));
                        return;
                    }
                    resolve(resp.responseText);
                },
                onerror() {
                    reject(new Error('Network error'));
                },
                ontimeout() {
                    reject(new Error('Timed out'));
                },
            });
        });
    }

    // Fetches one page of reviews and returns its items plus whether a next page exists.
    async function fetchReviewsPage(username, page) {
        const html = await fetchPage(username, page);
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const links = doc.querySelectorAll('a.open-review-link');

        const items = [];
        const seen = new Set();
        links.forEach((link) => {
            const href = link.getAttribute('href');
            if (!href) return;
            const fullUrl = new URL(href, 'https://backloggd.com').href;
            if (seen.has(fullUrl)) return;
            seen.add(fullUrl);

            items.push({
                title: findGameTitle(link) || fullUrl,
                date: findReviewDate(link),
                image: findGameImage(link),
                text: findReviewText(link),
                url: fullUrl,
            });
        });

        const nextLink = doc.querySelector('a[aria-label="Next"]');
        const hasMore = !!(nextLink && nextLink.getAttribute('href'));

        return { items, hasMore };
    }

    function getCache(username) {
        return GM_getValue(cacheKey(username), null);
    }

    function saveCache(username, data, nextPage, hasMore) {
        GM_setValue(cacheKey(username), {
            timestamp: Date.now(),
            schemaVersion: CACHE_SCHEMA_VERSION,
            data,
            nextPage,
            hasMore,
        });
    }

    function freshCache(username) {
        const cached = getCache(username);
        return cached
            && Array.isArray(cached.data)
            && typeof cached.nextPage === 'number'
            && cached.schemaVersion === CACHE_SCHEMA_VERSION
            && Date.now() - cached.timestamp < CACHE_TTL_MS
            ? cached : null;
    }

    // Lowercase letters and digits only, so "Wagotabi: A Japanese Journey" and "wagotabi a japanese journey" agree.
    const normTitle = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');

    // The Backloggd review whose title equals the Steam product name, or else the longest title the
    // product name starts with ("Wagotabi" for "Wagotabi: A Japanese Journey").
    function matchReview(reviews, productName) {
        const p = normTitle(productName);
        if (!p) return null;
        let best = null;
        for (const r of reviews) {
            const t = normTitle(r.title);
            if (!t) continue;
            if (t === p) return r;
            if (t.length >= 4 && p.startsWith(t) && (!best || t.length > normTitle(best.title).length)) best = r;
        }
        return best;
    }

    function coverEl(image, extraClass) {
        if (image) {
            const img = document.createElement('img');
            img.className = 'bglg-import-item-cover' + (extraClass ? ' ' + extraClass : '');
            img.src = image;
            img.alt = '';
            img.loading = 'lazy';
            return img;
        }
        const placeholder = document.createElement('div');
        placeholder.className = 'bglg-import-item-cover bglg-import-item-cover-placeholder';
        return placeholder;
    }

    function enhanceInput(input) {
        if (input.dataset.bglgImportAdded) return;
        input.dataset.bglgImportAdded = 'true';

        const container = document.createElement('span');
        container.className = 'bglg-import-container';

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'bglg-import-toggle';

        function showDefaultLabel() {
            toggleBtn.innerHTML = '';
            const toggleIcon = document.createElement('img');
            toggleIcon.className = 'bglg-import-toggle-icon';
            toggleIcon.src = 'https://www.google.com/s2/favicons?sz=32&domain=backloggd.com';
            toggleIcon.alt = '';
            const toggleLabel = document.createElement('span');
            toggleLabel.textContent = 'Import from Backloggd';
            toggleBtn.append(toggleIcon, toggleLabel);
            toggleBtn.removeAttribute('title');
        }

        // After a pick the button shows the review it points to; clicking it still opens the list.
        function showPickedLabel(r) {
            toggleBtn.innerHTML = '';
            const wrap = document.createElement('span');
            wrap.className = 'bglg-import-picked';
            const text = document.createElement('span');
            text.className = 'bglg-import-item-text';
            const title = document.createElement('div');
            title.className = 'bglg-import-picked-title';
            title.textContent = r.title;
            text.appendChild(title);
            if (r.date) {
                const date = document.createElement('div');
                date.className = 'bglg-import-item-date';
                date.textContent = r.date;
                text.appendChild(date);
            }
            wrap.append(coverEl(r.image), text);
            toggleBtn.appendChild(wrap);
            toggleBtn.title = 'Pick another Backloggd review';
        }
        showDefaultLabel();

        const panel = document.createElement('div');
        panel.className = 'bglg-import-panel';
        panel.style.display = 'none';

        const searchBox = document.createElement('input');
        searchBox.type = 'text';
        searchBox.className = 'bglg-import-search';
        searchBox.placeholder = 'Type to search your reviews…';
        searchBox.setAttribute('aria-label', 'Search your Backloggd reviews');

        const status = document.createElement('div');
        status.className = 'bglg-import-status';
        status.setAttribute('aria-live', 'polite');

        const resultsEl = document.createElement('div');
        resultsEl.className = 'bglg-import-results';

        const bottomRow = document.createElement('div');
        bottomRow.className = 'bglg-import-bottom-row';

        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'bglg-import-refresh';
        refreshBtn.innerHTML = '<span aria-hidden="true">↻</span> refresh list';

        const LOAD_MORE_HTML = 'Load more <span class="bglg-import-arrow" aria-hidden="true">▾</span>';
        const loadMoreBtn = document.createElement('button');
        loadMoreBtn.type = 'button';
        loadMoreBtn.className = 'bglg-import-loadmore';
        loadMoreBtn.innerHTML = LOAD_MORE_HTML;
        loadMoreBtn.style.display = 'none';

        bottomRow.appendChild(refreshBtn);
        bottomRow.appendChild(loadMoreBtn);

        panel.appendChild(searchBox);
        panel.appendChild(status);
        panel.appendChild(resultsEl);
        panel.appendChild(bottomRow);

        container.appendChild(toggleBtn);
        container.appendChild(panel);

        input.insertAdjacentElement('afterend', container);

        // Locate the "Write your review" textarea and its character counter,
        // so we can offer to fill it in alongside the link.
        const form = input.closest('form');
        const blurbTextarea = form ? form.querySelector('textarea[name="blurb"]') : null;
        const reviewLenEl = form ? form.querySelector('#review_len') : null;

        let pendingBlurbText = null;
        let blurbPrompt = null;
        let blurbPromptLabel = null;

        if (blurbTextarea) {
            blurbPrompt = document.createElement('div');
            blurbPrompt.className = 'bglg-import-blurb-prompt';
            blurbPrompt.style.display = 'none';

            blurbPromptLabel = document.createElement('span');
            blurbPromptLabel.textContent = 'Add review text?';

            const yesBtn = document.createElement('button');
            yesBtn.type = 'button';
            yesBtn.className = 'bglg-import-blurb-yes';
            yesBtn.textContent = 'Yes';

            const noBtn = document.createElement('button');
            noBtn.type = 'button';
            noBtn.className = 'bglg-import-blurb-no';
            noBtn.textContent = 'No';

            blurbPrompt.appendChild(blurbPromptLabel);
            blurbPrompt.appendChild(yesBtn);
            blurbPrompt.appendChild(noBtn);

            const anchor = reviewLenEl || blurbTextarea;
            anchor.insertAdjacentElement('afterend', blurbPrompt);

            yesBtn.addEventListener('click', (e) => {
                e.preventDefault();
                if (pendingBlurbText) {
                    const maxLen = parseInt(blurbTextarea.getAttribute('maxlength'), 10) || pendingBlurbText.length;
                    blurbTextarea.value = pendingBlurbText.slice(0, maxLen);
                    blurbTextarea.dispatchEvent(new Event('input', { bubbles: true }));
                    blurbTextarea.dispatchEvent(new Event('change', { bubbles: true }));
                    blurbTextarea.dispatchEvent(new Event('keyup', { bubbles: true }));
                    if (reviewLenEl) {
                        const remaining = maxLen - blurbTextarea.value.length;
                        reviewLenEl.textContent = `${remaining} characters remaining`;
                    }
                }
                blurbPrompt.style.display = 'none';
            });

            noBtn.addEventListener('click', (e) => {
                e.preventDefault();
                blurbPrompt.style.display = 'none';
            });
        }

        function offerBlurbText(text) {
            if (!blurbPrompt) return;
            if (!text) {
                blurbPrompt.style.display = 'none';
                return;
            }
            pendingBlurbText = text;
            const maxLen = parseInt(blurbTextarea.getAttribute('maxlength'), 10) || text.length;
            blurbPromptLabel.textContent = text.length > maxLen
                ? `Add review text? (trimmed to ${maxLen} chars)`
                : 'Add review text?';
            blurbPrompt.style.display = '';
        }

        let allReviews = null;
        let loading = false;
        let loadingMore = false;
        let displayLimit = MAX_RESULTS_SHOWN;
        let nextPage = 1;
        let hasMore = false;
        let listGen = 0; // bumped by refresh, so a load-more still in flight drops its stale page

        function pick(r) {
            input.value = r.url;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            setPanelOpen(false);
            showPickedLabel(r);
            hideMatch();
            offerBlurbText(r.text);
            input.focus();
        }

        function renderResults(query) {
            resultsEl.innerHTML = '';
            if (!allReviews) return;

            const q = query.trim().toLowerCase();
            const allMatches = q
                ? allReviews.filter((r) => r.title.toLowerCase().includes(q))
                : allReviews;
            const matches = allMatches.slice(0, displayLimit);

            const moreToShowLocally = allMatches.length > matches.length;
            loadMoreBtn.style.display = (moreToShowLocally || hasMore) ? '' : 'none';

            if (matches.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'bglg-import-empty';
                empty.textContent = allReviews.length
                    ? `No reviews match "${query.trim()}".`
                    : 'No reviews found on this Backloggd profile.';
                resultsEl.appendChild(empty);
                return;
            }

            matches.forEach((r) => {
                const item = document.createElement('div');
                item.className = 'bglg-import-item';
                item.title = r.url;

                item.appendChild(coverEl(r.image));

                const textWrap = document.createElement('div');
                textWrap.className = 'bglg-import-item-text';

                const titleEl = document.createElement('div');
                titleEl.className = 'bglg-import-item-title';
                titleEl.textContent = r.title;
                textWrap.appendChild(titleEl);

                if (r.date) {
                    const dateEl = document.createElement('div');
                    dateEl.className = 'bglg-import-item-date';
                    dateEl.textContent = r.date;
                    textWrap.appendChild(dateEl);
                }

                item.appendChild(textWrap);

                item.tabIndex = 0;
                item.setAttribute('role', 'button');
                item.addEventListener('click', () => pick(r));
                item.addEventListener('keydown', (e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    pick(r);
                });
                resultsEl.appendChild(item);
            });
        }

        // Cached list when fresh, else page 1 from Backloggd.
        function getReviews(username, force) {
            const cached = !force ? freshCache(username) : null;
            return cached
                ? Promise.resolve(cached)
                : fetchReviewsPage(username, 1).then(({ items, hasMore: more }) => {
                    const cacheObj = { timestamp: Date.now(), schemaVersion: CACHE_SCHEMA_VERSION, data: items, nextPage: 2, hasMore: more };
                    saveCache(username, cacheObj.data, cacheObj.nextPage, cacheObj.hasMore);
                    return cacheObj;
                });
        }

        function load(force) {
            const username = getUsername(true);
            if (!username) {
                status.textContent = 'No Backloggd username set. Click "Import from Backloggd" again to enter one.';
                resultsEl.innerHTML = '';
                loadMoreBtn.style.display = 'none';
                return;
            }

            loading = true;
            status.textContent = 'Loading your reviews…';
            resultsEl.innerHTML = '';
            displayLimit = MAX_RESULTS_SHOWN;

            getReviews(username, force)
                .then((cacheObj) => {
                    allReviews = cacheObj.data;
                    nextPage = cacheObj.nextPage;
                    hasMore = cacheObj.hasMore;
                    status.textContent = `${allReviews.length} review${allReviews.length === 1 ? '' : 's'} loaded. Type to search.`;
                    renderResults(searchBox.value);
                })
                .catch((err) => {
                    status.textContent = `Failed to load reviews: ${err.message}`;
                })
                .finally(() => {
                    loading = false;
                });
        }

        function handleLoadMore() {
            const username = getUsername(false);
            // allReviews is null after a refresh that failed, with the button still showing
            if (!username || !allReviews) return;

            const q = searchBox.value.trim().toLowerCase();
            const allMatches = q
                ? allReviews.filter((r) => r.title.toLowerCase().includes(q))
                : allReviews;

            if (allMatches.length > displayLimit) {
                // More already-loaded matches can just be revealed.
                displayLimit += MAX_RESULTS_SHOWN;
                renderResults(searchBox.value);
                return;
            }

            if (!hasMore || loadingMore) return;

            loadingMore = true;
            loadMoreBtn.textContent = 'Loading…';
            const gen = listGen;

            fetchReviewsPage(username, nextPage)
                .then(({ items, hasMore: more }) => {
                    if (gen !== listGen || !allReviews) return;
                    const existing = new Set(allReviews.map((r) => r.url));
                    items.forEach((item) => {
                        if (!existing.has(item.url)) {
                            allReviews.push(item);
                            existing.add(item.url);
                        }
                    });
                    nextPage += 1;
                    hasMore = more;
                    saveCache(username, allReviews, nextPage, hasMore);
                    displayLimit += MAX_RESULTS_SHOWN;
                    renderResults(searchBox.value);
                })
                .catch((err) => {
                    if (gen === listGen) status.textContent = `Failed to load more: ${err.message}`;
                })
                .finally(() => {
                    loadingMore = false;
                    loadMoreBtn.innerHTML = LOAD_MORE_HTML;
                });
        }

        function setPanelOpen(open) {
            panel.style.display = open ? 'block' : 'none';
            toggleBtn.setAttribute('aria-expanded', String(open));
        }
        toggleBtn.setAttribute('aria-expanded', 'false');

        toggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const opening = panel.style.display === 'none';
            setPanelOpen(opening);
            if (opening) {
                searchBox.focus();
                if (!allReviews && !loading) load(false);
            }
        });

        panel.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            setPanelOpen(false);
            toggleBtn.focus();
        });

        // The box sits inside Steam's review form, where Enter would submit it.
        searchBox.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') e.preventDefault();
        });

        searchBox.addEventListener('input', () => {
            displayLimit = MAX_RESULTS_SHOWN;
            renderResults(searchBox.value);
        });

        loadMoreBtn.addEventListener('click', (e) => {
            e.preventDefault();
            handleLoadMore();
        });

        refreshBtn.addEventListener('click', (e) => {
            e.preventDefault();
            listGen++;
            allReviews = null;
            nextPage = 1;
            hasMore = false;
            displayLimit = MAX_RESULTS_SHOWN;
            load(true);
        });

        document.addEventListener('click', (e) => {
            if (!container.contains(e.target) && panel.style.display !== 'none') {
                setPanelOpen(false);
            }
        });

        // --- Matching Backloggd review for the chosen product ---
        // Shown as a suggestion only: nothing is filled in until Add is clicked.
        const matchBox = document.createElement('div');
        matchBox.className = 'sct-match';
        matchBox.style.display = 'none';
        matchBox.setAttribute('aria-live', 'polite');
        container.insertAdjacentElement('afterend', matchBox);
        function hideMatch() { matchBox.style.display = 'none'; }

        function showMatch(r) {
            matchBox.innerHTML = '';
            const label = document.createElement('span');
            label.className = 'sct-muted';
            label.textContent = 'Backloggd review found:';
            const text = document.createElement('span');
            text.textContent = r.title + ' ';
            if (r.date) {
                const d = document.createElement('span');
                d.className = 'sct-match-date';
                d.textContent = r.date;
                text.appendChild(d);
            }
            const add = document.createElement('button');
            add.type = 'button';
            add.textContent = 'Add';
            add.addEventListener('click', (e) => { e.preventDefault(); pick(r); });
            const dismiss = document.createElement('button');
            dismiss.type = 'button';
            dismiss.textContent = 'Dismiss';
            dismiss.addEventListener('click', (e) => { e.preventDefault(); hideMatch(); });
            matchBox.append(label, coverEl(r.image), text, add, dismiss);
            matchBox.style.display = on('autoMatch') ? '' : 'none';
        }

        // Shows the picked card for a link that is already filled in (an edited review).
        function showLinkedReview(reviews) {
            const linked = input.value.trim() && reviews.find((r) => r.url === input.value.trim());
            if (linked) showPickedLabel(linked);
        }

        const appIdInput = form && form.querySelector('#app_suggest_id');
        const appNameInput = form && form.querySelector('#app_suggest');
        let lastAppId = null;
        function checkProduct() {
            if (!appIdInput) return;
            const appid = appIdInput.value;
            if (appid === lastAppId) return;
            lastAppId = appid;
            hideMatch();
            const username = getUsername(false);
            if (!appid || !username || !on('autoMatch')) return;
            const name = appNameInput ? appNameInput.value : '';
            getReviews(username, false)
                .then(({ data }) => {
                    if (appIdInput.value !== appid) return;
                    if (input.value.trim()) return; // a link is already set
                    const r = matchReview(data, name);
                    if (r) showMatch(r);
                })
                .catch(() => { /* the list's own status shows load errors */ });
        }
        // Steam sets the hidden appid field from script without an event.
        if (appIdInput) setInterval(checkProduct, 600);

        const username = getUsername(false);
        const cached = username && freshCache(username);
        if (cached) showLinkedReview(cached.data);
    }

    // ---------- Settings (avatar button left of the gear) ----------

    function buildSettings() {
        const right = document.querySelector('.navigation_bar .nav_right_side');
        if (!right || right.querySelector('.sct-settings-wrap')) return;

        const wrap = document.createElement('div');
        wrap.className = 'sct-settings-wrap';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sct-btn';
        btn.title = 'Steam Curator Tools settings';
        btn.setAttribute('aria-label', 'Steam Curator Tools settings');
        btn.setAttribute('aria-expanded', 'false');
        const avatar = document.createElement('span');
        avatar.className = 'sct-avatar';
        avatar.style.setProperty('--sct-avatar', `url("${AVATAR_URL}")`);
        btn.appendChild(avatar);

        const panel = document.createElement('div');
        panel.className = 'sct-panel';
        panel.hidden = true;

        function render() {
            panel.innerHTML = '';
            const h = document.createElement('h5');
            h.textContent = 'Steam Curator Tools';
            panel.appendChild(h);

            FEATURES.forEach(([key, label]) => {
                const row = document.createElement('label');
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.checked = on(key);
                box.addEventListener('change', () => {
                    settings.features[key] = box.checked;
                    saveSettings();
                    if (key === 'pendingBadge' && box.checked) updatePendingBadge(true);
                });
                row.append(box, document.createTextNode(label));
                panel.appendChild(row);
            });

            panel.appendChild(document.createElement('hr'));

            const userRow = document.createElement('div');
            userRow.className = 'sct-panel-row';
            const userLabel = document.createElement('span');
            userLabel.textContent = 'Backloggd';
            const userInput = document.createElement('input');
            userInput.type = 'text';
            userInput.value = GM_getValue(USERNAME_KEY, '');
            userInput.placeholder = 'username';
            userInput.setAttribute('aria-label', 'Backloggd username');
            userInput.addEventListener('change', () => {
                const v = userInput.value.trim();
                if (v) GM_setValue(USERNAME_KEY, v);
            });
            userInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); userInput.blur(); } });
            userRow.append(userLabel, userInput);
            panel.appendChild(userRow);

            const hiddenRow = document.createElement('div');
            hiddenRow.className = 'sct-panel-row';
            const n = settings.hidden.length;
            const hiddenText = document.createElement('span');
            hiddenText.className = 'sct-muted';
            hiddenText.textContent = n ? `${n} sidebar item${n === 1 ? '' : 's'} hidden` : 'No sidebar items hidden';
            hiddenRow.appendChild(hiddenText);
            if (n) {
                const showAll = document.createElement('button');
                showAll.type = 'button';
                showAll.className = 'sct-link';
                showAll.textContent = 'Show all';
                showAll.addEventListener('click', () => {
                    settings.hidden = [];
                    saveSettings();
                    applyHidden();
                    render();
                });
                hiddenRow.appendChild(showAll);
            }
            panel.appendChild(hiddenRow);

            const tip = document.createElement('div');
            tip.className = 'sct-muted';
            tip.textContent = 'Use the eye next to Admin to hide sidebar items.';
            panel.appendChild(tip);
        }

        // The panel lives in <body>: Steam's tab bar has overflow: auto and would clip it.
        function place() {
            const r = btn.getBoundingClientRect();
            panel.style.top = (r.bottom + window.scrollY + 4) + 'px';
            panel.style.left = Math.max(8, r.right + window.scrollX - panel.offsetWidth) + 'px';
        }
        function setOpen(open) {
            if (open) render();
            panel.hidden = !open;
            if (open) place();
            btn.setAttribute('aria-expanded', String(open));
        }
        window.addEventListener('resize', () => { if (!panel.hidden) place(); });
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            setOpen(panel.hidden);
        });
        document.addEventListener('click', (e) => {
            // A re-render detaches the clicked button, so a detached target counts as inside.
            if (!panel.hidden && e.target.isConnected && !wrap.contains(e.target) && !panel.contains(e.target)) setOpen(false);
        });
        [btn, panel].forEach((el) => el.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !panel.hidden) { setOpen(false); btn.focus(); }
        }));

        wrap.appendChild(btn);
        document.body.appendChild(panel);
        right.insertBefore(wrap, right.firstChild);
    }

    // ---------- Hideable sidebar items (eye next to Admin) ----------

    // Own text only, so a count badge inside the link doesn't change its key.
    const navKey = (el) => (el.tagName === 'H4' ? 'head:' : 'link:')
        + [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim().toLowerCase();
    // Writes only on change: a write would wake the page observer, which rescans and writes again.
    // Compared by a stored key: the browser re-serializes SVG, so innerHTML never equals the source string.
    function setHtml(el, html) { if (el.dataset.sctHtml !== html) { el.dataset.sctHtml = html; el.innerHTML = html; } }
    function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

    function applyHidden() {
        const nav = document.querySelector('.admin_nav');
        if (!nav) return;
        const hidden = new Set(settings.hidden);
        let groupHidden = false;
        [...nav.children].forEach((el) => {
            if (el.tagName !== 'A' && el.tagName !== 'H4') return;
            if (!el.querySelector('.sct-eye-mark')) {
                const mark = document.createElement('span');
                mark.className = 'sct-eye-mark';
                el.appendChild(mark);
            }
            const key = navKey(el);
            const self = hidden.has(key);
            if (el.tagName === 'H4') groupHidden = self; // a hidden heading hides its whole group
            const isHidden = self || (el.tagName === 'A' && groupHidden);
            el.classList.toggle('sct-hidden', isHidden);
            setHtml(el.querySelector('.sct-eye-mark'), self ? EYE_OFF : EYE);
        });
    }

    function buildEyeButton() {
        const admin = document.querySelector('.navigation_bar > a.option_admin, .navigation_bar > a.admin');
        if (!admin || document.querySelector('.sct-eye-btn')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sct-btn sct-eye-btn';
        btn.setAttribute('aria-pressed', 'false');
        const sync = () => {
            const editing = document.documentElement.classList.contains('sct-editing');
            btn.setAttribute('aria-pressed', String(editing));
            btn.innerHTML = editing ? EYE : EYE_OFF;
            btn.title = editing ? 'Done hiding' : 'Hide or show sidebar items';
            btn.setAttribute('aria-label', btn.title);
        };
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            document.documentElement.classList.toggle('sct-editing');
            sync();
        });
        sync();
        admin.insertAdjacentElement('afterend', btn);

        // While editing, a click on a sidebar item or the Lists tab toggles it instead of opening it.
        document.addEventListener('click', (e) => {
            if (!document.documentElement.classList.contains('sct-editing')) return;
            const lists = e.target.closest('.navigation_bar > a.option_lists');
            const item = e.target.closest('.admin_nav > a, .admin_nav > h4');
            if (!lists && !item) return;
            e.preventDefault();
            e.stopPropagation();
            if (lists) {
                settings.features.listsTab = !on('listsTab');
                saveSettings();
                return;
            }
            const key = navKey(item);
            settings.hidden = settings.hidden.includes(key)
                ? settings.hidden.filter((k) => k !== key)
                : settings.hidden.concat(key);
            saveSettings();
            applyHidden();
        }, true);
    }

    // ---------- Pending games count ----------

    const countPending = (root) => root.querySelectorAll('#subpage_container .app_ctn').length;

    let pendingInFlight = false, pendingSaved = { n: -1, t: 0 };
    function updatePendingBadge(force) {
        const link = document.querySelector('.admin_nav a[href*="/admin/pending"]');
        const base = adminBase();
        if (!link || !base || !on('pendingBadge')) return;

        const show = (n) => {
            let badge = link.querySelector('.sct-badge');
            if (!n) { if (badge) badge.remove(); return; }
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'sct-badge';
                const mark = link.querySelector('.sct-eye-mark');
                link.insertBefore(badge, mark);
            }
            setText(badge, n > 99 ? '99+' : String(n));
            badge.title = `${n} game${n === 1 ? '' : 's'} waiting for your review`;
        };

        if (adminPage() === 'pending' && document.querySelector('.pending_games')) {
            const n = countPending(document);
            // This runs on every mutation frame: store (and wake other tabs' listeners) only on a change, else at most once a
            // minute while the page keeps changing. An idle tab lets it age, and other admin pages then refetch it.
            if (n !== pendingSaved.n || Date.now() - pendingSaved.t > 60000) GM_setValue(PENDING_KEY, (pendingSaved = { n, t: Date.now() }));
            show(n);
            return;
        }
        const saved = GM_getValue(PENDING_KEY, null);
        if (saved && !force && Date.now() - saved.t < PENDING_TTL_MS) { show(saved.n); return; }
        if (pendingInFlight) return;
        pendingInFlight = true;
        fetch(base + 'pending', { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.text() : Promise.reject(new Error('HTTP ' + r.status))))
            .then((html) => {
                const doc = new DOMParser().parseFromString(html, 'text/html');
                // A page without the list (signed out, changed markup) is no answer: keep quiet.
                if (!doc.querySelector('.pending_games')) return;
                const n = countPending(doc);
                GM_setValue(PENDING_KEY, { n, t: Date.now() });
                show(n);
            })
            .catch(() => {})
            .finally(() => { pendingInFlight = false; });
    }

    // ---------- Compact Curator Connect box ----------

    function compactCuratorConnect() {
        document.querySelectorAll('#subpage_container .pending_games .darkframe .darkframe').forEach((box) => {
            if (box.classList.contains('sct-cc-ready') || !box.querySelector('ul')) return;
            box.classList.add('sct-cc-ready', 'sct-cc-compact');
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'sct-link sct-cc-toggle';
            toggle.textContent = 'Show more';
            toggle.setAttribute('aria-expanded', 'false');
            toggle.addEventListener('click', () => {
                const compact = box.classList.toggle('sct-cc-compact');
                toggle.textContent = compact ? 'Show more' : 'Show less';
                toggle.setAttribute('aria-expanded', String(!compact));
            });
            box.appendChild(toggle);
        });
    }

    // ---------- Manage Reviews: game image where the thumb was ----------

    const capsuleUrl = (appid) => `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/capsule_sm_120.jpg`;
    const CAPSULE_KEY = 'sct_capsules';
    const CAPSULE_TTL_MS = 1000 * 60 * 60 * 24 * 30;

    // Newer apps keep images under a hashed path, so the plain URL 404s; Steam's own appdetails API names the real one.
    let capsuleCache = null;
    const capsuleWaiters = new Map(); // appid -> promise
    const capsuleQueue = [];
    let capsuleActive = 0;
    function resolveCapsule(appid) {
        const curated = curatedApps().get(String(appid));
        if (curated && curated.header_url) return Promise.resolve(curated.header_url);
        if (!capsuleCache) capsuleCache = GM_getValue(CAPSULE_KEY, {}) || {};
        const hit = capsuleCache[appid];
        if (hit && Date.now() - hit.t < CAPSULE_TTL_MS) return Promise.resolve(hit.url);
        if (capsuleWaiters.has(appid)) return capsuleWaiters.get(appid);
        const p = new Promise((resolve) => { capsuleQueue.push({ appid, resolve }); pumpCapsules(); });
        capsuleWaiters.set(appid, p);
        return p;
    }
    function pumpCapsules() {
        while (capsuleActive < 2 && capsuleQueue.length) {
            const { appid, resolve } = capsuleQueue.shift();
            capsuleActive++;
            fetch(`/api/appdetails?appids=${appid}&filters=basic`, { credentials: 'same-origin' })
                .then((r) => (r.ok ? r.json() : null))
                .then((j) => {
                    const d = j && j[appid] && j[appid].data;
                    const url = (d && (d.capsule_imagev5 || d.capsule_image || d.header_image)) || '';
                    capsuleCache[appid] = { url, t: Date.now() };
                    GM_setValue(CAPSULE_KEY, capsuleCache);
                    resolve(url);
                })
                .catch(() => resolve('')) // not cached: a network blip shouldn't stick for 30 days
                .finally(() => { capsuleActive--; capsuleWaiters.delete(appid); pumpCapsules(); });
        }
    }
    // Plain URL first; on a 404 swap in the resolved one, or hide the image if there is none.
    function setCapsule(img, appid) {
        img.addEventListener('error', function onErr() {
            img.removeEventListener('error', onErr);
            resolveCapsule(appid).then((url) => {
                if (url) img.src = url;
                else img.style.visibility = 'hidden';
            });
            img.addEventListener('error', () => { img.style.visibility = 'hidden'; }, { once: true });
        });
        img.src = capsuleUrl(appid);
    }

    function addRowImages() {
        document.querySelectorAll('#reviews_container > label').forEach((row) => {
            const h3 = row.querySelector('.desc h3');
            const box = row.querySelector('input[name="apps"]');
            if (!h3 || !box || h3.querySelector('.sct-cap')) return;
            const thumb = h3.querySelector('img');
            const cap = document.createElement('span');
            cap.className = 'sct-cap';
            const img = document.createElement('img');
            img.className = 'sct-cap-img';
            img.alt = '';
            img.loading = 'lazy';
            setCapsule(img, box.value);
            cap.appendChild(img);
            if (thumb) cap.appendChild(thumb); // the rating stays as a badge on the image
            h3.insertBefore(cap, h3.firstChild);
        });
    }

    // ---------- Review form: type icons, character ring, multi-product, queue ----------

    function addTypeIcons(form) {
        form.querySelectorAll('input[name="recommendation_state"]').forEach((radio) => {
            const file = TYPE_ICONS[radio.value];
            if (!file || (radio.nextElementSibling && radio.nextElementSibling.classList.contains('sct-type-ico'))) return;
            const img = document.createElement('img');
            img.className = 'sct-type-ico';
            img.src = ICON_BASE + file;
            img.alt = '';
            radio.insertAdjacentElement('afterend', img);
        });
    }

    const blurbLimit = (ta) => parseInt(ta.getAttribute('maxlength'), 10) || BLURB_FALLBACK_MAX;

    function addCharacterRing(form) {
        const ta = form.querySelector('textarea[name="blurb"]');
        const steamLabel = form.querySelector('#review_len');
        if (!ta || !steamLabel || ta.dataset.sctRing) return;
        ta.dataset.sctRing = '1';

        const R = 7;
        const C = 2 * Math.PI * R;
        const row = document.createElement('div');
        row.className = 'sct-count-row sct-ready';
        row.innerHTML = `<svg class="sct-ring" viewBox="0 0 18 18" aria-hidden="true"><circle class="sct-ring-track" cx="9" cy="9" r="${R}"/><circle class="sct-ring-bar" cx="9" cy="9" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><span class="sct-count" aria-live="polite"></span>`;
        steamLabel.before(row);
        row.appendChild(steamLabel);
        const bar = row.querySelector('.sct-ring-bar');
        const count = row.querySelector('.sct-count');

        // Text past the limit gets a red mark in a copy of the text laid under the (transparent) textarea.
        const wrap = document.createElement('div');
        wrap.className = 'sct-ta-wrap';
        ta.before(wrap);
        const mirror = document.createElement('div');
        mirror.className = 'sct-ta-mirror';
        wrap.append(mirror, ta);
        const cs = getComputedStyle(ta);
        ['font', 'padding', 'borderWidth', 'borderStyle', 'lineHeight', 'letterSpacing', 'boxSizing', 'textIndent', 'wordSpacing']
            .forEach((p) => { mirror.style[p] = cs[p]; });
        ta.style.position = 'relative';

        function update() {
            const max = blurbLimit(ta);
            const len = ta.value.length;
            const left = max - len;
            bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(len / max, 1))));
            row.classList.toggle('sct-warn', left >= 0 && left <= 20);
            row.classList.toggle('sct-over', left < 0);
            wrap.classList.toggle('sct-over', left < 0);
            count.textContent = left < 0
                ? `${-left} over the ${max} limit`
                : `${left} character${left === 1 ? '' : 's'} left`;
            if (left < 0) {
                mirror.textContent = ta.value.slice(0, max);
                const mark = document.createElement('mark');
                mark.textContent = ta.value.slice(max);
                mirror.appendChild(mark);
                mirror.scrollTop = ta.scrollTop;
                // The mirror's backing colour shows through the now transparent textarea.
                mirror.style.background = cs.backgroundColor;
                ta.style.background = 'transparent';
            } else {
                ta.style.background = '';
            }
        }
        ['input', 'keyup', 'change'].forEach((ev) => ta.addEventListener(ev, update));
        ta.addEventListener('scroll', () => { mirror.scrollTop = ta.scrollTop; });
        update();
    }

    // Products picked with the + buttons, reviewed with the same text as the main product.
    const extras = new Map(); // appid -> { appid, name, image }

    function suggestionInfo(item) {
        // Read once and kept on the row: a broken thumb gets swapped for a URL that may not hold the id.
        if (!item.dataset.sctAppid) {
            const img = item.querySelector('img');
            const m = img && (img.getAttribute('src') || '').match(/\/apps\/(\d+)\//);
            if (!m) return null;
            item.dataset.sctAppid = m[1];
        }
        const appid = item.dataset.sctAppid;
        const label = item.querySelector('span');
        return { appid, name: (label || item).textContent.trim(), image: capsuleUrl(appid) };
    }

    function setupMulti(form) {
        const nameInput = form.querySelector('#app_suggest');
        const idInput = form.querySelector('#app_suggest_id');
        const recent = form.querySelector('.recent_games');
        if (!nameInput || !idInput || form.querySelector('.sct-picks')) return;

        const picks = document.createElement('div');
        picks.className = 'sct-picks';
        picks.hidden = true;
        picks.innerHTML = '<div class="sct-picks-head">Also post this review for:</div><div class="sct-picks-list"></div>';
        (recent || nameInput).insertAdjacentElement('afterend', picks);
        const list = picks.querySelector('.sct-picks-list');

        function renderPicks() {
            list.innerHTML = '';
            extras.forEach((p) => {
                const chip = document.createElement('span');
                chip.className = 'sct-chip';
                const img = document.createElement('img');
                img.alt = '';
                setCapsule(img, p.appid);
                const name = document.createElement('span');
                name.textContent = p.name;
                name.title = p.name;
                const x = document.createElement('button');
                x.type = 'button';
                x.textContent = '×';
                x.setAttribute('aria-label', 'Remove ' + p.name);
                // The whole chip removes, not only the ×; the × stays as the keyboard target.
                chip.title = 'Remove ' + p.name;
                chip.addEventListener('mousedown', (e) => e.preventDefault()); // keep the search box focused, so an open list stays open
                chip.addEventListener('click', (e) => {
                    e.preventDefault();
                    extras.delete(p.appid);
                    renderPicks();
                    syncAddButtons();
                });
                chip.append(img, name);
                if (curatedApps().has(p.appid)) {
                    chip.classList.add('sct-chip-warn');
                    const warn = document.createElement('em');
                    warn.textContent = 'has a review';
                    warn.title = 'Posting replaces your existing review for this product';
                    chip.appendChild(warn);
                }
                chip.appendChild(x);
                list.appendChild(chip);
            });
            picks.hidden = extras.size === 0;
        }

        function toggleExtra(info, forceOn) {
            const has = extras.has(info.appid);
            if (has && forceOn) return;
            if (has) extras.delete(info.appid);
            else extras.set(info.appid, info);
            renderPicks();
            syncAddButtons();
        }

        function syncAddButtons() {
            document.querySelectorAll('.with_capsules .suggestion_item .sct-add').forEach((b) => {
                const pressed = extras.has(b.dataset.appid);
                // The mark is CSS content: Steam copies the row's text into the search box on pick.
                if (b.getAttribute('aria-pressed') !== String(pressed)) b.setAttribute('aria-pressed', String(pressed));
                const isMain = !!idInput.value && b.dataset.appid === idInput.value;
                if (b.disabled !== isMain) {
                    b.disabled = isMain;
                    b.classList.toggle('sct-main', isMain);
                }
            });
            updateAddAll();
        }

        // "Add all" button sitting at the right end of the product search box.
        const addAll = document.createElement('button');
        addAll.type = 'button';
        addAll.className = 'sct-add-all';
        addAll.textContent = 'Add all results';
        const holder = nameInput.parentElement;
        if (getComputedStyle(holder).position === 'static') holder.style.position = 'relative';
        holder.appendChild(addAll);
        function placeAddAll() {
            const top = Math.round(nameInput.offsetTop + (nameInput.offsetHeight - addAll.offsetHeight) / 2) + 'px';
            const left = Math.round(nameInput.offsetLeft + nameInput.offsetWidth - addAll.offsetWidth - 8) + 'px';
            if (addAll.style.top !== top) addAll.style.top = top;
            if (addAll.style.left !== left) addAll.style.left = left;
        }
        addAll.addEventListener('mousedown', (e) => e.preventDefault()); // keep the search box focused
        addAll.addEventListener('click', (e) => {
            e.preventDefault();
            currentSuggestions().forEach((info) => {
                if (info.appid !== idInput.value) toggleExtra(info, true);
            });
        });

        function currentSuggestions() {
            const popup = form.querySelector('.with_capsules');
            if (!popup || getComputedStyle(popup).display === 'none') return [];
            return [...popup.querySelectorAll('.suggestion_item')].map(suggestionInfo).filter(Boolean);
        }

        // Only while the open list has a row that is neither the main product nor already picked.
        function updateAddAll() {
            const left = currentSuggestions().some((info) => info.appid !== idInput.value && !extras.has(info.appid));
            addAll.classList.toggle('sct-visible', left);
            if (left) placeAddAll();
        }

        function decorateSuggestions() {
            const popup = form.querySelector('.with_capsules');
            if (!popup) { updateAddAll(); return; }
            popup.querySelectorAll('.suggestion_item').forEach((item) => {
                if (item.querySelector('.sct-add')) return;
                const info = suggestionInfo(item);
                if (!info) return;
                item.classList.add('sct-has-add');
                // Steam's own list shows a broken image for apps with hashed image paths.
                const thumb = item.querySelector('img');
                const fixThumb = () => resolveCapsule(info.appid).then((url) => { if (url) thumb.src = url; });
                if (thumb.complete && !thumb.naturalWidth) fixThumb();
                else thumb.addEventListener('error', fixThumb, { once: true });
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'sct-add';
                b.dataset.appid = info.appid;
                b.title = 'Also review ' + info.name;
                b.setAttribute('aria-label', 'Also review ' + info.name);
                // Steam picks the row on click and closes the list on blur: stop both.
                b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
                b.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleExtra(info);
                });
                item.appendChild(b);
            });
            syncAddButtons();
        }

        new MutationObserver(decorateSuggestions).observe(form, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
        decorateSuggestions();

        // Steam's pick handler hides the list and forgets it until the text changes, so the main product
        // had to be picked last. Show the same rows again so picking can go on in any order.
        form.addEventListener('click', (e) => {
            const row = e.target.closest('.with_capsules .suggestion_item');
            if (!row || e.target.closest('.sct-add') || !on('multi')) return;
            setTimeout(() => {
                const popup = form.querySelector('.with_capsules');
                if (!popup || !popup.querySelector('.suggestion_item')) return;
                if (pageWindow.$J) pageWindow.$J(popup).stop(true, true); // end Steam's fade-out first
                popup.style.display = 'block';
                popup.style.opacity = '';
                nameInput.focus(); // Steam's blur handler closes it again on a click elsewhere
                syncAddButtons();
            }, 0);
        });

        // The main product can't also be an extra.
        let lastMain = idInput.value;
        setInterval(() => {
            if (idInput.value === lastMain) return;
            lastMain = idInput.value;
            if (extras.has(idInput.value)) {
                extras.delete(idInput.value);
                renderPicks();
            }
            syncAddButtons();
        }, 300);
    }

    // ---------- Product search fix ----------

    // Since Dec 2026 Steam's product search answers [] unless the language is sent as "l"; Steam's page
    // still sends it as "language". Runs as page code (see init), so it can't use anything from this script.
    function fixProductSearch() {
        function patch(e) {
            const $ = window.$J;
            if (!e.target || e.target.id !== 'app_suggest' || !$?.ajax || $.ajax.sctFixed) return;
            const ajax = $.ajax;
            $.ajax = function (opts) {
                if (!opts || !/\/ajaxappsearchsuggest\/$/.test(opts.url || '')) return ajax.apply(this, arguments);
                const data = { l: opts.data.language, ...opts.data };
                const req = ajax.call(this, { ...opts, data });
                if (!data.term) return req;
                // Backup: the normal store search.
                const storeSearch = () => ajax.call($, {
                    url: location.origin + '/search/suggest',
                    data: { term: data.term, f: 'json', cc: data.cc, l: data.l, realm: 1 },
                    dataType: 'json',
                // Bundle and package ids are not app ids.
                }).then((list) => (list || []).filter((a) => a.type !== 'bundle' && a.type !== 'sub'));
                return req.then((list) => (list && list.length ? list : storeSearch()), storeSearch);
            };
            $.ajax.sctFixed = true;
        }
        // On use, not at load: Steam's jQuery may arrive late or be loaded again.
        ['focusin', 'keydown'].forEach((type) => document.addEventListener(type, patch, true));
    }

    // ---------- Post queue ----------

    function readForm(form) {
        const val = (name) => {
            const els = form.querySelectorAll(`[name="${name}"]`);
            for (const el of els) {
                if (el.type === 'radio' || el.type === 'checkbox') { if (el.checked) return el.value; } else return el.value;
            }
            return undefined;
        };
        return {
            blurb: val('blurb') || '',
            link_url: val('link_url') || '',
            recommendation_state: val('recommendation_state'),
            received_compensation: val('received_compensation'),
            received_for_free: val('received_for_free'),
        };
    }

    function sessionId() {
        const m = document.cookie.match(/(?:^|;\s*)sessionid=([^;]+)/);
        return m ? decodeURIComponent(m[1]) : null;
    }

    // Same request Steam's own "Post review" button sends (CreateReview in curator_admin.js).
    async function postReview(base, job) {
        const body = new URLSearchParams();
        ['appid', 'blurb', 'link_url', 'recommendation_state', 'received_compensation', 'received_for_free'].forEach((k) => {
            if (job[k] !== undefined) body.set(k, job[k]);
        });
        body.set('sessionid', sessionId() || '');
        const r = await fetch(base + 'ajaxcreatereview/', { method: 'POST', credentials: 'same-origin', body });
        let data = null;
        try { data = await r.json(); } catch (e) { /* not JSON */ }
        if (!r.ok || !data || data.success !== 1) {
            throw new Error(data && data.success !== undefined ? `Steam error ${data.success}` : `HTTP ${r.status}`);
        }
    }

    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    let queueRunning = false;

    function queueBox(anchor) {
        let box = document.querySelector('.sct-queue');
        if (!box) {
            box = document.createElement('div');
            box.className = 'sct-queue';
            box.setAttribute('role', 'status');
            anchor.insertAdjacentElement('beforebegin', box);
        }
        return box;
    }

    function renderQueueBox(box, message, buttons, isError) {
        box.innerHTML = '';
        const msg = document.createElement('div');
        msg.className = 'sct-queue-msg' + (isError ? ' sct-error' : '');
        msg.textContent = message;
        box.appendChild(msg);
        buttons.forEach(([label, fn]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'sct-link';
            b.textContent = label;
            b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
            box.appendChild(b);
        });
    }

    async function runQueue(anchor) {
        if (queueRunning) return;
        queueRunning = true;
        const box = queueBox(anchor);
        let cancelled = false;
        const cancel = () => { cancelled = true; };
        try {
            for (;;) {
                const q = GM_getValue(QUEUE_KEY, null);
                if (!q || !q.jobs.length) break;
                const job = q.jobs[0];
                const done = q.total - q.jobs.length;
                renderQueueBox(box, `Posting ${done + 1} of ${q.total}: ${job.name}…`, [['Cancel', cancel]]);
                try {
                    await postReview(q.base, job);
                } catch (err) {
                    renderQueueBox(box, `Couldn't post ${job.name} (${err.message}). ${q.jobs.length} left in the queue.`,
                        [['Retry', () => runQueue(anchor)], ['Discard queue', () => { GM_setValue(QUEUE_KEY, null); box.remove(); }]], true);
                    return;
                }
                q.jobs.shift();
                GM_setValue(QUEUE_KEY, q.jobs.length ? q : null);
                if (!q.jobs.length) {
                    renderQueueBox(box, `Posted ${q.total} review${q.total === 1 ? '' : 's'}. Opening Manage Reviews…`, []);
                    await sleep(1200);
                    location.href = q.base + 'reviews_manage/';
                    return;
                }
                const wait = QUEUE_GAP_MIN_MS + Math.random() * (QUEUE_GAP_MAX_MS - QUEUE_GAP_MIN_MS);
                const until = Date.now() + wait;
                while (Date.now() < until && !cancelled) {
                    const s = Math.ceil((until - Date.now()) / 1000);
                    renderQueueBox(box, `Posted ${q.total - q.jobs.length} of ${q.total}. Next: ${q.jobs[0].name} in ${s} s`, [['Cancel', cancel]]);
                    await sleep(1000);
                }
                if (cancelled) {
                    renderQueueBox(box, `Stopped. ${q.jobs.length} review${q.jobs.length === 1 ? '' : 's'} not posted yet.`,
                        [['Resume', () => runQueue(anchor)], ['Discard queue', () => { GM_setValue(QUEUE_KEY, null); box.remove(); }]]);
                    return;
                }
            }
        } finally {
            queueRunning = false;
        }
    }

    function setupQueue(form) {
        const postBtn = form.querySelector('.post_review_ctn a') || document.querySelector('.post_review_ctn a');
        if (!postBtn || postBtn.dataset.sctQueue) return;
        postBtn.dataset.sctQueue = '1';
        const anchor = postBtn.closest('.post_review_ctn') || postBtn.parentElement;
        let confirmedReplace = false;

        // Capture on the parent runs before Steam's inline onclick, so a multi-product post never reaches it.
        anchor.addEventListener('click', (e) => {
            if (!postBtn.contains(e.target)) return;
            const ta = form.querySelector('textarea[name="blurb"]');
            if (on('counter') && ta && ta.value.length > blurbLimit(ta)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                renderQueueBox(queueBox(anchor), `Your review is ${ta.value.length - blurbLimit(ta)} characters over the limit. Shorten it before posting.`, [], true);
                ta.focus();
                return;
            }
            if (!on('multi') || extras.size === 0) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const box = queueBox(anchor);
            const idInput = form.querySelector('#app_suggest_id');
            const nameInput = form.querySelector('#app_suggest');
            const base = adminBase();
            if (!idInput || !idInput.value) {
                renderQueueBox(box, 'Pick the main product first, then post.', [], true);
                return;
            }
            if (queueRunning || GM_getValue(QUEUE_KEY, null)) {
                renderQueueBox(box, 'A queue is already waiting. Resume or discard it first.', [['Resume', () => runQueue(anchor)], ['Discard queue', () => { GM_setValue(QUEUE_KEY, null); box.remove(); }]], true);
                return;
            }
            const replacing = [...extras.values()].filter((p) => curatedApps().has(p.appid));
            if (replacing.length && !confirmedReplace) {
                renderQueueBox(box, `${replacing.map((p) => p.name).join(', ')} already ${replacing.length === 1 ? 'has a review' : 'have reviews'}. Posting replaces ${replacing.length === 1 ? 'it' : 'them'} with this one.`,
                    [['Replace and post', () => { confirmedReplace = true; postBtn.click(); }],
                     ['Cancel', () => box.remove()]], true);
                return;
            }
            confirmedReplace = false;
            const fields = readForm(form);
            const jobs = [{ appid: idInput.value, name: (nameInput && nameInput.value) || idInput.value, ...fields }]
                .concat([...extras.values()].map((p) => ({ appid: p.appid, name: p.name, ...fields })));
            GM_setValue(QUEUE_KEY, { base, total: jobs.length, jobs });
            extras.clear();
            runQueue(anchor);
        }, true);

        // A queue left by a reload or a closed tab: offer to carry on.
        const left = GM_getValue(QUEUE_KEY, null);
        if (left && left.jobs.length && !queueRunning) {
            renderQueueBox(queueBox(anchor), `${left.jobs.length} queued review${left.jobs.length === 1 ? '' : 's'} not posted yet (next: ${left.jobs[0].name}).`,
                [['Resume', () => runQueue(anchor)], ['Discard queue', () => { GM_setValue(QUEUE_KEY, null); document.querySelector('.sct-queue')?.remove(); }]]);
        }
    }

    function enhanceReviewForm(form) {
        addTypeIcons(form);
        addCharacterRing(form);
        setupMulti(form);
        setupQueue(form);
    }

    function scan() {
        buildSettings();
        buildEyeButton();
        applyHidden();
        updatePendingBadge(false);
        compactCuratorConnect();
        addRowImages();
        document.querySelectorAll('input[name="link_url"]').forEach(enhanceInput);
        document.querySelectorAll('form').forEach((form) => {
            if (form.querySelector('textarea[name="blurb"]')) enhanceReviewForm(form);
        });
    }

    function init() {
        injectStyles();
        applyFeatureClasses();
        // A script tag reaches the page's own jQuery even when the userscript manager isolates this script.
        const tag = document.createElement('script');
        tag.textContent = `(${fixProductSearch})();`;
        document.head.appendChild(tag).remove();
        scan();
    }

    init();

    // Steam swaps admin subpages in place; batch rescans to one per frame.
    let scanQueued = false;
    const observer = new MutationObserver(() => {
        if (scanQueued) return;
        scanQueued = true;
        requestAnimationFrame(() => { scanQueued = false; scan(); });
    });
    observer.observe(document.body, { childList: true, subtree: true });
})();
