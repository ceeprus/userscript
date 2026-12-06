// ==UserScript==
// @name         Backloggd - Copy Review Link
// @namespace    https://github.com/ceeprus
// @version      1.5.2
// @description  Adds an icon-only "copy link" button next to the "Open review" button on Backloggd review cards
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-backloggd-64.png
// @author       ceeprus
// @license      MIT
// @match        *://*.backloggd.com/*
// @grant        none
// @run-at       document-idle
// @downloadURL  https://raw.githubusercontent.com/ceeprus/userscript/main/backloggd/copy-reviews.user.js
// @updateURL    https://raw.githubusercontent.com/ceeprus/userscript/main/backloggd/copy-reviews.user.js
// ==/UserScript==

(function () {
    'use strict';

    const STYLE_ID = 'bglg-copy-review-link-style';

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .copy-review-link-btn {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                height: 1.5em;
                min-width: 1.5em;
                padding: 0 0.45em;
                border-radius: 4px;
                cursor: pointer;
                text-decoration: none;
                line-height: 1;
                background-color: transparent;
                border: none;
                color: inherit;
                font: inherit;
                opacity: 0.75;
                transition: background-color 0.2s ease, opacity 0.2s ease, color 0.2s ease;
            }
            .copy-review-link-btn:hover {
                opacity: 1;
            }
            .copy-review-link-btn:focus-visible {
                opacity: 1;
                outline: 2px solid currentColor;
                outline-offset: 2px;
            }
            .copy-review-link-btn.copied {
                background-color: rgba(40, 200, 90, 0.5);
                opacity: 1;
                color: #fff;
            }
            .copy-review-link-btn .label {
                margin-left: 0.35em;
                font-size: 0.85em;
                white-space: nowrap;
            }
            .copy-review-link-btn:active {
                transform: scale(0.97);
            }
            .copy-review-link-btn.swap > * {
                animation: copy-review-swap 180ms cubic-bezier(0.22, 1, 0.36, 1);
            }
            @keyframes copy-review-swap {
                from { opacity: 0; transform: scale(0.8); filter: blur(3px); }
            }
            @media (prefers-reduced-motion: reduce) {
                .copy-review-link-btn:active { transform: none; }
                .copy-review-link-btn.swap > * { animation: none; }
            }
        `;
        document.head.appendChild(style);
    }

    function fallbackCopy(text) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
        } catch (err) {
            console.error('[Backloggd Copy Link] fallback copy failed', err);
        }
        document.body.removeChild(ta);
    }

    function createCopyButton(href) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'copy-review-link-btn';
        btn.title = 'Copy review link';
        btn.setAttribute('aria-label', 'Copy review link');
        btn.innerHTML = '<i class="fa-solid fa-link"></i>';

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();

            const fullUrl = new URL(href, location.origin).href;

            const showCopied = () => {
                btn.classList.add('copied', 'swap');
                btn.innerHTML = '<i class="fa-solid fa-check"></i><span class="label">Link copied</span>';
                clearTimeout(btn._resetTimer); // a second click restarts the 1.5 s instead of an older timer cutting it short
                btn._resetTimer = setTimeout(() => {
                    btn.classList.remove('copied');
                    btn.innerHTML = '<i class="fa-solid fa-link"></i>';
                }, 1500);
            };

            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(fullUrl).then(showCopied).catch(() => {
                    fallbackCopy(fullUrl);
                    showCopied();
                });
            } else {
                fallbackCopy(fullUrl);
                showCopied();
            }
        });

        return btn;
    }

    const handled = new WeakSet();

    function addCopyButtons() {
        document.querySelectorAll('a.open-review-link').forEach((link) => {
            const parentCol = link.closest('.col-auto');
            if (!parentCol || handled.has(parentCol)) return;

            const href = link.getAttribute('href');
            if (!href) return;
            handled.add(parentCol);

            // Turbo restores visited pages from cloned snapshots: our old buttons come back without their listeners.
            const stale = parentCol.nextElementSibling;
            if (stale && stale.querySelector('.copy-review-link-btn')) stale.remove();

            const wrapper = document.createElement('div');
            wrapper.className = 'col-auto my-auto pr-1';
            wrapper.appendChild(createCopyButton(href));

            parentCol.insertAdjacentElement('afterend', wrapper);
        });
    }

    function init() {
        injectStyles();
        addCopyButtons();
    }

    init();

    // Backloggd uses Turbo (Hotwire) for navigation
    document.addEventListener('turbo:load', init);
    document.addEventListener('turbo:render', init);
    document.addEventListener('turbo:frame-load', init);

    // Catch infinite-scroll / dynamically loaded review cards. Watch <html>, not <body>:
    // Turbo swaps the whole body on navigation, which would leave the observer on a dead node.
    const observer = new MutationObserver(() => addCopyButtons());
    observer.observe(document.documentElement, { childList: true, subtree: true });
})();
