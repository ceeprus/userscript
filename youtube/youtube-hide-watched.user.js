// ==UserScript==
// @name         YouTube: Hide Watched Videos Plus
// @namespace    https://github.com/ceeprus
// @version      6.34
// @license      MIT
// @icon         https://raw.githubusercontent.com/ceeprus/userscript/main/assets/icon-youtube-64.png
// @description  Hides watched videos, Shorts, Mixes, playlists, members-only videos, and subscribed channels from your YouTube feeds.
// @author       Ev Haus
// @author       netjeff
// @author       actionless
// @author       ceeprus
// @match        http://*.youtube.com/*
// @match        http://youtube.com/*
// @match        https://*.youtube.com/*
// @match        https://youtube.com/*
// @noframes
// @require      https://cdn.jsdelivr.net/gh/sizzlemctwizzle/GM_config@06f2015c04db3aaab9717298394ca4f025802873/gm_config.js#sha256=c8f95a548ad83bcc8d82d5c17b1cc76f953ef831a00ff94514ed5b7b76f75d91
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @downloadURL https://raw.githubusercontent.com/ceeprus/userscript/main/youtube/youtube-hide-watched.user.js
// @updateURL https://raw.githubusercontent.com/ceeprus/userscript/main/youtube/youtube-hide-watched.user.js
// ==/UserScript==

// To submit bugs or submit revisions please see visit the repository at:
// https://github.com/ceeprus/youtube-hide-watched
// You can open new issues at:
// https://github.com/ceeprus/youtube-hide-watched/issues

const REGEX_CHANNEL = /.*\/(user|channel|c)\/.+\/videos/u;
const REGEX_USER = /.*\/@.*/u;
const REGEX_PLAYLIST_LISTING_PATH =
	/^\/feed\/(?:library|you)\/?$|\/(?:playlists|podcasts|courses|releases)\/?$/u;

// Subscription-list scraping patterns (see loadSubs and friends)
const REGEX_DATASYNC_ID = /"DATASYNC_ID":"([^"|]+)/;
const REGEX_DELEGATED_SESSION_ID = /"DELEGATED_SESSION_ID":"([^"]+)"/;
const REGEX_CONTINUATION_TOKEN = /"continuationCommand":\{"token":"([^"]+)"/;
const REGEX_SAPISID = /(?:^|;\s*)SAPISID=([^;]+)/;
const REGEX_SECURE_3PAPISID = /(?:^|;\s*)__Secure-3PAPISID=([^;]+)/;
const REGEX_INNERTUBE_API_KEY = /"INNERTUBE_API_KEY":"([^"]+)"/;
const REGEX_INNERTUBE_CLIENT_VERSION =
	/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/;
const REGEX_CLIENT_VERSION = /"clientVersion":"([^"]+)"/;
const REGEX_LEADING_SLASH = /^\//;
const REGEX_CHANNEL_ID_PATH = /^channel\/(UC[0-9A-Za-z_-]{22})/;
const REGEX_SESSION_INDEX = /"SESSION_INDEX":"(\d+)"/;

((_undefined) => {
	// Enable for debugging
	const DEBUG = false;

	// Needed to bypass YouTube's Trusted Types restrictions, ie.
	// Uncaught TypeError: Failed to set the 'innerHTML' property on 'Element': This document requires 'TrustedHTML' assignment.
	if (
		typeof trustedTypes !== 'undefined' &&
		trustedTypes.defaultPolicy === null
	) {
		const s = (s) => s;
		trustedTypes.createPolicy('default', {
			createHTML: s,
			createScript: s,
			createScriptURL: s,
		});
	}

	// GM_config setup
	const title = document.createElement('a');
	title.textContent = 'YouTube: Hide Watched Videos Plus Settings';
	title.href = 'https://github.com/ceeprus/youtube-hide-watched';
	title.target = '_blank';
	const gmc = new GM_config({
		events: {
			async save() {
				this.close();
				// Re-apply the tint strength immediately
				applySubbedTintSetting();
				// Honor the "refresh now" checkbox, then reset it
				if (this.get('SUBBED_FORCE_REFRESH')) {
					this.set('SUBBED_FORCE_REFRESH', false);
					this.write();
					await loadSubs(true);
				}
				await updateClassOnSubscribedItems();
				updateClassOnPlayablesShelves();
				reflowRichGrids();
			},
		},
		fields: {
			HIDDEN_THRESHOLD_PERCENT: {
				default: 10,
				label: 'Hide/Dim Videos Above Percent',
				max: 100,
				min: 0,
				type: 'int',
			},
			HIDE_PLAYABLES: {
				default: true,
				label: 'Hide the YouTube Playables (games) shelf',
				type: 'checkbox',
			},
			SUBBED_DIM_BRIGHTNESS: {
				default: 45,
				label: 'Subscribed Channels Tint Brightness % (lower = darker)',
				max: 100,
				min: 0,
				type: 'int',
			},
			SUBBED_FORCE_REFRESH: {
				default: false,
				label: 'Refresh subscription list now (on Save)',
				type: 'checkbox',
			},
			SUBBED_REFRESH_HOURS: {
				default: 24,
				label: 'Refresh Subscription List Every (hours)',
				max: 720,
				min: 1,
				type: 'int',
			},
		},
		id: 'YouTubeHideWatchedVideos',
		title,
	});

	const logDebug = (...msgs) => {
		if (DEBUG) console.debug('[YT-HWV]', msgs);
	};

	// Storage helpers — prefer GM storage (persists across YouTube's
	// localStorage clears) but fall back to localStorage if GM APIs
	// are unavailable.
	const stateGet = async (key, defaultValue) => {
		try {
			return GM_getValue(key, defaultValue);
		} catch (_) {
			/* fall through */
		}
		try {
			return await GM.getValue(key, defaultValue);
		} catch (_) {
			/* fall through */
		}
		return localStorage.getItem(key) ?? defaultValue;
	};
	const stateSet = async (key, value) => {
		try {
			GM_setValue(key, value);
			return;
		} catch (_) {
			/* fall through */
		}
		try {
			await GM.setValue(key, value);
			return;
		} catch (_) {
			/* fall through */
		}
		localStorage.setItem(key, value);
	};

	// GreaseMonkey no longer supports GM_addStyle. So we have to define
	// our own polyfill here
	const addStyle = (aCss) => {
		const head = document.getElementsByTagName('head')[0];
		if (head) {
			const style = document.createElement('style');
			style.setAttribute('type', 'text/css');
			style.textContent = aCss;
			head.appendChild(style);
			return style;
		}
		return null;
	};

	addStyle(`
.YT-HWV-WATCHED-HIDDEN { display: none !important }

.YT-HWV-WATCHED-DIMMED { opacity: 0.3 }

.YT-HWV-SHORTS-HIDDEN { display: none !important }

.YT-HWV-SHORTS-DIMMED { opacity: 0.3 }

.YT-HWV-MIXES-HIDDEN { display: none !important }

.YT-HWV-MIXES-DIMMED { opacity: 0.3 }

.YT-HWV-MEMBERS-HIDDEN { display: none !important }

.YT-HWV-MEMBERS-DIMMED { opacity: 0.3 }

.YT-HWV-PLAYABLES-HIDDEN { display: none !important }

.YT-HWV-SUBBED-HIDDEN { display: none !important }

.YT-HWV-SUBBED-DIMMED {
	filter: brightness(var(--ythwv-subbed-brightness, 0.45)) saturate(0.7) !important;
	transition: filter 0.15s ease;
}

.YT-HWV-HIDDEN-ROW-PARENT { padding-bottom: 10px }

.YT-HWV-BUTTONS {
	background: transparent;
	border: 1px solid var(--ytd-searchbox-legacy-border-color);
    border-radius: 40px;
    display: flex;
    gap: 5px;
	margin: 0 20px;
}

.YT-HWV-BUTTON {
	align-items: center;
	background: transparent;
	border: 0;
    border-radius: 40px;
	color: #0F0F0F;
	cursor: pointer;
    display: flex;
	height: 40px;
    justify-content: center;
	outline: 0;
	width: 40px;
}

[dark] .YT-HWV-BUTTON {
	color: #F1F1F1;
}

.YT-HWV-BUTTON:focus,
.YT-HWV-BUTTON:hover {
	background: var(--yt-sys-color-baseline--overlay-button-primary);
}

.YT-HWV-BUTTON:focus-visible {
	outline: 2px solid currentColor;
	outline-offset: -2px;
}

.YT-HWV-BUTTON-DISABLED { opacity: 0.5 }
`);

	const BUTTONS = [
		{
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 48 48"><path fill="currentColor" d="M24 9C14 9 5.46 15.22 2 24c3.46 8.78 12 15 22 15 10.01 0 18.54-6.22 22-15-3.46-8.78-11.99-15-22-15zm0 25c-5.52 0-10-4.48-10-10s4.48-10 10-10 10 4.48 10 10-4.48 10-10 10zm0-16c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6z"/></svg>',
			iconHidden:
				'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 48 48"><path fill="currentColor" d="M24 14c5.52 0 10 4.48 10 10 0 1.29-.26 2.52-.71 3.65l5.85 5.85c3.02-2.52 5.4-5.78 6.87-9.5-3.47-8.78-12-15-22.01-15-2.8 0-5.48.5-7.97 1.4l4.32 4.31c1.13-.44 2.36-.71 3.65-.71zM4 8.55l4.56 4.56.91.91C6.17 16.6 3.56 20.03 2 24c3.46 8.78 12 15 22 15 3.1 0 6.06-.6 8.77-1.69l.85.85L39.45 44 42 41.46 6.55 6 4 8.55zM15.06 19.6l3.09 3.09c-.09.43-.15.86-.15 1.31 0 3.31 2.69 6 6 6 .45 0 .88-.06 1.3-.15l3.09 3.09C27.06 33.6 25.58 34 24 34c-5.52 0-10-4.48-10-10 0-1.58.4-3.06 1.06-4.4zm8.61-1.57 6.3 6.3L30 24c0-3.31-2.69-6-6-6l-.33.03z"/></svg>',
			name: 'Toggle Watched Videos',
			stateKey: 'YTHWV_STATE',
			type: 'toggle',
		},
		{
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 48 48"><path fill="currentColor" d="M31.95 3c-1.11 0-2.25.3-3.27.93l-15.93 9.45C10.32 14.79 8.88 17.67 9 20.7c.15 3 1.74 5.61 4.17 6.84.06.03 2.25 1.05 2.25 1.05l-2.7 1.59c-3.42 2.04-4.74 6.81-2.94 10.65C11.07 43.47 13.5 45 16.05 45c1.11 0 2.22-.3 3.27-.93l15.93-9.45c2.4-1.44 3.87-4.29 3.72-7.35-.12-2.97-1.74-5.61-4.17-6.81-.06-.03-2.25-1.05-2.25-1.05l2.7-1.59c3.42-2.04 4.74-6.81 2.91-10.65C36.93 4.53 34.47 3 31.95 3z"/></svg>',
			iconHidden:
				'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 48 48"><g fill="currentColor"><g clip-path="url(#slashGap)"><path d="M31.97 3c-1.11 0-2.25.3-3.27.93l-15.93 9.45c-2.43 1.41-3.87 4.29-3.75 7.32.15 3 1.74 5.61 4.17 6.84.06.03 2.25 1.05 2.25 1.05l-2.7 1.59C9.32 32.22 8 36.99 9.8 40.83c1.29 2.64 3.72 4.17 6.27 4.17 1.11 0 2.22-.3 3.27-.93l15.93-9.45c2.4-1.44 3.87-4.29 3.72-7.35-.12-2.97-1.74-5.61-4.17-6.81-.06-.03-2.25-1.05-2.25-1.05l2.7-1.59c3.42-2.04 4.74-6.81 2.91-10.65C36.95 4.53 34.49 3 31.97 3z"/></g><path d="m7.501 5.55 4.066-2.42 24.26 40.78-4.065 2.418z"/></g></svg>',
			name: 'Toggle Shorts',
			stateKey: 'YTHWV_STATE_SHORTS',
			type: 'toggle',
		},
		{
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>',
			iconHidden:
				'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/><path fill="none" stroke="currentColor" stroke-width="2.4" d="M3 21 21 3"/></svg>',
			name: 'Toggle Mixes & Playlists',
			stateKey: 'YTHWV_STATE_MIXES',
			type: 'toggle',
		},
		{
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M20 2H4c-1.11 0-2 .89-2 2v11c0 1.11.89 2 2 2h4v5l4-2 4 2v-5h4c1.11 0 2-.89 2-2V4c0-1.11-.89-2-2-2zm0 13H4v-2h16v2zm0-5H4V4h16v6z"/></svg>',
			iconHidden:
				'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M20 2H4c-1.11 0-2 .89-2 2v11c0 1.11.89 2 2 2h4v5l4-2 4 2v-5h4c1.11 0 2-.89 2-2V4c0-1.11-.89-2-2-2zm0 13H4v-2h16v2zm0-5H4V4h16v6z"/><path fill="none" stroke="currentColor" stroke-width="2.4" d="M3 21 21 3"/></svg>',
			name: 'Toggle Members-only Videos',
			stateKey: 'YTHWV_STATE_MEMBERS',
			type: 'toggle',
		},
		{
			global: true,
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M20 8H4V6h16v2zm-2-6H6v2h12V2zm4 10v8c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2v-8c0-1.1.9-2 2-2h16c1.1 0 2 .9 2 2zm-6 4l-6-3.27v6.53L16 16z"/></svg>',
			iconHidden:
				'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="M20 8H4V6h16v2zm-2-6H6v2h12V2zm4 10v8c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2v-8c0-1.1.9-2 2-2h16c1.1 0 2 .9 2 2zm-6 4l-6-3.27v6.53L16 16z"/><path fill="none" stroke="currentColor" stroke-width="2.4" d="M3 21 21 3"/></svg>',
			name: 'Toggle Subscribed Channels (homepage)',
			stateKey: 'YTHWV_STATE_SUBBED',
			type: 'toggle',
		},
		{
			icon: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path fill="currentColor" d="M12 9.5a2.5 2.5 0 0 1 0 5 2.5 2.5 0 0 1 0-5m0-1c-1.93 0-3.5 1.57-3.5 3.5s1.57 3.5 3.5 3.5 3.5-1.57 3.5-3.5-1.57-3.5-3.5-3.5zM13.22 3l.55 2.2.13.51.5.18c.61.23 1.19.56 1.72.98l.4.32.5-.14 2.17-.62 1.22 2.11-1.63 1.59-.37.36.08.51c.05.32.08.64.08.98s-.03.66-.08.98l-.08.51.37.36 1.63 1.59-1.22 2.11-2.17-.62-.5-.14-.4.32c-.53.43-1.11.76-1.72.98l-.5.18-.13.51-.55 2.24h-2.44l-.55-2.2-.13-.51-.5-.18c-.6-.23-1.18-.56-1.72-.99l-.4-.32-.5.14-2.17.62-1.21-2.12 1.63-1.59.37-.36-.08-.51c-.05-.32-.08-.65-.08-.98s.03-.66.08-.98l.08-.51-.37-.36L3.6 8.56l1.22-2.11 2.17.62.5.14.4-.32c.53-.44 1.11-.77 1.72-.99l.5-.18.13-.51.54-2.21h2.44M14 2h-4l-.74 2.96c-.73.27-1.4.66-2 1.14l-2.92-.83-2 3.46 2.19 2.13c-.06.37-.09.75-.09 1.14s.03.77.09 1.14l-2.19 2.13 2 3.46 2.92-.83c.6.48 1.27.87 2 1.14L10 22h4l.74-2.96c.73-.27 1.4-.66 2-1.14l2.92.83 2-3.46-2.19-2.13c.06-.37.09-.75.09-1.14s-.03-.77-.09-1.14l2.19-2.13-2-3.46-2.92.83c-.6-.48-1.27-.87-2-1.14L14 2z"/></svg>',
			name: 'Settings',
			type: 'settings',
		},
	];

	// ===========================================================

	const debounce = function (func, wait, immediate) {
		let timeout;
		return (...args) => {
			const later = () => {
				timeout = null;
				if (!immediate) func.apply(this, args);
			};
			const callNow = immediate && !timeout;
			clearTimeout(timeout);
			timeout = setTimeout(later, wait);
			if (callNow) func.apply(this, args);
		};
	};

	// ===========================================================

	const findWatchedElements = () => {
		const watched = document.querySelectorAll(
			[
				'.ytd-thumbnail-overlay-resume-playback-renderer',
				// Recommended videos on the right-hand sidebar when watching a video
				'.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment',
				// 2025-02-01 Update
				'.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegmentModern',
				// Search results (2026-09 update)
				'.ytwThumbnailOverlayResumePlaybackRendererThumbnailOverlayResumePlaybackProgress',
			].join(','),
		);

		const withThreshold = Array.from(watched).filter((bar) => {
			return (
				bar.style.width &&
				Number.parseInt(bar.style.width, 10) >=
					gmc.get('HIDDEN_THRESHOLD_PERCENT')
			);
		});

		// YouTube Watchmarker (sniklaus/youtube-watchmarker) tags the thumbnail
		// link of any video in its history with the `youwatch-mark` class,
		// covering videos YouTube itself no longer draws a progress bar for.
		// Those count as fully watched, so they bypass the progress threshold.
		const marked = Array.from(document.querySelectorAll('a.youwatch-mark'));

		logDebug(
			`Found ${watched.length} progress bars ` +
				`(${withThreshold.length} within threshold) + ` +
				`${marked.length} watchmarker marks`,
		);

		return [...withThreshold, ...marked];
	};

	// ===========================================================

	const findShortsContainers = () => {
		const shortsContainers = [
			// All pages (2024-09 update)
			document.querySelectorAll('[is-shorts]'),
			// Subscriptions Page (List View)
			document.querySelectorAll(
				'ytd-reel-shelf-renderer ytd-reel-item-renderer',
			),
			document.querySelectorAll(
				'ytd-rich-shelf-renderer ytd-rich-grid-slim-media',
			),
			// Home Page & Subscriptions Page (Grid View)
			document.querySelectorAll('ytd-reel-shelf-renderer ytd-thumbnail'),
			// Search results page
			document.querySelectorAll(
				'ytd-reel-shelf-renderer .ytd-reel-shelf-renderer',
			),
			// Search results apge (2025-06 update)
			document.querySelectorAll('ytm-shorts-lockup-view-model-v2'),
		].reduce((acc, matches) => {
			matches?.forEach((child) => {
				const shelf =
					child.closest('ytd-reel-shelf-renderer') ||
					child.closest('ytd-rich-shelf-renderer') ||
					child.closest('grid-shelf-view-model');
				// On the home grid a shelf sits inside a full-width
				// ytd-rich-section-renderer. Hiding only the shelf leaves that
				// empty wrapper in the flex-wrap grid as a forced line break,
				// cutting the video rows around it short.
				const container = shelf?.closest('ytd-rich-section-renderer') || shelf;
				if (container && !acc.includes(container)) acc.push(container);
			});
			return acc;
		}, []);

		// Search results sometimes also show Shorts as if they're regular videos with a little "Shorts" badge
		document
			.querySelectorAll(
				'.ytd-thumbnail-overlay-time-status-renderer[aria-label="Shorts"]',
			)
			.forEach((child) => {
				const container = child.closest('ytd-video-renderer');
				if (container) shortsContainers.push(container);
			});

		logDebug(`Found ${shortsContainers.length} shorts container elements`);

		return shortsContainers;
	};

	// ===========================================================

	const findMixesContainers = () => {
		const mixesContainers = [];

		// Library and channel playlist tabs are lists of playlists: hiding
		// them there would empty the page.
		if (location.pathname.match(REGEX_PLAYLIST_LISTING_PATH)) {
			return mixesContainers;
		}

		document
			.querySelectorAll(
				[
					'a[href*="start_radio=1"]',
					'a[href*="list=RD"]',
					// Stacked thumbnail of any collection lockup: mixes and
					// regular playlists (list=PL...) alike (2026-09 update)
					'yt-collection-thumbnail-view-model',
				].join(','),
			)
			.forEach((el) => {
				const container =
					// Home / Subscriptions grid cell
					el.closest('ytd-rich-item-renderer') ||
					el.closest('ytd-grid-video-renderer') ||
					// Search results (legacy + lockup)
					el.closest('ytd-radio-renderer') ||
					el.closest('ytd-video-renderer') ||
					// Watch page right-hand sidebar
					el.closest('ytd-compact-radio-renderer') ||
					el.closest('ytd-compact-video-renderer') ||
					// New unified lockup (search + sidebar, 2024+)
					el.closest('yt-lockup-view-model');

				if (!container) return;

				// Never hide the item that's queued to play next.
				if (container.closest('ytd-compact-autoplay-renderer')) return;

				if (!mixesContainers.includes(container)) {
					mixesContainers.push(container);
				}
			});

		logDebug(`Found ${mixesContainers.length} mixes container elements`);

		return mixesContainers;
	};

	// ===========================================================

	const findMembersContainers = () => {
		const membersContainers = [];

		// "Get more from memberships" promo shelf: every tile in it is a
		// members-only video, so hiding just the tiles leaves an empty shelf
		// header behind. Take the whole shelf, plus the full-width section
		// wrapping it on the home grid so no blank row break is left either.
		document
			.querySelectorAll(
				'ytd-brand-video-shelf-renderer a[href^="/channel_memberships"]',
			)
			.forEach((link) => {
				const shelf = link.closest('ytd-brand-video-shelf-renderer');
				const container = shelf.closest('ytd-rich-section-renderer') || shelf;
				if (!membersContainers.includes(container)) {
					membersContainers.push(container);
				}
			});

		document
			.querySelectorAll(
				[
					// "Members only" badge in a lockup's metadata (2026-09 update).
					// The channel header's "Join" price promo uses the same commerce
					// badge style, so only badges inside video metadata count.
					'yt-content-metadata-view-model badge-shape.ytBadgeShapeCommerce',
					// Legacy renderers
					'.badge-style-type-members-only',
				].join(','),
			)
			.forEach((badge) => {
				// "Fundraiser" shares the commerce style too, but only the
				// members badge carries an icon (the membership card).
				if (
					badge.matches('badge-shape') &&
					!badge.querySelector('.ytBadgeShapeIcon')
				) {
					return;
				}

				const container =
					badge.closest('ytd-rich-item-renderer') ||
					badge.closest('ytd-grid-video-renderer') ||
					badge.closest('ytd-video-renderer') ||
					badge.closest('ytd-compact-video-renderer') ||
					badge.closest('yt-lockup-view-model');

				if (!container) return;

				// Never hide the item that's queued to play next.
				if (container.closest('ytd-compact-autoplay-renderer')) return;

				// Already covered by a promo shelf taken above; marking the
				// tile too would stack the dimmed opacity.
				if (membersContainers.some((c) => c.contains(container))) return;

				if (!membersContainers.includes(container)) {
					membersContainers.push(container);
				}
			});

		logDebug(
			`Found ${membersContainers.length} members-only container elements`,
		);

		return membersContainers;
	};

	// ===========================================================

	const findButtonAreaTarget = () => {
		// Button will be injected into the main header menu
		return document.querySelector('#container #end #buttons');
	};

	// ===========================================================

	const determineYoutubeSection = () => {
		const { href } = window.location;

		let youtubeSection = 'misc';
		if (href.includes('/watch?')) {
			youtubeSection = 'watch';
		} else if (href.match(REGEX_CHANNEL) || href.match(REGEX_USER)) {
			youtubeSection = 'channel';
		} else if (href.includes('/feed/subscriptions')) {
			youtubeSection = 'subscriptions';
		} else if (href.includes('/feed/trending')) {
			youtubeSection = 'trending';
		} else if (href.includes('/playlist?')) {
			youtubeSection = 'playlist';
		} else if (href.includes('/results?')) {
			youtubeSection = 'search';
		} else if (href.includes('/hashtag/')) {
			youtubeSection = 'hashtag';
		}

		return youtubeSection;
	};

	// ===========================================================

	const updateClassOnWatchedItems = async () => {
		try {
			// Remove existing classes
			document.querySelectorAll('.YT-HWV-WATCHED-DIMMED').forEach((el) => {
				el.classList.remove('YT-HWV-WATCHED-DIMMED');
			});
			document.querySelectorAll('.YT-HWV-WATCHED-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-WATCHED-HIDDEN');
			});

			// If we're on the History page -- do nothing. We don't want to hide
			// watched videos here.
			if (window.location.href.indexOf('/feed/history') >= 0) return;

			const section = determineYoutubeSection();
			const state = await stateGet(`YTHWV_STATE_${section}`);

			findWatchedElements().forEach((item, _i) => {
				let watchedItem;
				let dimmedItem;

				// "Subscription" section needs us to hide the "#contents",
				// but in the "Trending" section, that class will hide everything.
				// So there, we need to hide the "ytd-video-renderer"
				switch (section) {
					case 'subscriptions': {
						// For rows, hide the row and the header too. We can't hide
						// their entire parent because then we'll get the infinite
						// page loader to load forever.
						watchedItem =
							// Grid item
							item.closest('.ytd-grid-renderer') ||
							item.closest('.ytd-item-section-renderer') ||
							item.closest('.ytd-rich-grid-row') ||
							item.closest('.ytd-rich-grid-renderer') ||
							// List item
							item.closest('#grid-container');

						// If we're hiding the .ytd-item-section-renderer element, we need to give it
						// some extra spacing otherwise we'll get stuck in infinite page loading
						if (watchedItem?.classList.contains('ytd-item-section-renderer')) {
							watchedItem
								.closest('ytd-item-section-renderer')
								.classList.add('YT-HWV-HIDDEN-ROW-PARENT');
						}
						break;
					}
					case 'playlist': {
						watchedItem =
							item.closest('ytd-playlist-video-renderer') ||
							item.closest('yt-lockup-view-model');
						break;
					}
					case 'watch': {
						watchedItem =
							item.closest('ytd-compact-video-renderer') ||
							// Recommended videos on the right-hand sidebar when watching a video (#370)
							item.closest('yt-lockup-view-model');

						// Don't hide video if it's going to play next.
						//
						// If there is no watchedItem - we probably got
						// `ytd-playlist-panel-video-renderer`:
						// let's also ignore it as in case of shuffle enabled
						// we could accidentially hide the item which gonna play next.
						if (watchedItem?.closest('ytd-compact-autoplay-renderer')) {
							watchedItem = null;
						}

						// For playlist items, we never hide them, but we will dim
						// them even if current mode is to hide rather than dim.
						const watchedItemInPlaylist = item.closest(
							'ytd-playlist-panel-video-renderer',
						);
						if (!watchedItem && watchedItemInPlaylist) {
							dimmedItem = watchedItemInPlaylist;
						}
						break;
					}
					default: {
						// For home page and other areas
						watchedItem =
							item.closest('ytd-rich-item-renderer') ||
							item.closest('ytd-video-renderer') ||
							item.closest('ytd-grid-video-renderer') ||
							item.closest('yt-lockup-view-model');
					}
				}

				if (watchedItem) {
					// Add current class
					if (state === 'dimmed') {
						watchedItem.classList.add('YT-HWV-WATCHED-DIMMED');
					} else if (state === 'hidden') {
						watchedItem.classList.add('YT-HWV-WATCHED-HIDDEN');
					}
				}

				if (dimmedItem && (state === 'dimmed' || state === 'hidden')) {
					dimmedItem.classList.add('YT-HWV-WATCHED-DIMMED');
				}
			});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================

	const updateClassOnShortsItems = async () => {
		try {
			const section = determineYoutubeSection();

			document.querySelectorAll('.YT-HWV-SHORTS-DIMMED').forEach((el) => {
				el.classList.remove('YT-HWV-SHORTS-DIMMED');
			});
			document.querySelectorAll('.YT-HWV-SHORTS-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-SHORTS-HIDDEN');
			});

			const state = await stateGet(`YTHWV_STATE_SHORTS_${section}`);

			const shortsContainers = findShortsContainers();

			shortsContainers.forEach((item) => {
				// Add current class
				if (state === 'dimmed') {
					item.classList.add('YT-HWV-SHORTS-DIMMED');
				} else if (state === 'hidden') {
					item.classList.add('YT-HWV-SHORTS-HIDDEN');
				}
			});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================

	const updateClassOnMixesItems = async () => {
		try {
			const section = determineYoutubeSection();

			document.querySelectorAll('.YT-HWV-MIXES-DIMMED').forEach((el) => {
				el.classList.remove('YT-HWV-MIXES-DIMMED');
			});
			document.querySelectorAll('.YT-HWV-MIXES-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-MIXES-HIDDEN');
			});

			const state = await stateGet(`YTHWV_STATE_MIXES_${section}`);

			const mixesContainers = findMixesContainers();

			mixesContainers.forEach((item) => {
				// Add current class
				if (state === 'dimmed') {
					item.classList.add('YT-HWV-MIXES-DIMMED');
				} else if (state === 'hidden') {
					item.classList.add('YT-HWV-MIXES-HIDDEN');
				}
			});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================

	const updateClassOnMembersItems = async () => {
		try {
			const section = determineYoutubeSection();

			document.querySelectorAll('.YT-HWV-MEMBERS-DIMMED').forEach((el) => {
				el.classList.remove('YT-HWV-MEMBERS-DIMMED');
			});
			document.querySelectorAll('.YT-HWV-MEMBERS-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-MEMBERS-HIDDEN');
			});

			const state = await stateGet(`YTHWV_STATE_MEMBERS_${section}`);

			const membersContainers = findMembersContainers();

			membersContainers.forEach((item) => {
				// Add current class
				if (state === 'dimmed') {
					item.classList.add('YT-HWV-MEMBERS-DIMMED');
				} else if (state === 'hidden') {
					item.classList.add('YT-HWV-MEMBERS-HIDDEN');
				}
			});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================
	// Subscribed-channel hiding (homepage only).
	//
	// Unlike watched/shorts/mixes, "subscribed" is not marked on a feed
	// card, so we build the viewer's own subscription list once (from
	// /feed/channels), cache it per-account, then match it against the
	// channel link on each homepage tile.

	// In-memory set of normalized identifiers (lowercased @handles + UC ids)
	let subbedSet = null;

	const applySubbedTintSetting = () => {
		let pct = 45;
		try {
			pct = Number(gmc.get('SUBBED_DIM_BRIGHTNESS'));
		} catch (_) {
			/* defaults */
		}
		if (!Number.isFinite(pct)) pct = 45;
		pct = Math.max(0, Math.min(100, pct));
		document.documentElement.style.setProperty(
			'--ythwv-subbed-brightness',
			String(pct / 100),
		);
	};

	// A per-account key so each signed-in user gets their own cached list
	const getUserId = () => {
		const html = document.documentElement.innerHTML;
		const m =
			html.match(REGEX_DATASYNC_ID) || html.match(REGEX_DELEGATED_SESSION_ID);
		return m ? m[1] : 'default';
	};

	// Which signed-in account (authuser index) this tab uses, so
	// subscription fetches hit the right account instead of account 0.
	const getSessionIndex = () => {
		const m = document.documentElement.innerHTML.match(REGEX_SESSION_INDEX);
		return m ? m[1] : '0';
	};

	// Handles can arrive \u-escaped (ytInitialData embeds non-ASCII that
	// way); decode to raw unicode so they compare equal to decoded DOM hrefs.
	const decodeHandle = (raw) => {
		let handle = raw;
		if (raw.includes('\\u')) {
			try {
				handle = JSON.parse(`"${raw}"`);
			} catch (_) {
				/* keep raw */
			}
		}
		return handle.toLowerCase();
	};

	const parseSubsFromHtml = (html) => {
		const ids = new Set();
		const handles = new Set();
		for (const m of html.matchAll(
			/"(?:channelId|browseId)":"(UC[0-9A-Za-z_-]{22})"/g,
		)) {
			ids.add(m[1]);
		}
		for (const m of html.matchAll(
			/"(?:canonicalBaseUrl|url)":"\\?\/(@(?:\\u[0-9a-fA-F]{4}|[^"\\/])+)"/g,
		)) {
			handles.add(decodeHandle(m[1]));
		}
		return { handles: [...handles], ids: [...ids] };
	};

	// Max number of continuation pages to walk when collecting subscriptions
	const SUBS_FETCH_MAX_PAGES = 60;

	const matchFirst = (text, re) => {
		const m = text.match(re);
		return m ? m[1] : null;
	};

	const getContinuationToken = (text) => {
		const m = text.match(REGEX_CONTINUATION_TOKEN);
		return m ? m[1] : null;
	};

	// Compute the SAPISIDHASH auth header YouTube's web client uses, so the
	// continuation requests return the viewer's real subscriptions instead
	// of a logged-out response.
	const sapisidHash = async () => {
		try {
			const sapisid = (document.cookie.match(REGEX_SAPISID) ||
				document.cookie.match(REGEX_SECURE_3PAPISID))?.[1];
			if (!sapisid) return null;
			const origin = 'https://www.youtube.com';
			const ts = Math.floor(Date.now() / 1000);
			const enc = new TextEncoder().encode(`${ts} ${sapisid} ${origin}`);
			const buf = await crypto.subtle.digest('SHA-1', enc);
			const hex = [...new Uint8Array(buf)]
				.map((b) => b.toString(16).padStart(2, '0'))
				.join('');
			return `SAPISIDHASH ${ts}_${hex}`;
		} catch (_) {
			return null;
		}
	};

	const fetchSubs = async (force = false) => {
		const key = `YTHWV_SUBS_${getUserId()}`;
		let ttlHours = 24;
		try {
			ttlHours = Number(gmc.get('SUBBED_REFRESH_HOURS')) || 24;
		} catch (_) {
			/* defaults */
		}

		let cached = null;
		try {
			const raw = await stateGet(key, null);
			if (raw) cached = JSON.parse(raw);
		} catch (_) {
			/* ignore */
		}

		const isFresh =
			cached &&
			Date.now() - cached.updated < ttlHours * 3600 * 1000 &&
			(cached.ids.length || cached.handles.length);

		if (!force && isFresh) {
			subbedSet = new Set([...cached.ids, ...cached.handles]);
			return subbedSet;
		}

		try {
			const ids = new Set();
			const handles = new Set();

			// /feed/channels lazy-loads, so the initial HTML holds only the
			// first batch of subscriptions. Parse that, then follow the list's
			// continuation tokens through the InnerTube API to collect every
			// subscription. Otherwise channels past the first page never make
			// it into the set and can't be hidden.
			const authUser = getSessionIndex();
			const res = await fetch(
				`https://www.youtube.com/feed/channels?authuser=${authUser}`,
				{ credentials: 'include' },
			);
			const html = await res.text();
			let parsed = parseSubsFromHtml(html);
			for (const x of parsed.ids) ids.add(x);
			for (const x of parsed.handles) handles.add(x);

			const apiKey = matchFirst(html, REGEX_INNERTUBE_API_KEY);
			const clientVersion =
				matchFirst(html, REGEX_INNERTUBE_CLIENT_VERSION) ||
				matchFirst(html, REGEX_CLIENT_VERSION);
			const auth = await sapisidHash();
			let token = getContinuationToken(html);
			const seen = new Set();
			let pages = 0;

			while (
				token &&
				apiKey &&
				auth &&
				!seen.has(token) &&
				pages < SUBS_FETCH_MAX_PAGES
			) {
				seen.add(token);
				pages += 1;
				let json;
				try {
					const cres = await fetch(
						`https://www.youtube.com/youtubei/v1/browse?key=${apiKey}&prettyPrint=false`,
						{
							body: JSON.stringify({
								context: {
									client: {
										clientName: 'WEB',
										clientVersion: clientVersion || '2.20240101.00.00',
										gl: 'US',
										hl: 'en',
									},
								},
								continuation: token,
							}),
							credentials: 'include',
							headers: {
								Authorization: auth,
								'Content-Type': 'application/json',
								'X-Goog-AuthUser': authUser,
								'X-Origin': 'https://www.youtube.com',
							},
							method: 'POST',
						},
					);
					if (!cres.ok) break;
					json = await cres.text();
				} catch (_) {
					break;
				}
				const before = ids.size + handles.size;
				parsed = parseSubsFromHtml(json);
				for (const x of parsed.ids) ids.add(x);
				for (const x of parsed.handles) handles.add(x);
				token = getContinuationToken(json);
				if (ids.size + handles.size === before && !token) break;
			}

			if (ids.size || handles.size) {
				const out = {
					handles: [...handles],
					ids: [...ids],
					updated: Date.now(),
				};
				await stateSet(key, JSON.stringify(out));
				subbedSet = new Set([...out.ids, ...out.handles]);
				logDebug(
					`Loaded ${out.ids.length} ids / ${out.handles.length} handles`,
				);
				return subbedSet;
			}
		} catch (error) {
			console.error('[YT-HWV] Failed to fetch subscriptions', error);
		}

		// Fall back to whatever we had cached
		if (cached) subbedSet = new Set([...cached.ids, ...cached.handles]);
		return subbedSet;
	};

	// Coalesce concurrent callers into one fetch walk: on a cold cache,
	// every debounced run() would otherwise start its own 60-page
	// continuation crawl while the set is still loading.
	let subsLoadInFlight = null;
	const loadSubs = (force = false) => {
		if (!subsLoadInFlight) {
			subsLoadInFlight = fetchSubs(force).finally(() => {
				subsLoadInFlight = null;
			});
		}
		return subsLoadInFlight;
	};

	// Reduce a channel link to a comparable id (@handle or UC id), or null
	const normalizeChannelHref = (href) => {
		if (!href) return null;
		let path = href;
		try {
			path = new URL(href, location.origin).pathname;
		} catch (_) {
			/* href was already a path */
		}
		path = path.replace(REGEX_LEADING_SLASH, '');
		if (path.startsWith('@')) {
			// Hrefs percent-encode non-ASCII handles; the subscription set
			// stores them decoded, so decode before comparing.
			const handle = path.split('/')[0];
			try {
				return decodeURIComponent(handle).toLowerCase();
			} catch (_) {
				return handle.toLowerCase();
			}
		}
		const m = path.match(REGEX_CHANNEL_ID_PATH);
		return m ? m[1] : null;
	};

	const findSubscribedContainers = () => {
		if (!subbedSet || subbedSet.size === 0) return [];

		const containers = [];
		document.querySelectorAll('ytd-rich-item-renderer').forEach((tile) => {
			// Scan the tile's links for the uploader's channel link.
			// Video/short/mix links normalize to null, so only a real
			// channel link can match the subscription set.
			for (const a of tile.querySelectorAll('a[href]')) {
				const id = normalizeChannelHref(a.getAttribute('href'));
				if (id && subbedSet.has(id)) {
					containers.push(tile);
					break;
				}
			}
		});
		return containers;
	};

	const updateClassOnSubscribedItems = async () => {
		try {
			document.querySelectorAll('.YT-HWV-SUBBED-DIMMED').forEach((el) => {
				el.classList.remove('YT-HWV-SUBBED-DIMMED');
			});
			document.querySelectorAll('.YT-HWV-SUBBED-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-SUBBED-HIDDEN');
			});

			// Homepage only: elsewhere this would nuke whole pages.
			if (location.pathname !== '/') return;

			const state = await stateGet('YTHWV_STATE_SUBBED', 'normal');
			if (state === 'normal') return;

			if (!subbedSet) await loadSubs(false);
			if (!subbedSet || subbedSet.size === 0) return;

			findSubscribedContainers().forEach((item) => {
				if (state === 'dimmed') {
					item.classList.add('YT-HWV-SUBBED-DIMMED');
				} else if (state === 'hidden') {
					item.classList.add('YT-HWV-SUBBED-HIDDEN');
				}
			});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================

	const updateClassOnPlayablesShelves = () => {
		try {
			document.querySelectorAll('.YT-HWV-PLAYABLES-HIDDEN').forEach((el) => {
				el.classList.remove('YT-HWV-PLAYABLES-HIDDEN');
			});

			if (!gmc.get('HIDE_PLAYABLES')) return;

			document
				.querySelectorAll(
					'ytd-mini-game-card-view-model, a[href^="/playables"]',
				)
				.forEach((el) => {
					el.closest('ytd-rich-section-renderer')?.classList.add(
						'YT-HWV-PLAYABLES-HIDDEN',
					);
				});
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================
	// The home grid is one flex-wrap list, and each full-width section in
	// it (Playables, "Explore more topics", news...) forces a line break,
	// so hiding videos ahead of a section leaves a short row above it.
	// Push such sections down with CSS `order` until the row before them
	// is full. Orders are negative so tiles YouTube appends later (order 0)
	// still land after everything already placed.

	const isShown = (el) =>
		el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null;

	const reflowRichGrids = () => {
		try {
			for (const contents of document.querySelectorAll(
				'ytd-rich-grid-renderer > #contents',
			)) {
				const perRow =
					Number.parseInt(
						getComputedStyle(contents.parentElement).getPropertyValue(
							'--ytd-rich-grid-items-per-row',
						),
						10,
					) || 1;
				const placed = [];
				let pending = [];
				let column = 0;
				let deferred = false;

				for (const el of contents.children) {
					if (el.tagName === 'YTD-CONTINUATION-ITEM-RENDERER') continue;
					if (!isShown(el)) {
						placed.push(el);
					} else if (el.tagName === 'YTD-RICH-ITEM-RENDERER') {
						placed.push(el);
						column = (column + 1) % perRow;
						if (column === 0) {
							placed.push(...pending);
							pending = [];
						}
					} else if (column === 0) {
						placed.push(el);
					} else {
						pending.push(el);
						deferred = true;
					}
				}
				placed.push(...pending);

				placed.forEach((el, i) => {
					if (deferred) {
						el.style.order = String(i - placed.length);
					} else {
						el.style.removeProperty('order');
					}
				});
			}
		} catch (error) {
			console.error('[YT-HWV]', error);
		}
	};

	// ===========================================================

	const renderButtons = async () => {
		// Find button area target
		const target = findButtonAreaTarget();
		if (!target) return;

		// Generate buttons area DOM
		const buttonArea = document.createElement('div');
		buttonArea.classList.add('YT-HWV-BUTTONS');

		// Render buttons
		for (const { icon, iconHidden, name, stateKey, type, global } of BUTTONS) {
			// For toggle buttons, determine where in GM storage they track state.
			// Most toggles track per-section; "global" toggles share one state.
			const section = determineYoutubeSection();
			let storageKey = null;
			if (stateKey) {
				storageKey = global ? stateKey : [stateKey, section].join('_');
			}
			const toggleButtonState = storageKey
				? await stateGet(storageKey, 'normal')
				: 'normal';

			// Generate button DOM
			const button = document.createElement('button');
			if (type === 'toggle') {
				button.title = global
					? `${name} : currently "${toggleButtonState}"`
					: `${name} : currently "${toggleButtonState}" for section "${section}"`;
			} else {
				button.title = `${name}`;
			}
			button.classList.add('YT-HWV-BUTTON');
			if (toggleButtonState !== 'normal')
				button.classList.add('YT-HWV-BUTTON-DISABLED');
			button.innerHTML = toggleButtonState === 'hidden' ? iconHidden : icon;
			buttonArea.appendChild(button);

			// Attach events for toggle buttons
			switch (type) {
				case 'toggle':
					button.addEventListener('click', async () => {
						logDebug(`Button ${name} clicked. State: ${toggleButtonState}`);

						let newState = 'dimmed';
						if (toggleButtonState === 'dimmed') {
							newState = 'hidden';
						} else if (toggleButtonState === 'hidden') {
							newState = 'normal';
						}

						await stateSet(storageKey, newState);

						await updateClassOnWatchedItems();
						await updateClassOnShortsItems();
						await updateClassOnMixesItems();
						await updateClassOnMembersItems();
						await updateClassOnSubscribedItems();
						updateClassOnPlayablesShelves();
						reflowRichGrids();
						await renderButtons();
					});
					break;
				case 'settings':
					button.addEventListener('click', async () => {
						gmc.open();
						await renderButtons();
					});
					break;
			}
		}

		// Swap the row in with one replaceChild, looked up in the same sync block: overlapping
		// calls can't double-insert, and one mutation record is one observeDOM ignores.
		const rows = [...document.querySelectorAll('.YT-HWV-BUTTONS')];
		const current = rows.find(
			(el) => el.parentNode === target.parentNode && el.nextSibling === target,
		);
		for (const el of rows) {
			if (el !== current) el.remove();
		}
		const focusAt = current
			? [...current.children].indexOf(document.activeElement)
			: -1;
		if (current) {
			target.parentNode.replaceChild(buttonArea, current);
		} else {
			target.parentNode.insertBefore(buttonArea, target);
		}
		if (focusAt > -1) buttonArea.children[focusAt]?.focus();
		logDebug('Rendered menu buttons');
	};

	const run = debounce(async (mutations) => {
		// Don't react if only our own buttons changed state
		// to avoid running an endless loop
		if (
			mutations &&
			mutations.length === 1 &&
			mutations[0].target.classList.contains('YT-HWV-BUTTON')
		) {
			return;
		}

		logDebug(
			'Running check for watched videos, shorts, mixes, members, and subs',
		);
		applySubbedTintSetting();
		await updateClassOnWatchedItems();
		await updateClassOnShortsItems();
		await updateClassOnMixesItems();
		await updateClassOnMembersItems();
		await updateClassOnSubscribedItems();
		updateClassOnPlayablesShelves();
		reflowRichGrids();
		await renderButtons();
	}, 250);

	// ===========================================================

	const observeDOM = (() => {
		const MutationObserver =
			window.MutationObserver || window.WebKitMutationObserver;
		const eventListenerSupported = window.addEventListener;

		return (obj, callback) => {
			logDebug('Attaching DOM listener');

			// Invalid `obj` given
			if (!obj) return;

			if (MutationObserver) {
				const obs = new MutationObserver((mutations, _observer) => {
					// If the mutation is the script's own buttons being injected, ignore the event
					if (
						mutations.length === 1 &&
						mutations[0].addedNodes?.length === 1 &&
						mutations[0].addedNodes[0]?.classList?.contains('YT-HWV-BUTTONS')
					) {
						return;
					}

					if (
						mutations[0].addedNodes.length ||
						mutations[0].removedNodes.length
					) {
						callback(mutations);
					}
				});

				obs.observe(obj, { childList: true, subtree: true });
			} else if (eventListenerSupported) {
				obj.addEventListener('DOMNodeInserted', callback, false);
				obj.addEventListener('DOMNodeRemoved', callback, false);
			}
		};
	})();

	// ===========================================================

	logDebug('Starting Script');

	// YouTube does navigation via history and also does a bunch
	// of AJAX video loading. In order to ensure we're always up
	// to date, we have to listen for ANY DOM change event, and
	// re-run our script.
	observeDOM(document.body, run);

	// Resizing changes how many tiles fit per row without touching the
	// DOM, so the observer above never sees it.
	window.addEventListener('resize', () => run());

	run();
})();
