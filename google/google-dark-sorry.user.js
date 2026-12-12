// ==UserScript==
// @name         Google - Dark Sorry Page
// @namespace    ceeprus
// @version      1.0.2
// @description  Black background for Google's "unusual traffic" reCAPTCHA page
// @author       ceeprus
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-google.png
// @homepage     https://github.com/ceeprus/userscript
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/google/google-dark-sorry.user.js
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/google/google-dark-sorry.user.js
// @supportURL   https://github.com/ceeprus/userscript/issues
// @match        *://*.google.com/sorry/*
// @match        *://*.youtube.com/sorry/*
// @include      /^https?:\/\/([^/]+\.)?google\.(com?\.)?[a-z]+\/sorry\//
// @grant        none
// @run-at       document-start
// @license      MIT
// ==/UserScript==

const css = `
html, body { background: #000 !important; color: #ddd !important; color-scheme: dark; }
a { color: #8ab4f8 !important; }
hr { border-color: #333 !important; background: #333 !important; color: #333 !important; }
/* the checkbox box lives in a cross-origin iframe, so it can only be inverted from outside */
iframe[title="reCAPTCHA"] { filter: invert(.9) hue-rotate(180deg); }
`;
const style = document.createElement('style');
style.textContent = css;
(document.head || document.documentElement).append(style);
