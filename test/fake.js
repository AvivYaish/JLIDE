// An in-memory stand-in for Joplin's plugin API, with the plugin's views running in jsdom. Runs a built plugin (a dist folder) end to end.
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { JSDOM } = require('jsdom');

const SPEED = 20; // the plugin's waits (sleep, debounce) run this many times faster
const clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
let ids = 0;
const newId = () => (++ids).toString(16).padStart(32, '0');

async function boot(dist, { mobile = false, settings = {}, globals = {}, seed = () => {}, keymap = null, views = true, platform = 'Linux' } = {}) {
	const now = Date.now();
	const db = { notes: new Map(), folders: new Map(), tags: new Map(), resources: new Map(), tagged: [], events: [] };
	const stats = { api: 0, apiBy: {}, setValue: 0, posts: 0, postBytes: 0, toasts: [], boxes: [], ran: [], errors: [], dialogs: [] };
	const handlers = { selection: [], change: [], syncStart: [], syncComplete: [], view: {}, editor: null };
	const world = { db, stats, selected: '', answers: [], html: {}, shown: {}, pages: {}, registered: {}, menus: [], stored: { ...settings } };
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jlide-'));
	if (keymap) fs.writeFileSync(`${profile}/keymap-desktop.json`, JSON.stringify(keymap));
	const global = { 'sync.target': 0, 'sync.10.inboxId': '', profileDir: profile, 'editor.codeView': true, noteVisiblePanes: ['editor', 'viewer'], 'notes.sortOrder.field': 'title', 'notes.sortOrder.reverse': false, ...globals };

	// ---- Data
	const add = (type, item) => { const full = { id: newId(), title: '', parent_id: '', deleted_time: 0, ...item }; db[type].set(full.id, full); return full.id; };
	world.folder = (title, parent_id = '', more = {}) => add('folders', { title, parent_id, icon: '', share_id: '', ...more });
	world.note = (title, parent_id, more = {}) => {
		const t = now - 1e6 + ids * 1000;
		const id = add('notes', { title, parent_id, body: '', is_todo: 0, todo_completed: 0, todo_due: 0, order: 0, share_id: '', encryption_applied: 0, is_conflict: 0, updated_time: t, user_updated_time: t, user_created_time: t, ...more });
		db.events.push(id);
		return id;
	};
	world.tag = (title, noteIds = []) => { const id = add('tags', { title }); for (const n of noteIds) db.tagged.push([id, n]); return id; };
	world.resource = (more = {}) => add('resources', { created_time: now - 30 * 86400000, ...more });
	seed(world);

	const notFound = () => Object.assign(new Error('Not Found'), { httpCode: 404 });
	const only = (item, fields) => (fields ? Object.fromEntries(fields.map(f => [f, item[f]])) : { id: item.id, title: item.title });
	const page = (items, q) => {
		const { order_by, order_dir = 'ASC', limit = 100 } = q, n = +q.page || 1;
		if (order_by) items = [...items].sort((a, b) => (a[order_by] > b[order_by] ? 1 : a[order_by] < b[order_by] ? -1 : 0) * (order_dir === 'DESC' ? -1 : 1));
		return { items: items.slice((n - 1) * limit, n * limit).map(i => only(i, q.fields)), has_more: n * limit < items.length };
	};
	const live = (items, q) => items.filter(i => q.include_deleted || !i.deleted_time).filter(i => q.include_conflicts || !i.is_conflict);
	const data = {
		async get(p, q = {}) {
			stats.api++;
			stats.apiBy[p[0]] = (stats.apiBy[p[0]] || 0) + 1;
			await tick();
			await world.beforeGet?.(p, q);
			const [type, id, sub] = p;
			if (type === 'events') { const from = +q.cursor || 0; return { items: db.events.slice(from).map(item_id => ({ item_id })), cursor: String(db.events.length), has_more: false }; }
			if (type === 'search') {
				const tag = /^tag:"(.*)"$/.exec(q.query);
				if (q.query.includes('!!')) throw new Error('bad query');
				const found = [...db.notes.values()].filter(n => !n.deleted_time && (tag ? db.tagged.some(([t, x]) => x === n.id && db.tags.get(t)?.title === tag[1]) : (n.title + n.body).toLowerCase().includes(q.query.toLowerCase())));
				return page(found, q);
			}
			const table = db[type];
			if (!table) throw notFound();
			if (!id) return page(live([...table.values()], q), q);
			if (!table.has(id)) throw notFound();
			if (!sub) return only(table.get(id), q.fields);
			if (type === 'folders' && sub === 'notes') return page(live([...db.notes.values()].filter(n => n.parent_id === id), q), q);
			if (type === 'tags' && sub === 'notes') return page(db.tagged.filter(([t]) => t === id).map(([, n]) => db.notes.get(n)).filter(n => n), q); // (with the trash, as Joplin)
			if (type === 'notes' && sub === 'tags') return page(db.tagged.filter(([, n]) => n === id).map(([t]) => db.tags.get(t)).filter(t => t), q);
			if (type === 'resources' && sub === 'notes') return page([...db.notes.values()].filter(n => n.indexed?.includes(id)), q);
			throw notFound();
		},
		async put(p, _q, changes) {
			stats.api++;
			await tick();
			const item = db[p[0]]?.get(p[1]);
			if (!item) throw notFound();
			Object.assign(item, changes);
			if (p[0] === 'notes') { item.updated_time = Date.now(); if (!('user_updated_time' in changes)) item.user_updated_time = item.updated_time; db.events.push(item.id); }
			return clone(item);
		},
		async delete(p, q = {}) {
			stats.api++;
			await tick();
			const [type, id] = p, item = db[type]?.get(id);
			if (!item) throw notFound();
			if (world.failDelete?.(type, id)) throw new Error('cannot delete');
			const under = f => [...db.folders.values()].filter(x => x.parent_id === f).flatMap(x => [x.id, ...under(x.id)]);
			if (type === 'folders') {
				const all = [id, ...under(id)], at = Date.now();
				for (const n of db.notes.values()) if (all.includes(n.parent_id) && !n.deleted_time) { if (q.permanent) db.notes.delete(n.id); else n.deleted_time = at; db.events.push(n.id); }
				for (const f of all) { if (q.permanent) db.folders.delete(f); else db.folders.get(f).deleted_time = at; }
			} else if (type === 'notes' && !q.permanent) { item.deleted_time = Date.now(); db.events.push(id); } else { db[type].delete(id); if (type === 'notes') db.events.push(id); }
		},
	};

	// ---- Commands
	const fire = async (list, ...args) => { for (const h of list) await h(...args); };
	const select = async id => { world.selected = id; await fire(handlers.selection); };
	const joplinCommands = {
		openNote: async id => { if (world.stuck?.(id)) return new Promise(() => {}); if (!db.notes.has(id)) throw new Error(`No such note: ${id}`); await tick(world.openDelay || 0); await select(id); },
		deleteNote: async list => { for (const id of list) await data.delete(['notes', id]); },
		permanentlyDeleteNote: async list => { for (const id of list) await data.delete(['notes', id], { permanent: '1' }); },
		emptyTrash: async () => { for (const t of ['notes', 'folders']) for (const i of [...db[t].values()]) if (i.deleted_time) db[t].delete(i.id); },
		restoreFolder: async ([id]) => { const f = db.folders.get(id), at = f.deleted_time; f.deleted_time = 0; f.parent_id = ''; for (const t of ['notes', 'folders']) for (const i of db[t].values()) if (i.deleted_time === at) i.deleted_time = 0; },
		'editor.execCommand': async c => { if (world.noEditor) throw new Error('no editor'); world.editor?.(c); },
	};
	for (const name of ['synchronize', 'newNote', 'newFolder', 'setTags', 'toggleMenuBar', 'openFolderDialog', 'renameTag', 'focusElementNoteTitle', 'focusElementNoteBody', 'dismissPluginPanels', 'scrollToHash']) joplinCommands[name] = async () => {};

	// ---- Views: each panel is a jsdom page that runs the built panel.js
	const panelJs = fs.readFileSync(`${dist}/panel.js`, 'utf8');
	const toPlugin = view => async message => { const answer = await handlers.view[view]?.(clone(message)); return clone(answer); };
	function openPage(view) {
		const dom = new JSDOM(`<!doctype html><html><body><div id="joplin-plugin-content">${world.html[view] || ''}</div></body></html>`, { runScripts: 'outside-only', pretendToBeVisual: true });
		const { window } = dom, listeners = [];
		window.webviewApi = { postMessage: toPlugin(view), onMessage: cb => listeners.push(cb) };
		window.Element.prototype.scrollIntoView = function () { (world.scrolled ||= []).push(this); };
		Object.defineProperty(window.HTMLFormElement.prototype, 'q', { get() { return this.elements.namedItem('q'); } }); // (browsers have named access; jsdom lacks it)
		window.CSS ||= {}; window.CSS.escape ||= s => String(s).replace(/[^\w-]/g, c => `\\${c}`);
		window.setTimeout = (f, ms, ...a) => setTimeout(f, (ms || 0) / SPEED, ...a);
		window.clearTimeout = clearTimeout;
		window.onerror = (m, _s, _l, _c, e) => stats.errors.push(e || m);
		window.addEventListener('unhandledrejection', e => stats.errors.push(e.reason));
		window.eval(panelJs);
		return { window, document: window.document, deliver: message => listeners.forEach(cb => cb({ message: clone(message) })) };
	}
	const makeViews = () => ({
		async create(id) { await tick(); world.shown[id] = true; return id; },
		async setHtml(view, html) { await tick(); world.html[view] = html; },
		async addScript() { await tick(); }, async setFitToContent() { await tick(); }, async setButtons(view, buttons) { await tick(); world.buttons = { ...world.buttons, [view]: buttons }; },
		async onMessage(view, cb) { handlers.view[view] = cb; await tick(); },
		postMessage(view, message) { stats.posts++; stats.postBytes += JSON.stringify(message).length; (world.sent ||= []).push([view, clone(message)]); world.pages[view]?.deliver(message); },
		async show(view, on = true) { world.shown[view] = on; (world.shows ||= []).push([view, on]); },
		async visible(view) { return !!world.shown[view]; },
		async open(view) { stats.dialogs.push([view, world.html[view]]); const answer = world.answers.shift(); return answer ? answer(view, world.html[view]) : { id: 'cancel' }; },
		async showMessageBox(message) { stats.boxes.push(message); return 0; },
		async showToast(t) { stats.toasts.push(t); },
	});

	const fsExtra = {
		writeFile: (f, s) => fs.promises.writeFile(f, s), readJson: async f => JSON.parse(await fs.promises.readFile(f, 'utf8')),
		stat: f => fs.promises.stat(f), createReadStream: (f, o) => fs.createReadStream(f, o),
	};
	const joplin = {
		plugins: { register: p => { world.plugin = p; }, dataDir: async () => profile },
		versionInfo: async () => ({ platform: mobile ? 'mobile' : 'desktop' }),
		require: () => fsExtra,
		window: { loadChromeCssFile: async f => { world.chromeCss = fs.readFileSync(f, 'utf8'); } },
		settings: {
			registerSettings: async defs => { await tick(); world.defs = defs; },
			value: async k => { await tick(); return k in world.stored ? world.stored[k] : world.defs[k].value; },
			setValue: async (k, v) => { stats.setValue++; world.stored[k] = v; },
			globalValue: async k => { if (!(k in global)) throw new Error(`No such setting: ${k}`); return global[k]; },
		},
		views: { get panels() { return makeViews(); }, get dialogs() { return makeViews(); }, menus: { create: async (...a) => world.menus.push(a) } },
		commands: {
			register: async c => { world.registered[c.name] = c; await tick(); },
			execute: async (name, ...args) => {
				stats.ran.push([name, ...clone(args)]);
				if (world.registered[name]) return world.registered[name].execute(...args);
				if (!joplinCommands[name]) throw new Error(`No such command: ${name}`);
				return joplinCommands[name](...args);
			},
		},
		contentScripts: { register: async () => { await tick(); }, onMessage: async (_id, cb) => { handlers.editor = cb; await tick(); } },
		workspace: {
			selectedNote: async () => { await tick(); return clone(db.notes.get(world.selected)) || null; },
			onNoteSelectionChange: async h => { handlers.selection.push(h); await tick(); }, onNoteChange: async h => { handlers.change.push(h); await tick(); },
			onSyncStart: async h => { handlers.syncStart.push(h); await tick(); }, onSyncComplete: async h => { handlers.syncComplete.push(h); await tick(); },
		},
		data,
	};

	// ---- The plugin, in its own context
	const warnings = [];
	const context = vm.createContext({
		joplin, navigator: { platform, userAgent: '' }, console: { ...console, warn: (...a) => warnings.push(a) },
		setTimeout: (f, ms, ...a) => setTimeout(f, (ms || 0) / SPEED, ...a), clearTimeout, Intl, Date, Promise, JSON, Math, URL, TextDecoder, TextEncoder,
	});
	context.globalThis = context;
	vm.runInContext(fs.readFileSync(`${dist}/index.js`, 'utf8'), context, { filename: 'index.js' });
	await world.plugin.onStart();
	if (views) { world.pages.jlide = openPage('jlide'); if (!mobile) world.pages.tabs = openPage('tabs'); await tick(20); }

	Object.assign(world, {
		warnings, global, profile, handlers, joplin, data, openPage, tick, SPEED,
		settle: async (ms = 40) => { await tick(ms); },
		run: (name, ...args) => joplin.commands.execute(name, ...args),
		open: async id => { await select(id); await tick(30); },
		edit: async (id, changes) => { Object.assign(db.notes.get(id), changes, { updated_time: Date.now(), user_updated_time: Date.now() }); db.events.push(id); if (id === world.selected) await fire(handlers.change, { id }); await tick(10); },
		sync: async (withErrors = false) => { await fire(handlers.syncStart); await tick(5); await fire(handlers.syncComplete, { withErrors }); await tick(30); },
		editorSays: m => handlers.editor(m),
		toPlugin: (view, type, ...args) => handlers.view[view]({ type, args }),
		raw: (view, message) => handlers.view[view](message),
		// The panel
		
		$: (s, view = 'jlide') => world.pages[view].document.querySelector(s),
		$$: (s, view = 'jlide') => [...world.pages[view].document.querySelectorAll(s)],
		rows: (view = 'jlide') => [...world.pages[view].document.querySelectorAll('.nav-body .nav-row, .nav-body .nav-empty')].map(r => `${'  '.repeat(+(r.style?.getPropertyValue('--depth') || 0))}${r.querySelector('.fa-caret-down') ? 'v ' : r.querySelector('.fa-caret-right') ? '> ' : ''}${(r.querySelector('.nav-label')?.firstChild || r).textContent}${r.classList.contains('nav-current') ? ' *' : ''}`),
		row: (text, action) => [...world.pages.jlide.document.querySelectorAll(`.nav-body .nav-row${action ? `[data-action=${action}]` : ''}`)].find(r => r.querySelector('.nav-label').firstChild?.textContent === text),
		click: async (el, init = {}) => { el.dispatchEvent(new (el.ownerDocument.defaultView.MouseEvent)('click', { bubbles: true, cancelable: true, ...init })); await tick(40); },
		key: async (el, key, init = {}) => { el.dispatchEvent(new (el.ownerDocument.defaultView.KeyboardEvent)('keydown', { key, bubbles: true, cancelable: true, ...init })); await tick(40); },
		type: async (input, text) => { input.value = text; input.dispatchEvent(new (input.ownerDocument.defaultView.Event)('input', { bubbles: true })); await tick(60); },
		tabs: () => [...world.pages.tabs.document.querySelectorAll('.nav-tab')].map(t => t.querySelector('span').textContent + (t.classList.contains('nav-current') ? ' *' : '')),
		/** Answers the next picker as a user would: types, then presses Enter (or picks the row with this text) */
		pickWith: (typed, rowText) => world.answers.push(async view => {
			const p = openPage(view), form = p.document.querySelector('#nav-pick-form');
			world.lastPicker = p;
			if (typed != null) { form.q.value = typed; form.q.dispatchEvent(new p.window.Event('input', { bubbles: true })); }
			if (rowText) { const r = [...p.document.querySelectorAll('#nav-pick .nav-row')].find(x => !x.hidden && x.textContent.includes(rowText)); r.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true })); }
			await tick(10);
			return { id: 'ok', formData: { pick: { q: form.q.value } } };
		}),
		answer: id => world.answers.push(async () => ({ id })),
	});
	Object.defineProperties(world, { doc: { get: () => world.pages.jlide.document }, win: { get: () => world.pages.jlide.window } });
	return world;
}

module.exports = { boot, tick, SPEED };
