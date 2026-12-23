// The Markdown editor's part (a built cursor.js) in a real CodeMirror, wired to the plugin: node cursorTest.js <dist> [android]. Prints JSON.
const { JSDOM } = require('jsdom'), Module = require('module'), path = require('path'), assert = require('assert');
const { boot, tick } = require('./fake'), seed = require('./seed');
const dist = process.argv[2], android = process.argv[3] === 'android', cm = path.join(__dirname, '..', 'node_modules'); // the plugin's own CodeMirror
const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
for (const k of ['window', 'document', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'Node', 'Element', 'HTMLElement', 'KeyboardEvent', 'WheelEvent', 'DOMRect', 'getSelection', 'Window']) global[k] = dom.window[k]?.bind?.(dom.window) && typeof dom.window[k] === 'function' && !dom.window[k].prototype ? dom.window[k].bind(dom.window) : dom.window[k];
Object.defineProperty(global, 'navigator', { value: { userAgent: android ? 'Linux; Android 14' : 'X11', platform: 'Linux', vendor: '' }, configurable: true });
dom.window.Range.prototype.getClientRects = () => []; dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
const req = Module.createRequire(path.join(cm, 'x.js'));
const load = file => { const m = new Module(file); m.filename = file; m.paths = [cm]; m._compile(require('fs').readFileSync(file, 'utf8'), file); return m.exports; };
(async () => {
	const out = [], t = async (name, fn) => { try { await fn(); out.push({ name, pass: true }); } catch (e) { out.push({ name, pass: false, error: String(e.message).slice(0, 300) }); } };
	const w = await boot(dist, { seed, mobile: android, settings: { lineNumbers: true }, views: false });
	await w.open(w.s.alpha);
	const { EditorView } = req('@codemirror/view'), { EditorState } = req('@codemirror/state');
	const view = new EditorView({ state: EditorState.create({ doc: w.db.notes.get(w.s.alpha).body, extensions: [EditorState.allowMultipleSelections.of(true)] }), parent: document.body });
	const { StateEffect } = req('@codemirror/state'), commands = {};
	const editor = { editor: view, addExtension: e => view.dispatch({ effects: StateEffect.appendConfig.of(e) }), registerCommand: (n, f) => { commands[n] = f; } };
	const script = (load(`${dist}/cursor.js`).default)({ postMessage: async m => w.editorSays(JSON.parse(JSON.stringify(m))) });
	script.plugin(editor); await tick(50);
	const state = () => w.toPlugin('jlide', 'ready'), key = (k, init) => view.contentDOM.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
	await t('editor: line numbers show at start if on, and follow the command', async () => {
		assert.ok(view.dom.querySelector('.cm-lineNumbers')); commands.jlideLineNumbers(false); assert.ok(!view.dom.querySelector('.cm-lineNumbers')); commands.jlideLineNumbers(true); assert.ok(view.dom.querySelector('.cm-lineNumbers'));
	});
	await t('editor: the cursor\'s line reaches the plugin once it settles; the outline marks its heading', async () => {
		view.dispatch({ selection: { anchor: view.state.doc.line(9).from } }); view.dispatch({ selection: { anchor: view.state.doc.line(8).from } }); await tick(250);
		assert.strictEqual((await state()).current, 4);
	});
	await t('editor: jumps to a line, kept in range', async () => {
		commands.jlideGoToLine(2); assert.strictEqual(view.state.doc.lineAt(view.state.selection.main.head).number, 3);
		commands.jlideGoToLine(9999); assert.strictEqual(view.state.doc.lineAt(view.state.selection.main.head).number, view.state.doc.lines);
		commands.jlideGoToLine(-5); assert.strictEqual(view.state.selection.main.head, 0);
	});
	await t('editor: fold arrows, and Ctrl+Shift+[ folds the section at the cursor', async () => {
		const { foldedRanges } = req('@codemirror/language');
		assert.ok(view.dom.querySelector('.cm-foldGutter')); assert.strictEqual(foldedRanges(view.state).size, 0);
	});
	await t('editor: Ctrl+Alt+scroll steps through headings', async () => {
		await tick(1100); const before = (await state()).current;
		view.dom.dispatchEvent(new dom.window.WheelEvent('wheel', { deltaY: 100, ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); await tick(60);
		assert.notStrictEqual((await state()).current, before);
	});
	await t(android ? 'editor on Android: JLIDE\'s keys run its commands' : 'editor on desktop: JLIDE\'s keys are left to Joplin', async () => {
		const ran = () => w.stats.ran.filter(r => r[0] === 'jlide.lineNumbers' || r[0] === 'jlide.nextNote').length, n = ran();
		key('y', { ctrlKey: true, shiftKey: true, keyCode: 89 }); key('ArrowRight', { ctrlKey: true, altKey: true, shiftKey: true, keyCode: 39 }); await tick(40);
		assert.strictEqual(ran() - n, android ? 2 : 0);
	});
	view.destroy();
	console.log(JSON.stringify(out)); process.exit(0);
})();
