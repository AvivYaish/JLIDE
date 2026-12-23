// Used by the plugin (index.ts), its views (panel.js) and the Markdown editor's script (cursor.ts)

export const mac = /Mac/.test(navigator.platform), stepKeys = mac ? 'Ctrl+Option' : 'Ctrl+Alt'; // (Option+arrows move by word on macOS)

export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export const button = (attributes: string, icon: string, title: string, text = '') =>
	`<button ${attributes} title="${esc(title)}"><i class="fas fa-${icon}" aria-hidden="true"></i>${text}</button>`;

/** A row of the panel or of a picker: `before` and `after` are HTML. dir="auto" shows right-to-left text the right way round. aria-selected follows the nav-current class */
export const row = (attributes: string, depth: number, label: string, { classes = '', before = '', after = '', sub = '', title = label } = {}) =>
	`<div class="nav-row ${classes}" aria-selected="${/\bnav-current\b/.test(classes)}" ${attributes} style="--depth:${depth}" title="${esc(title)}">${before}<span class="nav-label" dir="auto">${
		esc(label)}${sub && `<small>${esc(sub)}</small>`}</span>${after}</div>`;

export const clamp = (x: number, least: number, most: number) => Math.min(most, Math.max(least, x));

/** The index one step before or after i, of n: round from the last to the first; from none (-1), the first or the last */
export const wrap = (i: number, by: number, n: number) => (i < 0 ? (by > 0 ? 0 : n - 1) : (i + by + n) % n);

/** Puts key in map as its newest entry, and forgets the oldest one past max */
export const remember = <T>(map: Map<string, T>, key: string, value: T, max: number) => {
	map.delete(key);
	if (map.set(key, value).size > max) map.delete(map.keys().next().value);
	return value;
};

/**
 * A wheel listener that runs JLIDE's commands: Ctrl+Alt+scroll (right Alt too, as AltGr) steps through headings, with Shift through
 * notes, and plain scrolling through what `plain` names, if anything. One step a mouse notch, or each 50 px of a touchpad's scroll
 * (a new scroll steps at once), and at most one each 60 ms, so that a long scroll keeps stepping.
 */
export const wheelSteps = (run: (command: string)=> void, plain = '') => {
	let sum = 0, seen = 0, stepped = 0;
	return (e: WheelEvent) => {
		const what = e.ctrlKey && (e.altKey || e.getModifierState('AltGraph')) ? (e.shiftKey ? 'Note' : 'Heading') : plain;
		const delta = (e.deltaY || e.deltaX) * (e.deltaMode ? 40 : 1), way = Math.sign(delta), now = Date.now();
		if (!what || !delta) return;
		e.preventDefault();
		e.stopPropagation();
		sum = now - seen > 200 || way !== Math.sign(sum) ? way * 50 : clamp(sum + delta, -100, 100);
		seen = now;
		if (Math.abs(sum) < 50 || now - stepped < 60) return;
		stepped = now;
		sum -= way * 50;
		run(`${way < 0 ? 'previous' : 'next'}${what}`);
	};
};
