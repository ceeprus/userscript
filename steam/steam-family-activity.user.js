// ==UserScript==
// @name         Steam - Family Activity
// @namespace    https://github.com/ceeprus/userscript
// @version      1.1.2
// @description  Family mode for the Steam friend activity feed: show only your Steam Family and the friends you pick, or one person at a time, and hide the event types you don't want (wishlists, screenshots, new friends...). Older days load on their own until there is something to see. Family members are read from Steam once a day.
// @author       ceeprus
// @license      MIT
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-steamcommunity.png
// @match        https://steamcommunity.com/id/*/home*
// @match        https://steamcommunity.com/profiles/*/home*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// @homepageURL  https://github.com/ceeprus/userscript
// @supportURL   https://github.com/ceeprus/userscript/issues
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/steam/steam-family-activity.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/steam/steam-family-activity.user.js
// ==/UserScript==

(function () {
    'use strict';

    const feed = document.getElementById('blotter_content');
    if (!feed) return;

    const STATE_KEY = 'sfa:state', FAMILY_KEY = 'sfa:family', FAMILY_TTL = 24 * 3600e3;
    const ID_BASE = 76561197960265728n;                     // steamid64 - this = account id (data-miniprofile)
    const MAX_EMPTY_LOADS = 30;                             // older days pulled in a row with nothing to show, then ask
    const TYPES = [
        ['purchase', 'New games'],
        ['wishlist', 'Wishlist adds'],
        ['review', 'Reviews'],
        ['screenshot', 'Screenshots'],
        ['achievement', 'Achievements'],
        ['played', 'First time played'],
        ['friend', 'New friends'],
        ['group', 'Groups'],
        ['workshop', 'Workshop and favorites'],
        ['status', 'Status posts'],
        ['video', 'Videos'],
        ['other', 'Everything else'],
    ];

    const state = Object.assign({ on: false, picked: {}, hide: {} }, GM_getValue(STATE_KEY, {}));
    for (const [id, v] of Object.entries(state.picked)) if (typeof v === 'string') state.picked[id] = { name: v };   // 1.0 kept names only
    const save = () => GM_setValue(STATE_KEY, state);
    let family = GM_getValue(FAMILY_KEY, null);
    let familyError = false;
    let focus = null;                                       // one person's account id, this page view only

    const me = (() => {
        try { const s = JSON.parse(document.getElementById('application_config')?.dataset.userinfo || '{}').steamid; return /^\d{17}$/.test(s) ? s : null; }
        catch (e) { return null; }
    })();
    const toAccount = sid => String(BigInt(sid) - ID_BASE);
    const toSid = acc => String(BigInt(acc) + ID_BASE);

    // ---- Family members: the community /um/ service takes the sign-in cookie. Protobuf in and out.
    function pbRead(b) {
        let i = 0;
        const out = [], v = () => { let r = 0n, s = 0n, x; do { x = b[i++]; r |= BigInt(x & 127) << s; s += 7n; } while (x & 128 && i < b.length); return r; };
        while (i < b.length) {
            const k = Number(v()), f = k >> 3, t = k & 7;
            let val;
            if (t === 0) val = v();
            else if (t === 1) { val = 0n; for (let j = 7; j >= 0; j--) val = (val << 8n) | BigInt(b[i + j]); i += 8; }
            else if (t === 2) { const n = Number(v()); val = b.subarray(i, i + n); i += n; }
            else if (t === 5) { val = null; i += 4; }
            else throw new Error('protobuf wire type ' + t);
            if (i > b.length) throw new Error('protobuf cut short');
            out.push([f, val]);
        }
        return out;
    }
    const pbVarint = n => { n = BigInt(n); const o = []; do { let x = Number(n & 127n); n >>= 7n; if (n) x |= 128; o.push(x); } while (n); return o; };

    // GetFamilyGroupForUser with the group included: field 8 = group, its field 2 = members, member field 1 = steamid.
    async function readFamily() {
        const body = [8, ...pbVarint(me), 16, 1];
        const r = await fetch('/um/FamilyGroups/GetFamilyGroupForUser/?input_protobuf_encoded=' + encodeURIComponent(btoa(String.fromCharCode(...body))), { credentials: 'include' });
        if (!r.ok || r.headers.get('x-eresult') !== '1') throw new Error(`family read: ${r.status} eresult ${r.headers.get('x-eresult')}`);
        const group = pbRead(new Uint8Array(await r.arrayBuffer())).find(([f, v]) => f === 8 && v instanceof Uint8Array)?.[1];
        return group ? pbRead(group).filter(([f, v]) => f === 2 && v instanceof Uint8Array)
            .map(([, m]) => pbRead(m).find(([f]) => f === 1)?.[1]).filter(v => v != null).map(v => String(v - ID_BASE)) : [];
    }
    function loadFamily(force) {
        if (!me) return Promise.resolve();
        if (!force && family?.me === me && family.people && Date.now() - family.at < FAMILY_TTL) return Promise.resolve();
        return readFamily().then(async ids => {
            const people = {};
            for (const id of ids) {
                const p = await profileXml('/profiles/' + toSid(id)).catch(() => null);
                people[id] = { name: p?.name || '', avatar: p?.avatar || '' };
            }
            family = { me, at: Date.now(), ids, people };
            familyError = false;
            GM_setValue(FAMILY_KEY, family);
        }, e => { familyError = true; console.warn('[FamilyActivity] could not read the Steam Family', e); });
    }
    const familyIds = () => (family?.me === me ? family.ids : []);

    // Accepts a profile link, a custom URL name, or a SteamID64. The profile's XML gives the id, name and avatar.
    async function resolveProfile(raw) {
        const s = raw.trim();
        let m = s.match(/(?:\/profiles\/)?(7656119\d{10})/);
        const path = m ? `/profiles/${m[1]}` : (m = s.match(/\/id\/([\w-]+)/)) ? `/id/${m[1]}` : /^[\w-]{2,32}$/.test(s) ? `/id/${s}` : null;
        if (!path) throw new Error('That does not look like a Steam profile.');
        const p = await profileXml(path);
        if (!p) throw new Error('No Steam profile found for that.');
        return { id: toAccount(p.sid), name: p.name, avatar: p.avatar };
    }
    async function profileXml(path) {
        const r = await fetch(path + '/?xml=1', { credentials: 'include' });
        const xml = new DOMParser().parseFromString(await r.text(), 'text/xml');
        const sid = xml.querySelector('steamID64')?.textContent.trim();
        if (!sid || !/^\d{17}$/.test(sid)) return null;
        const avatar = xml.querySelector('avatarMedium')?.textContent.trim() || '';
        return { sid, name: xml.querySelector('steamID')?.textContent.trim() || sid, avatar: /^https:\/\//.test(avatar) ? avatar : '' };
    }

    // ---- Feed entries. A daily rollup holds one person per line; every other block is one entry.
    function units() {
        const out = [];
        for (const block of feed.querySelectorAll('.blotter_block')) {
            const lines = block.querySelectorAll('.blotter_daily_rollup_line');
            if (lines.length) lines.forEach(l => out.push(l));
            else out.push(block);
        }
        return out;
    }
    // shortcut: rollup lines are told apart by their English text, other Steam languages fall to 'other'.
    function typeOf(u) {
        if (u.classList.contains('blotter_daily_rollup_line')) {
            const t = u.textContent;
            if (/wishlist/i.test(t)) return 'wishlist';
            if (/now friends|friends with/i.test(t)) return 'friend';
            if (/for the first time/i.test(t)) return 'played';
            if (/achiev/i.test(t)) return 'achievement';
            if (/group/i.test(t)) return 'group';
            return 'other';
        }
        const has = s => u.querySelector(s);
        if (has('.blotter_gamepurchase')) return 'purchase';
        if (has('.blotter_recommendation')) return 'review';
        if (has('.blotter_screenshot')) return 'screenshot';
        if (has('.blotter_userstatus')) return 'status';     // before achievements: a status also carries blotter_userstats_game
        if (has('.blotter_userstats_game, .blotter_achievement')) return 'achievement';
        if (has('.blotter_workshopitempublished, .blotter_workshopitem')) return 'workshop';
        if (has('.blotter_group, [class*="blotter_group"]')) return 'group';
        if (has('.blotter_videopublished, [class*="blotter_video"]')) return 'video';
        return 'other';
    }
    // Account id of the person the entry is about: the first miniprofile link, else a steamid64 in an element id.
    function actorOf(u) {
        const a = u.querySelector('[data-miniprofile]');
        if (a) return a.dataset.miniprofile;
        for (const el of [u, ...u.querySelectorAll('[id]')]) {
            const m = el.id.match(/7656119\d{10}/);
            if (m) return toAccount(m[0]);
        }
        return null;
    }

    // ---- Filter pass
    let hiddenCount = 0, typeCounts = {};
    const meta = new WeakMap();                              // entry -> { actor, type }
    function apply() {
        const people = new Set([...familyIds(), ...Object.keys(state.picked)]);
        if (me) people.add(toAccount(me));
        hiddenCount = 0; typeCounts = {};
        for (const u of units()) {
            // Entries never change once loaded: worked out once, so each new day costs only its own entries.
            let m = meta.get(u);
            if (!m) { m = { actor: actorOf(u), type: typeOf(u) }; if (m.actor) meta.set(u, m); }   // not yet filled in: ask again next pass
            const { actor, type } = m;
            const byPerson = focus ? actor === focus : !state.on || (actor && people.has(actor));
            if (byPerson) typeCounts[type] = (typeCounts[type] || 0) + 1;
            const hide = !byPerson || !!state.hide[type];
            u.classList.toggle('sfa_hidden', hide);
            if (hide) hiddenCount++;
        }
        // A rollup block, then a day, goes away once nothing in it is left.
        for (const block of feed.querySelectorAll('.blotter_block')) {
            const lines = block.querySelectorAll('.blotter_daily_rollup_line');
            if (lines.length) block.classList.toggle('sfa_hidden', [...lines].every(l => l.classList.contains('sfa_hidden')));
        }
        for (const day of feed.querySelectorAll('.blotter_day')) {
            day.classList.toggle('sfa_hidden', !day.querySelector('.blotter_block:not(.sfa_hidden)'));
        }
        drawBar();
        if (panel) drawCounts();
        loadMoreIfShort();
    }

    // ---- Older days. Steam loads the next day when its throbber below the feed comes into view on a scroll.
    // A filtered feed is short and nobody scrolls, so send the scroll ourselves until the screen has
    // something on it, Steam runs out, or MAX_EMPTY_LOADS days in a row brought nothing to show.
    let emptyLoads = 0, waiting = null, lastVisible = 0, endReached = false;
    const visibleCount = () => feed.querySelectorAll('.blotter_block:not(.sfa_hidden)').length;
    function loadMoreIfShort() {
        const vis = visibleCount();
        if (vis > lastVisible) emptyLoads = 0;
        lastVisible = vis;
        const short = feed.getBoundingClientRect().bottom < innerHeight + 400;
        if (!hiddenCount || !short || endReached || emptyLoads >= MAX_EMPTY_LOADS) { clearTimeout(waiting); waiting = null; drawFoot(); return; }
        if (waiting) return;                                // a load is on its way; its new day calls apply again
        emptyLoads++;
        const days = feed.querySelectorAll('.blotter_day').length;
        drawFoot('loading');
        setTimeout(() => window.dispatchEvent(new Event('scroll')), 150);
        waiting = setTimeout(() => {                         // nothing came: Steam has no older days
            waiting = null;
            if (feed.querySelectorAll('.blotter_day').length === days) endReached = true;
            apply();
        }, 6000);
    }
    let applyFrame = 0, scrollFrame = 0;                     // one pass per frame, however many batches or scroll events
    new MutationObserver(muts => {
        if (!muts.some(m => [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches('.blotter_day, .blotter_block') || n.querySelector?.('.blotter_block'))))) return;
        clearTimeout(waiting); waiting = null;
        if (!applyFrame) applyFrame = requestAnimationFrame(() => { applyFrame = 0; apply(); });
    }).observe(feed, { childList: true, subtree: true });
    window.addEventListener('scroll', e => {
        if (e.isTrusted && !waiting && !scrollFrame) scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; if (!waiting) loadMoreIfShort(); });
    }, { passive: true });

    // ---- Look: Steam's own colours, one accent (#66c0f4) for what is on.
    const css = document.createElement('style');
    css.textContent = `
        .sfa_hidden { display: none !important; }
        .sfa_bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 0 0 12px; padding: 8px 10px;
            background: rgba(0,0,0,.25); border-radius: 3px; color: #c6d4df; font-size: 13px; }
        .sfa_switch { display: inline-flex; align-items: center; gap: 8px; background: none; border: 0; padding: 4px 2px; color: inherit; font: inherit; cursor: pointer; }
        .sfa_track { position: relative; width: 34px; height: 18px; border-radius: 9px; background: #3d4450; flex: none; transition: background-color 160ms ease; }
        .sfa_track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #c6d4df; }
        .sfa_switch[aria-checked="true"] .sfa_track { background: #1a9fff; }
        .sfa_switch[aria-checked="true"] .sfa_track::after { transform: translateX(16px); background: #fff; }
        .sfa_switch[aria-checked="true"] { color: #fff; }
        @media (prefers-reduced-motion: no-preference) { .sfa_track::after { transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1); } }
        .sfa_people { display: flex; gap: 4px; flex-wrap: wrap; }
        .sfa_face { position: relative; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 3px; background: #2a3542 center / cover; cursor: pointer;
            color: #c6d4df; font: 12px/32px Arial, sans-serif; text-align: center; overflow: hidden; }
        .sfa_face[aria-pressed="true"] { box-shadow: 0 0 0 2px #66c0f4; }
        .sfa_people.sfa_focused .sfa_face[aria-pressed="false"] { opacity: .45; }
        .sfa_gap { flex: 1; }
        .sfa_count { color: #8f98a0; font-variant-numeric: tabular-nums; }
        .sfa_btn { background: rgba(103,193,245,.12); border: 0; border-radius: 2px; padding: 5px 10px; min-height: 28px; color: #66c0f4; font: inherit; cursor: pointer; }
        .sfa_btn:disabled { color: #8f98a0; background: rgba(255,255,255,.04); cursor: default; }
        .sfa_link { background: none; border: 0; padding: 4px 6px; min-height: 24px; color: #66c0f4; font: inherit; cursor: pointer; }
        @media (hover: hover) and (pointer: fine) {
            .sfa_btn:not(:disabled):hover { background: #66c0f4; color: #0e141b; }
            .sfa_link:hover { color: #fff; }
            .sfa_face:hover { opacity: 1 !important; }
        }
        .sfa_bar :focus-visible, .sfa_panel :focus-visible, .sfa_foot :focus-visible { outline: 2px solid #66c0f4; outline-offset: 2px; }
        .sfa_foot { display: flex; align-items: center; gap: 10px; padding: 18px 4px; color: #8f98a0; font-size: 13px; }
        .sfa_foot:empty { display: none; }
        .sfa_panel { position: absolute; z-index: 900; width: 340px; max-height: 70vh; overflow: auto; box-sizing: border-box; padding: 14px;
            background: #1b2838; border: 1px solid #3d4450; border-radius: 3px; box-shadow: 0 8px 24px rgba(0,0,0,.6);
            color: #c6d4df; font-size: 13px; text-align: left; transform-origin: top right; }
        @media (prefers-reduced-motion: no-preference) {
            .sfa_panel { animation: sfa_in 160ms cubic-bezier(0.22, 1, 0.36, 1); }
            @keyframes sfa_in { from { opacity: 0; transform: scale(0.96); } }
        }
        .sfa_panel h3 { margin: 0 0 8px; font-size: 12px; font-weight: normal; color: #8f98a0; text-transform: none; }
        .sfa_panel section + section { margin-top: 14px; padding-top: 12px; border-top: 1px solid #2a3542; }
        .sfa_chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .sfa_chip { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 3px 10px; border: 1px solid #3d4450; border-radius: 14px;
            background: none; color: #8f98a0; font: inherit; cursor: pointer; }
        .sfa_chip[aria-pressed="true"] { border-color: #66c0f4; background: rgba(102,192,244,.12); color: #fff; }
        .sfa_chip b { font-weight: normal; color: #8f98a0; font-variant-numeric: tabular-nums; }
        .sfa_row { display: flex; align-items: center; gap: 8px; min-height: 32px; }
        .sfa_row .sfa_face { flex: none; width: 24px; height: 24px; line-height: 24px; cursor: default; }
        .sfa_row span:not(.sfa_face) { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sfa_note { color: #8f98a0; font-size: 12px; margin: 4px 0; }
        .sfa_add { display: flex; gap: 6px; margin-top: 8px; }
        .sfa_add input { flex: 1; min-width: 0; background: #0e141b; border: 1px solid #3d4450; color: #c6d4df; padding: 6px 8px; border-radius: 2px; font: inherit; }
        .sfa_err { color: #e06c6c; font-size: 12px; min-height: 16px; margin-top: 4px; }
    `;
    document.head.appendChild(css);

    const el = (tag, props = {}, kids = []) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
    const face = (id, p, tag = 'button') => {
        const n = el(tag, { className: 'sfa_face', textContent: p?.avatar ? '' : (p?.name || '?').slice(0, 1).toUpperCase() });
        if (p?.avatar) n.style.backgroundImage = `url("${p.avatar}")`;
        if (tag === 'button') n.type = 'button';
        return n;
    };

    // ---- Bar above the feed: switch, the people in the list (click one to see only them), count, Filter.
    const bar = el('div', { className: 'sfa_bar' });
    const modeBtn = el('button', { type: 'button', className: 'sfa_switch' }, [el('span', { className: 'sfa_track' }), 'Family mode']);
    modeBtn.setAttribute('role', 'switch');
    modeBtn.addEventListener('click', () => { state.on = !state.on; save(); emptyLoads = 0; apply(); });
    const peopleBox = el('div', { className: 'sfa_people' });
    peopleBox.setAttribute('role', 'group'); peopleBox.setAttribute('aria-label', 'Show only one person');
    const count = el('span', { className: 'sfa_count' });
    count.setAttribute('aria-live', 'polite');
    const filterBtn = el('button', { type: 'button', className: 'sfa_btn', textContent: 'Filter' });
    filterBtn.setAttribute('aria-haspopup', 'dialog'); filterBtn.setAttribute('aria-expanded', 'false');
    filterBtn.addEventListener('click', () => (panel ? closePanel() : openPanel()));
    bar.append(modeBtn, peopleBox, el('span', { className: 'sfa_gap' }), count, filterBtn);
    feed.before(bar);

    const foot = el('div', { className: 'sfa_foot' });
    foot.setAttribute('role', 'status');
    feed.after(foot);

    function listPeople() {
        const out = [];
        const fam = family?.me === me ? family.people || {} : {};
        for (const id of familyIds()) if (!me || id !== toAccount(me)) out.push([id, fam[id]]);
        for (const [id, p] of Object.entries(state.picked)) if (!out.some(([x]) => x === id)) out.push([id, p]);
        return out;
    }
    let peopleKey = '';
    function drawBar() {
        modeBtn.setAttribute('aria-checked', String(state.on));
        const list = listPeople(), key = list.map(([id]) => id).join() + '|' + focus;
        if (key !== peopleKey) {                            // rebuilt only when the list or the focus changes
            peopleKey = key;
            peopleBox.textContent = '';
            peopleBox.classList.toggle('sfa_focused', !!focus);
            for (const [id, p] of list) {
                const b = face(id, p);
                const name = p?.name || `Account ${id}`;
                b.title = focus === id ? `Showing only ${name}. Click to show everyone again.` : `Show only ${name}`;
                b.setAttribute('aria-label', name);
                b.setAttribute('aria-pressed', String(focus === id));
                b.addEventListener('click', () => { focus = focus === id ? null : id; emptyLoads = 0; endReached = false; apply(); peopleBox.querySelector(`[aria-label="${CSS.escape(name)}"]`)?.focus(); });
                peopleBox.append(b);
            }
        }
        count.textContent = hiddenCount ? `${hiddenCount} hidden` : '';
    }
    let footKey = '';
    function drawFoot(mode) {
        const vis = hiddenCount ? visibleCount() : 0;
        // Redrawn only when it would read differently: on every scroll it rebuilt the button under the user's focus.
        const key = [hiddenCount > 0, mode, endReached, emptyLoads >= MAX_EMPTY_LOADS, vis > 0].join();
        if (key === footKey) return;
        footKey = key;
        foot.textContent = '';
        if (!hiddenCount) return;
        if (mode === 'loading') { foot.textContent = vis ? 'Loading older days...' : 'Looking through older days...'; return; }
        if (endReached) { foot.textContent = vis ? 'That is all the activity Steam keeps.' : 'Nothing from your list in all the activity Steam keeps.'; return; }
        if (emptyLoads >= MAX_EMPTY_LOADS) {
            const more = el('button', { type: 'button', className: 'sfa_btn', textContent: 'Keep looking' });
            more.addEventListener('click', () => { emptyLoads = 0; apply(); });
            foot.append(`Nothing new in the last ${MAX_EMPTY_LOADS} days loaded.`, more);
        }
    }

    // ---- Filter panel: event types, family, picked friends.
    let panel = null, chipCounts = {};
    function openPanel() {
        panel = el('div', { className: 'sfa_panel' });
        panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Friend activity filter');
        document.body.appendChild(panel);
        const r = filterBtn.getBoundingClientRect();
        panel.style.top = (r.bottom + scrollY + 6) + 'px';
        panel.style.left = Math.max(8, r.right + scrollX - 340) + 'px';
        filterBtn.setAttribute('aria-expanded', 'true');
        drawPanel();
        panel.querySelector('button')?.focus();
    }
    function closePanel(focusBack = true) {
        panel?.remove(); panel = null;
        filterBtn.setAttribute('aria-expanded', 'false');
        if (focusBack) filterBtn.focus();
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && panel) closePanel(); });
    document.addEventListener('pointerdown', e => { if (panel && !panel.contains(e.target) && !filterBtn.contains(e.target)) closePanel(false); });

    function drawCounts() {
        for (const [k, b] of Object.entries(chipCounts)) b.textContent = typeCounts[k] || 0;
    }
    function drawPanel() {
        if (!panel) return;
        panel.textContent = '';
        chipCounts = {};

        const chips = el('div', { className: 'sfa_chips' });
        for (const [k, label] of TYPES) {
            const n = el('b');
            const chip = el('button', { type: 'button', className: 'sfa_chip' }, [label, n]);
            chip.setAttribute('aria-pressed', String(!state.hide[k]));
            chip.addEventListener('click', () => {
                if (state.hide[k]) delete state.hide[k]; else state.hide[k] = true;
                chip.setAttribute('aria-pressed', String(!state.hide[k]));
                save(); emptyLoads = 0; apply();
            });
            chipCounts[k] = n;
            chips.append(chip);
        }
        panel.append(el('section', {}, [el('h3', { textContent: 'Show these events (count in the days loaded)' }), chips]));
        drawCounts();

        const when = family?.at ? `read ${Math.max(0, Math.round((Date.now() - family.at) / 3600e3))}h ago` : 'not read yet';
        const refresh = el('button', { type: 'button', className: 'sfa_link', textContent: 'Read again' });
        refresh.addEventListener('click', () => {
            refresh.disabled = true; refresh.textContent = 'Reading...';
            loadFamily(true).then(() => { drawPanel(); apply(); });
        });
        const fam = family?.me === me ? family.people || {} : {};
        const famRows = familyIds().filter(id => !me || id !== toAccount(me))
            .map(id => el('div', { className: 'sfa_row' }, [face(id, fam[id], 'span'), el('span', { textContent: fam[id]?.name || `Account ${id}` })]));
        const n = familyIds().length;
        const status = familyError ? `Could not read the family just now. Keeping the ${n} members from before.` : n ? `${n} members, ${when}` : when;
        panel.append(el('section', {}, [
            el('h3', { textContent: 'Steam Family' }),
            el('div', { className: 'sfa_row' }, [el('span', { textContent: status, title: status }), refresh]),
            ...(famRows.length ? famRows : [el('div', { className: 'sfa_note', textContent: me ? 'No family found. You may not be in one.' : 'Sign in to read your family.' })]),
        ]));

        const picked = el('section', {}, [el('h3', { textContent: 'Also show these friends' })]);
        const ids = Object.keys(state.picked);
        if (!ids.length) picked.append(el('div', { className: 'sfa_note', textContent: 'Add a friend by profile link, custom URL name or SteamID.' }));
        for (const id of ids) {
            const p = state.picked[id];
            const rm = el('button', { type: 'button', className: 'sfa_link', textContent: 'Remove' });
            rm.setAttribute('aria-label', `Remove ${p.name}`);
            rm.addEventListener('click', () => { delete state.picked[id]; if (focus === id) focus = null; save(); drawPanel(); apply(); panel?.querySelector('.sfa_add input')?.focus(); });
            picked.append(el('div', { className: 'sfa_row' }, [face(id, p, 'span'), el('span', { textContent: p.name || `Account ${id}` }), rm]));
        }
        const input = el('input', { type: 'text', placeholder: 'Profile link, URL name or SteamID' });
        input.setAttribute('aria-label', 'Friend to add');
        const add = el('button', { type: 'button', className: 'sfa_btn', textContent: 'Add' });
        const err = el('div', { className: 'sfa_err', role: 'status' });
        const go = async () => {
            if (!input.value.trim()) return;
            add.disabled = true; add.textContent = 'Adding...'; err.textContent = '';
            try {
                const { id, name, avatar } = await resolveProfile(input.value);
                state.picked[id] = { name, avatar }; save(); drawPanel(); apply();
                panel?.querySelector('.sfa_add input')?.focus();
            } catch (e) { err.textContent = e.message; add.disabled = false; add.textContent = 'Add'; }
        };
        add.addEventListener('click', go);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
        picked.append(el('div', { className: 'sfa_add' }, [input, add]), err);
        panel.append(picked);
    }

    apply();
    loadFamily().then(apply);
})();
