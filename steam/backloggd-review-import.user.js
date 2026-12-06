// ==UserScript==
// @name         Steam Curator: Import Review Link from Backloggd
// @namespace    https://github.com/ceeprus
// @version      2.9.1
// @description  This script is now Steam Curator Tools. Shows a link to install it on Steam Curator admin pages.
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-steam-64.png
// @match        https://store.steampowered.com/curator/*/admin/*
// @grant        none
// @run-at       document-idle
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/steam/backloggd-review-import.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/steam/backloggd-review-import.user.js
// ==/UserScript==

(function () {
    'use strict';
    const NEW_URL = 'https://raw.githubusercontent.com/ceeprus/userscript/main/steam/steam-curator-tools.user.js';
    const box = document.createElement('div');
    box.style.cssText = 'margin:10px 0;padding:8px 12px;border:1px solid #2a475e;border-radius:4px;background:#16202d;color:#c6d4df;font-size:13px';
    box.append('Import Review Link from Backloggd is now Steam Curator Tools. ');
    const link = document.createElement('a');
    link.href = NEW_URL;
    link.textContent = 'Install Steam Curator Tools';
    link.style.color = '#67c1f5';
    box.append(link, ', then remove this script from your userscript manager.');
    const target = document.querySelector('#subpage_container') || document.body;
    target.insertBefore(box, target.firstChild);
})();
