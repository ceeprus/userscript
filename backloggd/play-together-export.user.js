// ==UserScript==
// @name         Backloggd - Export for Play Together
// @namespace    https://github.com/ceeprus
// @version      1.2
// @description  Sends a Backloggd profile's played, playing, backlog, wishlist and liked games to Play Together, or saves them as a JSON file
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-backloggd.png
// @author       ceeprus
// @license      MIT
// @match        *://*.backloggd.com/*
// @match        *://backloggd.com/*
// @match        https://ceeprus.github.io/site/projects/play/*
// @match        http://localhost:8080/site/projects/play/*
// @match        http://localhost:8090/site/projects/play/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @connect      backloggd.com
// @connect      www.backloggd.com
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/backloggd/play-together-export.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/backloggd/play-together-export.user.js
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '1.2';
    const ORIGIN = 'https://backloggd.com'; // www.backloggd.com 301s here
    const BTN_ID = 'bglg-play-export';
    const STATUSES = ['played', 'playing', 'backlog', 'wishlist'];
    const PAGE_DELAY = 1500; // ms between page requests
    const MAX_PAGES = 200; // per list, guards against a pager that never ends
    const MAX_RETRIES = 4;
    const NS = 'play-backloggd'; // postMessage type on the Play Together page
    const KEY = 'play-together-export'; // {at, msg} written by the Backloggd tab, read by the Play Together tab
    const WAIT = 'play-together-wait'; // time a Play Together tab started waiting for a Backloggd tab
    const WAIT_MS = 10 * 60 * 1000;

    // --- parsing (pure) ---
    // Anubis serves its challenge ("not a bot") and its block page ("Oh noes!") with status 200.
    const isBotPage = doc => /not a bot|oh noes/i.test(doc.title) || !!doc.querySelector('#anubis_challenge, #anubis_version');

    // One list page: cards in page order and whether a Next link with an href exists.
    function parseListPage(html, Parser) {
        const doc = new Parser().parseFromString(html, 'text/html');
        if (isBotPage(doc)) return { blocked: true, games: [], next: false };
        const games = [];
        for (const card of doc.querySelectorAll('.game-cover')) {
            const link = card.querySelector('a.cover-link') || card.querySelector('a[href^="/games/"]');
            const m = link && /^\/games\/([^/?#]+)/.exec(link.getAttribute('href') || '');
            if (!m) continue;
            const titleEl = card.querySelector('.game-text-centered');
            const img = card.querySelector('img[alt]');
            const title = ((titleEl && titleEl.textContent) || (img && img.getAttribute('alt')) || m[1]).trim();
            const r = card.getAttribute('data-rating');
            const rating = r !== null && /^\d+$/.test(r) && +r <= 10 ? +r : null;
            const meta = card.parentElement && card.parentElement.querySelector('.release-below');
            const y = meta && /(\d{4})\s*$/.exec(meta.textContent.trim());
            games.push({ slug: m[1], title, year: y ? +y[1] : null, rating });
        }
        return { blocked: false, games, next: !!doc.querySelector('nav.pagy a[aria-label="Next"][href]') };
    }

    // Signed-in user: the /u/<name>/ link in the same nav/menu as the Sign out link. Review links elsewhere on the page don't count.
    // shortcut: signed-in header markup is unverified live; a miss returns null and the page falls back to the Backloggd tab.
    function signedInUser(doc) {
        const out = doc.querySelector('a[href*="/users/sign_out"]');
        const top = out && out.closest('nav, header, .dropdown-menu, .navbar');
        for (let el = top && out.parentElement; el; el = el === top ? null : el.parentElement) {
            const a = el.querySelector('a[href^="/u/"]');
            const m = a && /^\/u\/([^/?#]+)/.exec(a.getAttribute('href'));
            if (m) return decodeURIComponent(m[1]);
        }
        return null;
    }

    // Lists in crawl order; the first list a slug appears in sets its status.
    function buildExport(user, lists, likedSlugs, now) {
        const liked = new Set(likedSlugs);
        const bySlug = new Map();
        for (const status of STATUSES) {
            for (const g of lists[status] || []) {
                const had = bySlug.get(g.slug);
                if (had) {
                    if (had.year === null) had.year = g.year;
                    if (had.rating === null) had.rating = g.rating;
                    continue;
                }
                bySlug.set(g.slug, { slug: g.slug, title: g.title, year: g.year, status, rating: g.rating, liked: liked.has(g.slug) });
            }
        }
        return { app: 'play-together-backloggd', v: 1, user, exported: now.toISOString(), games: [...bySlug.values()] };
    }
    // --- end parsing ---

    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const fail = (code, message) => Object.assign(new Error(message || code), { code });
    const BOT_MSG = 'Backloggd asked for a bot check. Reload the page and try again.';

    // Page getters, both resolve to {status, text, retryAfter}. Same-origin fetch on Backloggd, the manager's request elsewhere.
    const viaFetch = url => fetch(url, { credentials: 'same-origin' })
        .then(async r => ({ status: r.status, text: await r.text(), retryAfter: r.headers.get('retry-after') }), () => { throw fail('network'); });
    const viaGM = url => new Promise((resolve, reject) => GM_xmlhttpRequest({
        method: 'GET', url: ORIGIN + url, timeout: 30000,
        onload: r => resolve({ status: r.status, text: r.responseText || '', retryAfter: (/^retry-after:\s*(\d+)/im.exec(r.responseHeaders || '') || [])[1] }),
        onerror: () => reject(fail('network')), ontimeout: () => reject(fail('network')),
    }));

    async function getPage(url, say, get) {
        for (let tries = 0; ; tries++) {
            const res = await get(url);
            if (res.status === 429 && tries < MAX_RETRIES) {
                const wait = (+res.retryAfter || 10 * 2 ** tries) * 1000;
                say('Rate limited, waiting ' + Math.round(wait / 1000) + ' s');
                await sleep(wait);
                continue;
            }
            if (res.status === 404) throw Object.assign(fail('not-found', 'Backloggd has no profile at ' + url), { status: 404 });
            if (res.status < 200 || res.status > 299) throw Object.assign(fail(/anubis/i.test(res.text) ? 'bot-check' : 'network', 'Backloggd answered ' + res.status + ' for ' + url), { status: res.status });
            return res.text;
        }
    }

    async function crawlList(path, say, label, list, get, total) {
        const all = [], seen = new Set();
        for (let page = 1; page <= MAX_PAGES; page++) {
            say(label + ', page ' + page, { list, page, count: total + all.length });
            let html;
            try { html = await getPage(path + '?page=' + page, say, get); }
            catch (e) { if (page > 1 && (e.status === 404 || e.status === 500)) break; throw e; }
            const parsed = parseListPage(html, DOMParser);
            if (parsed.blocked) throw fail('bot-check', BOT_MSG);
            // Keep going past a missing Next link: stop only on a page with no new games, so a pager markup change cannot end the crawl at page 1.
            const fresh = parsed.games.filter(g => !seen.has(g.slug));
            fresh.forEach(g => seen.add(g.slug));
            all.push(...fresh);
            if (!fresh.length) break;
            await sleep(PAGE_DELAY);
        }
        await sleep(PAGE_DELAY);
        return all;
    }

    // say(text, {list, page, count}) gets one call per page; count is games read so far.
    async function crawlAll(user, say, get) {
        const base = '/u/' + encodeURIComponent(user);
        const lists = {};
        let total = 0;
        for (const s of STATUSES) {
            lists[s] = await crawlList(base + '/games/' + s + '/', say, s[0].toUpperCase() + s.slice(1), s, get, total);
            total += lists[s].length;
        }
        const liked = (await crawlList(base + '/likes/games/', say, 'Liked', 'likes', get, total)).map(g => g.slug);
        return buildExport(user, lists, liked, new Date());
    }

    async function exportUser(user, say) {
        const data = await crawlAll(user, say, viaFetch);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
        a.download = user + '-play-together.json';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        return data.games.length;
    }

    // Backloggd tab: hand the crawl to the waiting Play Together tab through the manager's storage.
    async function sendToPlay(user, say) {
        const store = msg => GM_setValue(KEY, { at: Date.now(), msg });
        try {
            const data = await crawlAll(user, (t, info) => { say(t); if (info) store(Object.assign({ action: 'progress' }, info)); }, viaFetch);
            store({ action: 'done', data });
            GM_deleteValue(WAIT);
            return data.games.length;
        } catch (e) {
            store({ action: 'error', code: e.code || 'network' });
            throw e;
        }
    }

    const STYLE =
        '#' + BTN_ID + '{position:fixed;right:16px;bottom:16px;z-index:9999;color-scheme:dark;' +
        'background:#16181c;color:#e6e6e6;border:1px solid #33373d;border-radius:8px;padding:8px 12px;' +
        'font:500 13px/1.3 system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 16px #0008;max-width:280px;' +
        'transition:background-color .15s ease-out,transform .1s ease-out}' +
        '#' + BTN_ID + ':hover:not(:disabled){background:#1f2228}' +
        '#' + BTN_ID + ':active:not(:disabled){transform:scale(.97)}' +
        '#' + BTN_ID + ':focus-visible{outline:2px solid #fc6399;outline-offset:2px}' +
        '#' + BTN_ID + ':disabled{cursor:progress;color:#b8bcc4}' +
        '@media (prefers-reduced-motion:reduce){#' + BTN_ID + '{transition:none}}';

    function errorText(e) {
        return e.code === 'bot-check' ? BOT_MSG : e.code === 'network' ? 'Offline or blocked. Try again' : e.message;
    }

    function mount() {
        document.getElementById(BTN_ID)?.remove(); // Turbo cache restores a clone without listeners
        const params = new URLSearchParams(location.search);
        const flagged = params.has('play-together');
        if (flagged) { // strip it so a second mount (turbo:load) can't start a second crawl
            params.delete('play-together');
            const q = params.toString();
            history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
        }
        const waiting = flagged || Date.now() - (+GM_getValue(WAIT, 0) || 0) < WAIT_MS;
        const m = /^\/u\/([^/]+)\//.exec(location.pathname + '/');
        const user = m ? decodeURIComponent(m[1]) : flagged ? signedInUser(document) : null;
        if (!user && !flagged) return;
        if (!document.getElementById(BTN_ID + '-style')) {
            const st = document.createElement('style');
            st.id = BTN_ID + '-style';
            st.textContent = STYLE;
            document.head.append(st);
        }
        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.setAttribute('aria-live', 'polite');
        document.body.append(btn);
        if (!user) {
            btn.disabled = true;
            btn.textContent = 'Sign in, open your profile, then press Send to Play Together';
            return;
        }
        btn.textContent = waiting ? 'Send to Play Together' : 'Export for Play Together';
        const run = async () => {
            btn.disabled = true;
            const say = t => { btn.textContent = t; };
            try {
                if (waiting) {
                    const n = await sendToPlay(user, say);
                    btn.textContent = 'Sent ' + n + ' games. You can close this tab';
                    setTimeout(() => window.close(), 1500);
                } else {
                    btn.textContent = 'Saved ' + await exportUser(user, say) + ' games';
                }
            } catch (e) {
                btn.textContent = errorText(e);
            }
            btn.disabled = false;
        };
        btn.addEventListener('click', run);
        if (flagged) run();
    }

    // Play Together page: answer whoami/import/watch requests posted by the page itself.
    function bridge() {
        const post = m => window.postMessage(Object.assign({ type: NS, from: 'script' }, m), location.origin);
        function watch(id) {
            const since = Date.now();
            let last = 0, over = false, poll = 0;
            GM_setValue(WAIT, since);
            const take = v => {
                if (over || !v || !v.msg || !(v.at >= since) || v.at <= last) return;
                last = v.at;
                post(Object.assign({}, v.msg, { id }));
                if (v.msg.action === 'progress') return;
                over = true;
                clearInterval(poll);
                GM_deleteValue(KEY);
                GM_deleteValue(WAIT);
            };
            if (typeof GM_addValueChangeListener === 'function') GM_addValueChangeListener(KEY, (name, old, v) => take(v));
            else poll = setInterval(() => take(GM_getValue(KEY)), 1000);
        }
        window.addEventListener('message', async e => {
            const d = e.data;
            // e.target, not window: under the manager's wrapper `window` may not be the page's window object.
            if (e.source !== e.target || e.origin !== location.origin || !d || d.type !== NS || d.from || typeof d.id !== 'string') return;
            if (d.action === 'whoami') {
                let user = null;
                try { user = signedInUser(new DOMParser().parseFromString(await getPage('/', () => {}, viaGM), 'text/html')); } catch (err) { user = null; }
                post({ action: 'whoami', id: d.id, user });
            } else if (d.action === 'import' && typeof d.user === 'string' && d.user.trim()) {
                try {
                    const data = await crawlAll(d.user.trim(), (t, info) => { if (info) post(Object.assign({ action: 'progress', id: d.id }, info)); }, viaGM);
                    post({ action: 'done', id: d.id, data });
                } catch (err) {
                    post({ action: 'error', id: d.id, code: err.code || 'network' });
                }
            } else if (d.action === 'watch') {
                watch(d.id);
            }
        });
        document.documentElement.dataset.playBackloggd = VERSION;
        window.dispatchEvent(new CustomEvent('play-backloggd-ready', { detail: { version: VERSION } }));
    }

    if (/(^|\.)backloggd\.com$/.test(location.hostname)) {
        document.addEventListener('turbo:load', mount);
        mount();
    } else {
        bridge();
    }
})();
