// ==UserScript==
// @name         MyDramaList - Send to Watch Together
// @namespace    https://github.com/ceeprus
// @version      1.0
// @description  Adds a "Send to Watch Together" button to MyDramaList drama lists and imports the whole list in one click
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-mydramalist.png
// @author       ceeprus
// @license      MIT
// @match        https://mydramalist.com/dramalist/*
// @match        https://ceeprus.github.io/site/projects/watch/*
// @match        http://localhost:8080/site/projects/watch/*
// @match        http://localhost:8090/site/projects/watch/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/mydramalist/watch-together-export.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/mydramalist/watch-together-export.user.js
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '1.0';
    const WATCH = 'https://ceeprus.github.io/site/projects/watch/#from=mdl';
    const NS = 'watch-mdl'; // postMessage type on the Watch Together page
    const KEY = 'watch-together-mdl'; // {at, msg} written by the MyDramaList tab, read by the Watch Together tab
    const FRESH_MS = 10 * 60 * 1000;
    const BTN_ID = 'mdl-watch-export';

    const text = el => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');

    function rowsOf(doc) {
        const rows = [];
        doc.querySelectorAll('table tbody tr').forEach(tr => {
            const a = tr.querySelector('a.title');
            if (!a) return;
            const cell = name => tr.querySelector('td[class*="' + name + '"]');
            const head = tr.closest('.box') && tr.closest('.box').querySelector('.box-header');
            const status = text(cell('status')) || (head ? head.textContent.trim().split(/\n/)[0].trim() : '');
            const href = a.getAttribute('href') || '';
            rows.push({
                title: a.getAttribute('title') || text(a),
                year: text(cell('year')),
                type: text(cell('type')),
                status,
                score: text(tr.querySelector('.score')) || null,
                id: href.replace(/^\/+/, '').split(/[?#]/)[0] || null
            });
        });
        return rows;
    }

    function userOf() {
        const m = /^\/dramalist\/([^/?#]+)/.exec(location.pathname);
        return m ? decodeURIComponent(m[1]) : '';
    }

    function mount() {
        if (document.getElementById(BTN_ID)) return;
        const anchor = document.querySelector('table');
        if (!anchor) return;
        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.className = 'btn btn-primary';
        btn.style.cssText = 'margin:0 0 12px;';
        btn.textContent = 'Send to Watch Together';
        btn.addEventListener('click', () => {
            const rows = rowsOf(document);
            if (!rows.length) { btn.textContent = 'No dramas found on this page'; return; }
            GM_setValue(KEY, { at: Date.now(), msg: { app: NS, v: 1, user: userOf(), rows } });
            btn.textContent = 'Sent ' + rows.length + ' titles. Opening Watch Together…';
            window.open(WATCH, '_blank');
        });
        const box = anchor.closest('.box') || anchor.parentElement;
        box.parentElement.insertBefore(btn, box);
    }

    // Watch Together page: hand over a list saved by the MyDramaList tab when the page asks for it.
    function bridge() {
        let asked = false;
        const post = m => window.postMessage(Object.assign({ type: NS, from: 'script' }, m), location.origin);
        const give = v => {
            if (!asked || !v || !v.msg || !(Date.now() - v.at < FRESH_MS)) return;
            GM_deleteValue(KEY);
            post({ data: v.msg });
        };
        window.addEventListener('message', e => {
            const d = e.data;
            // e.target, not window: under the manager's wrapper `window` may not be the page's window object.
            if (e.source !== e.target || e.origin !== location.origin || !d || d.type !== NS || d.from || d.ask !== 'take') return;
            asked = true;
            give(GM_getValue(KEY));
        });
        if (typeof GM_addValueChangeListener === 'function') GM_addValueChangeListener(KEY, (name, old, v) => give(v));
        document.documentElement.dataset.watchMdl = VERSION;
        window.dispatchEvent(new CustomEvent('watch-mdl-ready', { detail: { version: VERSION } }));
    }

    if (location.hostname === 'mydramalist.com') mount();
    else bridge();
})();
