// Measures the panel (a built panel.js) in real Chrome on a large library: node benchPanel.js <dist>. Prints JSON.
const fs = require('fs'), puppeteer = require('puppeteer-core'), { boot, tick } = require('./fake');
const dist = process.argv[2], N_FOLDERS = 20, PER = 250, shot = process.argv[3];
const big = w => { w.f = []; w.n = []; for (let i = 0; i < N_FOLDERS; i++) { const f = w.folder(`Notebook ${i}`, '', i % 5 ? {} : { icon: JSON.stringify({ type: 2, dataUrl: `data:image/png;base64,${'iVBORw0KGgo'.repeat(3000)}` }) }); w.f.push(f); for (let j = 0; j < PER; j++) w.n.push(w.note(`Note ${i}-${j} with a title of usual length`, f, { is_todo: j % 7 ? 0 : 1, body: j ? '' : '# A\n\ntext\n\n## B\n'.repeat(200) })); } for (let i = 0; i < 30; i++) w.tag(`tag ${i}`, [w.n[i]]); };
const THEME = ':root{--joplin-color:#32373f;--joplin-color-faded:#7c8b9e;--joplin-divider-color:#ddd;--joplin-color4:#2d6bdc;--joplin-background-color-hover3:#e5e5e5;--joplin-icon-color:#6b7785;--joplin-font-size:13px;--joplin-font-family:sans-serif;--joplin-background-color:#fff;--joplin-selected-color:#e5e5e5;--joplin-color3:#738598;--joplin-background-color3:#f4f5f6;--joplin-color-correct:#4bb543;--joplin-color-error:#e00;--joplin-focus-outline-color:#2d6bdc;--joplin-scrollbar-thumb-color:#ccc;--joplin-scrollbar-thumb-color-hover:#aaa}';
(async () => {
	const w = await boot(dist, { seed: big, views: false });
	await w.run('jlide.foldNotebooks'); await tick(300); await w.open(w.n[0]); await tick(100);
	const state = await w.toPlugin('jlide', 'ready');
	const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--headless=new'] });
	const page = await browser.newPage(); await page.setViewport({ width: 320, height: 900 });
	await page.setContent(`<!doctype html><html><head><style>${THEME}</style></head><body><div id="joplin-plugin-content">${w.html.jlide}</div></body></html>`);
	await page.evaluate(s => { window.listeners = []; window.calls = []; window.webviewApi = { postMessage: async m => { calls.push(m); return m.type === 'ready' ? JSON.parse(s) : undefined; }, onMessage: cb => listeners.push(cb) }; }, JSON.stringify(state));
	const t0 = Date.now();
	await page.addScriptTag({ content: fs.readFileSync(`${dist}/panel.js`, 'utf8') });
	await page.waitForSelector('.nav-row[data-action=open]');
	const out = { rows: await page.evaluate(() => document.querySelectorAll('.nav-row').length) };
	// Each: the median of 15 runs of a state patch (as the plugin would send it), drawing and layout included
	const run = (name, make) => page.evaluate(async (make, s) => {
		const state = JSON.parse(s), times = [], f = new Function('state', 'i', make);
		for (let i = 0; i < 15; i++) { const patch = f(state, i); const t = performance.now(); for (const cb of listeners) cb({ message: { state: patch } }); document.body.offsetHeight; times.push(performance.now() - t); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); }
		return +times.sort((a, b) => a - b)[7].toFixed(2);
	}, make, JSON.stringify(state)).then(ms => { out[name] = ms; });
	const k = `folders/${w.f[0]}`;
	await run('saveBodyMs', `const notes = JSON.parse(JSON.stringify(state.notes)); notes['${k}'][0].user_updated_time += i + 1; return { notes };`); // what 1.0.0 sends on each save while typing
	await run('saveTitleMs', `const notes = JSON.parse(JSON.stringify(state.notes)); notes['${k}'][0].title = 'Renamed ' + i; return { notes };`);
	await run('tabsOnlyMs', `return { tabs: [{ id: 'x', title: 'T' + i }] };`);
	await run('syncOnlyMs', `return { sync: { running: i % 2 === 0, time: 0, errors: false } };`);
	await run('cursorMs', `return { current: i % 3 };`);
	await run('switchNoteMs', `return { noteId: state.notes['${k}'][i + 1].id, headings: [], current: -1, unfolded: [] };`);
	out.arrowKeyMs = await page.evaluate(async () => {
		const times = []; let row = document.querySelectorAll('.nav-row[data-action=open]')[5]; row.focus();
		for (let i = 0; i < 15; i++) { const t = performance.now(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); document.body.offsetHeight; times.push(performance.now() - t); await new Promise(r => setTimeout(r, 5)); row = document.activeElement; }
		return +times.sort((a, b) => a - b)[7].toFixed(2);
	});
	out.loadMs = Date.now() - t0 > 0 ? await page.evaluate(() => +performance.getEntriesByType('navigation')[0]?.duration.toFixed(0) || 0) : 0;
	if (shot) { await page.evaluate(() => { for (const cb of listeners) cb({ message: { state: { sync: { running: false, time: 1, errors: false } } } }); document.querySelector('[data-action=menu]').click(); }); await page.screenshot({ path: shot }); }
	console.log(JSON.stringify(out));
	await browser.close(); process.exit(0);
})();
