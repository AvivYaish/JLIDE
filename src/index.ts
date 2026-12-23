import joplin from 'api';
import { ContentScriptType, MenuItemLocation, SettingItemType, ToastType } from 'api/types';
import { Heading, headingsOf } from './headings';
import { button, clamp, esc, mac, remember, row, stepKeys, wrap } from './shared';
import { CSS, HIDE_BARS, JOPLIN_CSS } from './styles';

// JLIDE (Joplin Lite IDE). The plugin holds the state; its views (panel.js) draw it, and send what is done in them to `actions`; the
// Markdown editor's part is cursor.ts. Only Joplin's local API: no network code.

interface Tab { id: string; title: string }
const state = {
	mobile: false, commands: {} as Record<string, { label: string, key: string }>, // commands: those the panel shows, with their shortcuts
	folders: [] as any[], trashFolders: [] as any[], tags: [] as any[],
	open: [] as string[], notes: {} as Record<string, any[]>, // open lists ("folders/<id>", "tags/<id>", "trash", "trash/<id>"), and their notes
	noteId: '', headings: [] as Heading[], current: -1, unfolded: [] as number[], // current: the heading at the editor's cursor, or the last one jumped to
	sync: { running: false, time: 0, errors: false },
	// Kept across restarts (see `checked`). tabBar: 0 with two tabs or more, 1 always, 2 never. outlineShare: in thousandths of the panel's height
	tabs: [] as Tab[], sections: ['tags'], outlineShare: 0, tabBar: 0, tabLimit: 10, hideBars: false, lineNumbers: false, // sections: the folded ones
};
type Key = keyof typeof state;
let panel = '', tabBar = '', picker = '', asker = ''; // views. Android: no tab bar, menus or window styles

// ---- Helpers

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
// Functions, not variables: Joplin's API object remembers partial paths, so keeping joplin.views.panels (say) in a variable breaks it
const panels = () => joplin.views.panels, dialogs = () => joplin.views.dialogs;
const run = (name: string, ...args: any[]) => joplin.commands.execute(name, ...args), joplinSetting = (key: string) => joplin.settings.globalValue(key);
/** Tells the user, under JLIDE's name: a toast, or on Android a box */
const notify = (message: string, type = ToastType.Info) => (state.mobile ? dialogs().showMessageBox(`JLIDE: ${message}`) : dialogs().showToast({ message: `JLIDE: ${message}`, type }));
const warn = (e: any) => console.warn('JLIDE:', e), toast = (e: any) => notify(e?.message || e, ToastType.Error);
/** What Joplin calls: a failure is reported, never left unhandled */
const safely = <T extends any[]>(fn: (...args: T)=> any, report: (e: any)=> any = toast) => async (...args: T) => { try { return await fn(...args); } catch (e) { await report(e); } };
const flip = <T>(list: T[], x: T) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);
/** Whether an object has a key itself: "constructor" and the like, which every object inherits, do not count */
const has = (object: object, key: any) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key);

/** An API path; an empty or odd ID is refused, as it could stand for something else */
const path = (p: string) => { if (!/^\w+(\/\w+)*$/.test(p)) throw new Error(`Invalid item: ${p}`); return p.split('/'); };
const get = async (p: string, fields: string[], query: any = {}) => joplin.data.get(path(p), { fields, ...query });
const put = async (p: string, changes: any) => joplin.data.put(path(p), null, changes);
const remove = async (p: string, forGood = false) => joplin.data.delete(path(p), forGood ? { permanent: '1' } : {});
const WITH_TRASH = { include_deleted: '1' }, gone = (e: any) => e?.httpCode === 404 || /not found/i.test(e?.message); // gone: what failed is no longer there
/** A list, page after page of 100 */
async function* pages(p: string, fields: string[], query: any = {}): AsyncGenerator<any[]> {
	for (let page = 1, more = true; more; page++) {
		const { items, has_more } = await get(p, fields, { ...query, page, limit: 100 });
		yield items;
		more = has_more;
	}
}
/** Every page, leaving out the trash (by deleted_time, for what has it) unless asked for */
async function getAll(p: string, fields: string[], query: any = {}) {
	const all: any[] = [];
	for await (const items of pages(p, fields, query)) all.push(...items.filter(i => query.include_deleted || !i.deleted_time));
	return all;
}
/** Like Promise.all, 20 at a time: a big selection or list would otherwise send thousands of requests at once */
async function batched<T, R>(items: T[], fn: (item: T)=> Promise<R>) {
	const out: R[] = [];
	for (let i = 0; i < items.length; i += 20) out.push(...await Promise.all(items.slice(i, i + 20).map(fn)));
	return out;
}

// ---- The views

const sent: Record<string, string> = {}, sentLists: Record<string, string> = {}; // the state and each list of notes, as last sent
let tabBarShown: boolean;
const SORT_ONLY = new Set(['parent_id', 'order', 'user_updated_time', 'user_created_time']);
/** Of listed notes the views get only what they draw, so a save that changes none of it (while typing, say) sends nothing */
const drawn = (field: string, value: any) => (SORT_ONLY.has(field) ? undefined : value);
/** What differs in these keys from what was last sent (kept in `was`); null for what is gone */
function changes(was: Record<string, string>, now: Record<string, any>, keys: string[], only?: typeof drawn) {
	const patch: Record<string, any> = {};
	for (const key of keys) {
		const json = JSON.stringify(now[key], only);
		if (json === was[key]) continue;
		patch[key] = json ? JSON.parse(json) : null;
		if (json) was[key] = json; else delete was[key];
	}
	return patch;
}
/** Sends the views what changed in the state, among these keys or all, and returns it; of the notes, only the lists that changed */
function push(...keys: Key[]) {
	if (!keys.length) keys = Object.keys(state) as Key[];
	const patch = changes(sent, state, keys.filter(k => k !== 'notes'));
	const lists = keys.includes('notes') ? changes(sentLists, state.notes, Object.keys({ ...sentLists, ...state.notes }), drawn) : {};
	if (Object.keys(lists).length) patch.notes = lists;
	if (panel && Object.keys(patch).length) panels().postMessage(panel, { state: patch });
	if (!tabBar || !(patch.tabs || 'noteId' in patch || 'tabBar' in patch)) return patch;
	panels().postMessage(tabBar, { state: { tabs: state.tabs, noteId: state.noteId } });
	const show = [state.tabs.length > 1, true, false][state.tabBar];
	if (show !== tabBarShown) panels().show(tabBar, tabBarShown = show).catch(warn);
	return patch;
}
const inPanel = (act: string) => async () => { await panels().show(panel); panels().postMessage(panel, { act }); };

const SECTIONS = ['outline', 'notes', 'tags'], ID = /^\w+$/;
const within = (value: any, least: number, most: number, unset: number) => clamp(Math.round(+value) || unset, least, most);
const list = (json: string): any[] => { try { const items = JSON.parse(json); return Array.isArray(items) ? items : []; } catch { return []; } };
/** What is kept across restarts, in JLIDE's own settings: each made valid, whatever was stored */
const checked: Partial<Record<Key, (value: any)=> any>> = {
	outlineShare: v => within(v, 0, 1000, 0), tabBar: v => within(v, 0, 2, 0), tabLimit: v => within(v, 1, 100, 10), hideBars: Boolean, lineNumbers: Boolean,
	sections: v => list(v).filter(name => SECTIONS.includes(name)),
	tabs: v => [...new Map<string, Tab>(list(v).filter(t => typeof t?.id === 'string' && ID.test(t.id)).map(t => [t.id, { id: t.id, title: String(t.title ?? '') }])).values()].slice(0, 100),
};
const stored = (value: any) => (typeof value === 'object' ? JSON.stringify(value) : value);
/** Sets what is kept across restarts: all changes to it are made here, so it is written only if it changed (tabs are saved whenever a note is read) */
async function save<K extends Key>(key: K, value: (typeof state)[K]) { state[key] = value; if (key in push(key)) await joplin.settings.setValue(key, stored(value)); }
const flipSection = (name: string) => SECTIONS.includes(name) && save('sections', flip(state.sections, name));
/** Shows the panel, with a section unfolded */
async function showSection(name: string) { await panels().show(panel); if (state.sections.includes(name)) await flipSection(name); }

/** Joplin's own window takes styles only from a file, in the plugin's data folder. One write at a time, so the file is whole when loaded */
let styling: Promise<any> = Promise.resolve();
const styleWindow = () => styling = styling.then(safely(async () => {
	if (state.mobile) return;
	const file = `${await joplin.plugins.dataDir()}/joplin.css`;
	await joplin.require('fs-extra').writeFile(file, JOPLIN_CSS + (state.hideBars ? HIDE_BARS : ''));
	await joplin.window.loadChromeCssFile(file);
}, warn));

let dialogOpen = false;
/** One dialog at a time: a second one (from a menu item, say) is refused, so an answer never goes to another question. HTML in, the answer out */
async function ask(view: string, html: string) {
	if (dialogOpen) return null;
	dialogOpen = true;
	try { await dialogs().setHtml(view, html); return await dialogs().open(view); } finally { dialogOpen = false; }
}
/** Asks before deleting. Not with Joplin's message box: on desktop, Esc there answers OK unless Cancel is called "Cancel" in Joplin's language */
const confirm = async (message: string) => (await ask(asker, `<p style="max-width: 30em">${esc(message)}</p>`))?.id === 'delete';

let picked = -1; // the picker sends its choice as it changes
/**
 * A list to pick from (headings; notebooks, then notes), or, with items null, a text box: go gets the index and the text. In a plugin dialog, Enter
 * or a form submit presses "ok" and Escape "cancel" (both hidden by JOPLIN_CSS). "max-content" lets Joplin size the dialog to it
 */
async function pick(placeholder: string, items: { text: string, num?: string, depth?: number }[] | null, go: (index: number, typed: string)=> any) {
	const rows = (items || []).map(({ text, num, depth = 0 }, i) => row(`role="option" data-id="${i}"`, depth, text, { before: num ? `<span class="nav-num">${num}</span>` : '' }));
	const buttons = state.mobile ? '' : button('type="submit"', 'check', 'Go (Enter)') + button('type="button" data-cancel', 'times', 'Cancel (Esc)');
	picked = -1;
	const answer = await ask(picker, `<style>${CSS} #joplin-plugin-content { width: max-content; }</style><form id="nav-pick-form" name="pick">
		<div class="nav-top"><input class="nav-search" name="q" placeholder="${esc(placeholder)}" autocomplete="off">${buttons}</div><div id="nav-pick" role="listbox">${rows.join('')}</div></form>`);
	const index = picked;
	if (answer?.id !== 'ok' || (items && !items[index])) return;
	await sleep(150); // once it has closed
	await go(index, String(answer.formData?.pick?.q ?? ''));
}

// ---- Notebooks, tags and their notes

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' }), byTitle = (a: any, b: any) => collator.compare(a.title, b.title);
const NOTE_FIELDS = ['id', 'title', 'parent_id', 'is_todo', 'todo_completed', 'order', 'deleted_time', 'user_updated_time', 'user_created_time'];
const FOLDER_FIELDS = ['id', 'title', 'parent_id', 'deleted_time', 'icon'], MANY = 500; // MANY: Joplin takes seconds to list a tag with more notes, so only opening it does

let sorting: Record<string, any> = {};
async function loadSorting() {
	const keys = ['notes.sortOrder.field', 'notes.sortOrder.reverse', 'notes.perFolderSortOrderEnabled', 'notes.perFolderSortOrders', 'uncompletedTodosOnTop', 'showCompletedTodos', 'folders.sortOrder.reverse'];
	sorting = Object.fromEntries(await Promise.all(keys.map(async k => [k, await joplinSetting(k).catch((): any => undefined)])));
}
/**
 * A list's notes in the order Joplin is set to show them (the API cannot sort a tag's): its sort field and direction (a notebook's own, if it has one),
 * to-dos not done first if so set, done ones left out if so set, and ties broken as Joplin breaks them
 */
function inOrder(notes: any[], key: string) {
	const folderId = key.split('/')[1], own = sorting['notes.perFolderSortOrderEnabled'] !== false && sorting['notes.perFolderSortOrders'] || {};
	const field = own[`${folderId}$field`] || sorting['notes.sortOrder.field'] || 'user_updated_time';
	const reverse = own[`${folderId}$field`] ? !!own[`${folderId}$reverse`] : sorting['notes.sortOrder.reverse'] !== false;
	const compare = (a: any, b: any, f: string) => (f === 'title' ? byTitle(a, b) : +(a[f] > b[f]) - +(a[f] < b[f])), order = field === 'order' ? ['order', 'user_created_time'] : [field];
	const onTop = (n: any) => +!!(sorting.uncompletedTodosOnTop !== false && n.is_todo && !n.todo_completed);
	const way = reverse || field === 'order' ? -1 : 1;
	return notes.filter(n => sorting.showCompletedTodos !== false || !n.is_todo || !n.todo_completed).sort((a, b) => onTop(b) - onTop(a)
		|| order.reduce((r, f) => r || way * compare(a, b, f), 0) || ['user_updated_time', 'user_created_time', 'title', 'id'].reduce((r, f) => r || compare(a, b, f), 0));
}

/** The trash as Joplin shows it: a deleted notebook holds the deleted notes and notebooks it had; the rest is at its top (the last 100 deleted) */
async function loadTrash() {
	const deleted = async (type: string, fields: string[]) => (await get(type, fields, { ...WITH_TRASH, order_by: 'deleted_time', order_dir: 'DESC', limit: 100 })).items.filter((i: any) => i.deleted_time);
	const [folders, notes] = await Promise.all([deleted('folders', FOLDER_FIELDS), deleted('notes', NOTE_FIELDS)]), ids = new Set(folders.map((f: any) => f.id));
	const lists: Record<string, any[]> = {};
	for (const n of notes) (lists[ids.has(n.parent_id) ? `trash/${n.parent_id}` : 'trash'] ||= []).push(n);
	state.trashFolders = folders.sort(byTitle);
	state.notes = { ...Object.fromEntries(Object.entries(state.notes).filter(([k]) => !k.startsWith('trash'))), ...lists };
}
const listNotes = async (key: string) => inOrder(await getAll(`${key}/notes`, NOTE_FIELDS), key);
async function loadList(key: string) {
	if (key === 'trash') return loadTrash();
	const notes = await listNotes(key);
	state.notes[key] = notes; // (not in one step: loading the trash meanwhile puts a new object in state.notes)
	if (!notes.length) state.tags = state.tags.filter(t => `tags/${t.id}` !== key); // an empty tag is not shown
}
const close = (keys: string[]) => { state.open = state.open.filter(k => !keys.includes(k)); for (const k of keys) delete state.notes[k]; };
/** Reads open lists again (the trash as a whole); one that cannot be read (deleted for good, say), or was closed meanwhile, is closed */
async function reload(keys: string[]) {
	await batched([...new Set(keys.map(k => (k.startsWith('trash') ? 'trash' : k)))], key => loadList(key).catch(() => close([key])));
	close(keys.filter(k => !state.open.includes(k)));
	push();
}
/** Open lists, without tags of more than `most` notes (-1: without tags) */
const lists = (most = Infinity) => state.open.filter(k => !k.startsWith('tags/') || (state.notes[k]?.length ?? 0) <= most);

const holds = (key: string, id: string) => !!state.notes[key]?.some(n => n.id === id);
/** After a note changed: open lists that hold it are changed in place (so a save while typing reads nothing); only the trash, or a notebook it is new in, is read */
async function updateNote(note: any) {
	const home = `folders/${note.parent_id}`, inTrash = Object.keys(state.notes).some(k => k.startsWith('trash') && holds(k, note.id)), line = Object.fromEntries(NOTE_FIELDS.map(f => [f, note[f]]));
	const moved = state.open.filter(k => (k === 'trash' ? note.deleted_time || inTrash : k === home && !note.deleted_time && !holds(k, note.id)));
	if (moved.length) await reload(moved);
	for (const k of state.open) if (!k.startsWith('trash') && holds(k, note.id)) {
		const stays = !note.deleted_time && (k === home || k.startsWith('tags/'));
		state.notes[k] = inOrder(state.notes[k].flatMap(n => (n.id !== note.id ? [n] : stays ? [line] : [])), k);
	}
	push();
}

async function loadFolders() {
	state.folders = (await getAll('folders', FOLDER_FIELDS)).sort((a, b) => byTitle(a, b) * (sorting['folders.sortOrder.reverse'] ? -1 : 1));
}
/**
 * Like Joplin's sidebar, only tags on a note outside the trash. Asking takes Joplin as long as the tag has notes, so one already shown is not asked again (it goes
 * when opened and found empty, or as Joplin restarts), and Joplin's quick search is asked first; its index can lag, so only its yes counts
 */
async function loadTags() {
	const tags = (await getAll('tags', ['id', 'title'])).sort(byTitle), shown = new Set(state.tags.map(t => t.id));
	const found = async (title: string) => !/["*]/.test(title) && (await get('search', ['id'], { query: `tag:"${title}"`, limit: 1 }).catch(() => ({ items: [] }))).items.length > 0;
	const kept = await batched(tags, async t => shown.has(t.id) || await found(t.title) || (await get(`tags/${t.id}/notes`, ['deleted_time'], { limit: 100 })).items.some((n: any) => !n.deleted_time));
	state.tags = tags.filter((_, i) => kept[i]);
}
/** After JLIDE moved or deleted something */
async function settle(mostTagNotes = Infinity) { await Promise.all([loadFolders(), pruneTabs()]); await reload(lists(mostTagNotes)); }

// ---- The open note, its headings, and tabs: every note opened, from anywhere, gets a tab next to the current one

const tabIndex = (id = state.noteId) => state.tabs.findIndex(t => t.id === id);
let target = '', steppedAt = 0, opening: Promise<any> = Promise.resolve();
/** The open note, or, during quick steps, the one they are on their way to (else each would start from the same note) */
const here = () => (target && Date.now() - steppedAt < 2000 ? target : state.noteId);
/** Every note JLIDE opens: one at a time, in order, skipping those a later one has passed already; one that Joplin leaves unanswered holds the rest 3 s at most */
function openNote(id: string) {
	target = id;
	steppedAt = Date.now();
	return opening = opening.catch(warn).then(() => (!target || target === id) && Promise.race([run('openNote', id), sleep(3000)]));
}
const dismiss = () => state.mobile && run('dismissPluginPanels'); // Android: the panel covers the note
const showTab = (i: number) => state.tabs[i] && openNote(state.tabs[i].id);
const stepTab = (by: number) => showTab(wrap(tabIndex(here()), by, state.tabs.length));
const stepHeading = (by: number) => jumpTo(wrap(state.current, by, state.headings.length));
/** The previous or next note among those the panel shows in open notebooks (sub-notebooks first, as there) */
function stepNote(by: number) {
	const shown = (parent = ''): any[] => state.folders.filter(f => f.parent_id === parent && state.open.includes(`folders/${f.id}`)).flatMap(f => [...shown(f.id), ...(state.notes[`folders/${f.id}`] || [])]);
	const notes = shown();
	return notes.length && openNote(notes[wrap(notes.findIndex(n => n.id === here()), by, notes.length)].id);
}

const closedTabs: string[] = []; // most recent last
function dropTab(i: number) { closedTabs.push(state.tabs.splice(i, 1)[0].id); if (closedTabs.length > 100) closedTabs.shift(); }
/** Past the limit, the first tabs close (and can reopen), never the current one */
function saveTabs() {
	while (state.tabs.length > state.tabLimit) dropTab(state.tabs[0].id === state.noteId ? 1 : 0);
	return save('tabs', state.tabs);
}
async function closeTab(id = state.noteId) { // the next tab, or else the previous one, replaces a closed current tab
	const i = tabIndex(id);
	if (i < 0) return;
	dropTab(i);
	await saveTabs();
	if (id === state.noteId) await showTab(Math.min(i, state.tabs.length - 1));
}
/** A tab as its note is now; null if the note is gone or in the trash; unchanged if that cannot be told */
const tabNow = (tab: Tab): Promise<Tab> => get(`notes/${tab.id}`, ['title', 'deleted_time']).then(n => (n.deleted_time ? null : { id: tab.id, title: n.title }), e => (gone(e) ? null : tab));
async function pruneTabs() {
	const now = new Map(await batched([...state.tabs], async t => [t.id, await tabNow(t)] as [string, Tab]));
	await save('tabs', state.tabs.map(t => (now.has(t.id) ? now.get(t.id) : t)).filter(t => t)); // (one opened meanwhile stays)
}
async function reopenTab() {
	while (closedTabs.length) {
		const id = closedTabs.pop();
		if (tabIndex(id) < 0 && await tabNow({ id, title: '' })) return openNote(id); // (not one that is open again)
	}
}

let noteLoads = 0;
const unfolded = new Map<string, number[]>(); // note ID -> its unfolded headings (all folded at first), for the last 500 notes
const setUnfolded = (open: number[]) => { state.unfolded = remember(unfolded, state.noteId, open, 500); push('unfolded'); };
/** Reads and shows the open note. Only the latest call counts: when notes are switched quickly, an older answer can come last */
async function loadNote() {
	const load = ++noteLoads, note = await joplin.workspace.selectedNote();
	if (load !== noteLoads) return;
	const previous = tabIndex();
	if (note?.id !== state.noteId) Object.assign(state, { noteId: note?.id || '', current: -1, unfolded: unfolded.get(note?.id) || [] });
	state.headings = note ? headingsOf(note) : [];
	if (note?.id === target) target = ''; // the steps arrived
	if (note && !note.deleted_time) { // (a note in the trash gets no tab)
		if (tabIndex() < 0) state.tabs.splice(previous + 1, 0, { id: note.id, title: '' });
		state.tabs[tabIndex()].title = note.title;
	}
	push('noteId', 'current', 'unfolded', 'headings');
	await saveTabs();
	return note;
}

let jumpedAt = 0;
async function jumpTo(index: number, focusNote = false) {
	const heading = state.headings[index];
	if (!heading) return;
	state.current = index;
	jumpedAt = Date.now();
	push('current');
	await dismiss();
	if (!state.mobile && focusNote) await run('focusElementNoteBody'); // first, as it can move the view
	// By line in the Markdown editor (the viewer of split view follows); otherwise, or if Android's editor turns out to be closed, by anchor
	const inEditor = state.mobile || (await joplinSetting('editor.codeView') && (await joplinSetting('noteVisiblePanes')).includes('editor'));
	const byAnchor = () => run('scrollToHash', heading.slug);
	await (inEditor ? run('editor.execCommand', { name: 'jlideGoToLine', args: [heading.line] }).catch(byAnchor) : byAnchor());
}

// ---- Reading again: no polling. All when another note opens and after syncs; what holds the open note when it changes

let changeCursor = '';
/** The notes that changed since last asked, from Joplin's change log (which logs notes only: not notebooks, tags or tagging); null when it cannot say, or they are many */
async function changedNotes() {
	const ids = new Set<string>();
	for (let more = true; more;) {
		const was = changeCursor, r = await joplin.data.get(['events'], was ? { cursor: was } : {}).catch((): any => null);
		changeCursor = r?.cursor ?? '';
		for (const { item_id } of r?.items || []) ids.add(item_id);
		if (!r || !was || ids.size > 20 || ![...ids].every(id => typeof id === 'string' && ID.test(id))) return null;
		more = r.has_more;
	}
	return [...ids];
}
/** Shows one note that changed as it is now, in open lists and tabs: it alone is read, not its whole notebook. One deleted for good leaves them */
async function showChange(id: string) {
	const note = await get(`notes/${id}`, NOTE_FIELDS).catch(e => { if (!gone(e)) throw e; });
	await updateNote(note || { id, deleted_time: 1 });
	if (tabIndex(id) >= 0) await save('tabs', state.tabs.flatMap(t => (t.id !== id ? [t] : note && !note.deleted_time ? [{ id, title: note.title }] : [])));
}
let refreshing: Promise<void> = null, again = false, unchecked = false, checkAll = false, checking: any;
/**
 * One at a time: calls meanwhile make it run once more (quick note switches do not pile up). The notes the log names are shown at once, each read alone;
 * then, 2 s after the last call, all open notebooks and tabs are read again: the log may come late, or miss a change. All at once if the log cannot say
 */
function refresh() {
	again = true;
	clearTimeout(checking);
	return refreshing ||= (async () => {
		while (again) {
			again = false;
			const before = JSON.stringify(sorting), [note] = await Promise.all([loadNote(), loadSorting()]), resorted = JSON.stringify(sorting) !== before;
			const ids = await changedNotes(), all = checkAll || resorted || !ids;
			checkAll = false;
			await Promise.all([loadFolders(), all && pruneTabs()]);
			if (all) await reload(lists(-1)); // (tags are slow)
			else await batched(ids, showChange);
			unchecked = !all && (unchecked || ids.length > 0);
			if (note) await updateNote(note); else push(); // (one just made may not be in the log yet)
		}
	})().finally(() => {
		refreshing = null;
		if (unchecked) checking = setTimeout(() => { checkAll = true; void safely(refresh, warn)(); }, 2000);
	});
}

// ---- Deleting unused attachments

let cleaning: Promise<any> = null; // one at a time
/**
 * After asking, deletes every attachment that no note links to: no note's text has its ID (notes in the trash and conflicts included). The notes
 * themselves are read, as Joplin's indexes of links and of search lag behind syncs and edits, and cannot read encrypted or locked notes. So it waits
 * while any note is still encrypted or locked, while a sync runs and, with sync on, until a sync has completed without errors. Attachments younger than
 * a week are kept: another device may not have uploaded their note yet. The API cannot see note history: the dialog says so
 */
async function clean() {
	const { sync } = state, started = Date.now();
	if (sync.running || ((await joplinSetting('sync.target')) && (!sync.time || sync.errors))) return notify('Sync without errors first');
	const unused = new Set<string>((await getAll('resources', ['id', 'created_time'])).filter(r => started - r.created_time > 7 * 86400000).map(r => r.id));
	/**
	 * Leaves out of unused what notes link to: all notes, or those changed since a time (newest first). False if a note cannot be read. A note deleted
	 * for good meanwhile shifts the pages, which then skip a note: so all IDs are listed after, and those not seen are read one by one
	 */
	const spareLinked = async (since = 0) => {
		const query = { ...WITH_TRASH, include_conflicts: '1', ...(since ? { order_by: 'updated_time', order_dir: 'DESC' } : {}) };
		const fields = ['id', 'body', 'encryption_applied', 'updated_time'], seen = new Set<string>();
		const spare = async (n: any) => {
			seen.add(n.id);
			if (n.encryption_applied || n.body === 'The content of this note is locked') { await notify('Unlock encrypted or locked notes first'); return false; }
			for (const id of (n.body || '').match(/[0-9a-f]{32}/g) || []) unused.delete(id);
			return true;
		};
		if (!unused.size) return true;
		for await (const items of pages('notes', fields, query)) {
			for (const n of items) if (!await spare(n)) return false;
			if (!items.every(n => n.updated_time >= since)) break;
		}
		for (const { id, updated_time } of await getAll('notes', ['id', 'updated_time'], query)) if (!seen.has(id) && updated_time >= since) {
			const n = await get(`notes/${id}`, fields).catch(e => { if (!gone(e)) throw e; });
			if (n && !await spare(n)) return false;
		}
		return true;
	};
	if (!await spareLinked()) return;
	await batched([...unused], async id => { if ((await get(`resources/${id}/notes`, ['id'])).items.length) unused.delete(id); }); // to be sure, those Joplin's index links too
	if (!unused.size) return notify('No unused attachments');
	if (!await confirm(`Delete ${unused.size} unused attachment(s)? Note history loses them too. This cannot be undone.`)) return;
	if (!await spareLinked(started - 60000)) return; // again: a link added meanwhile keeps its attachment
	let deleted = 0, failed = 0;
	for (const id of unused) if (state.sync === sync) await remove(`resources/${id}`).then(() => deleted++, () => failed++); // one at a time; none once a sync has run
	const kept = unused.size - deleted - failed;
	await notify(`Deleted ${deleted} unused attachment(s)${failed ? `; ${failed} could not be deleted` : ''}${kept ? `; ${kept} kept: a sync ran meanwhile` : ''}`, failed ? ToastType.Error : ToastType.Success);
}

// ---- Commands

const foldHeadings = async () => { await showSection('outline'); setUnfolded(state.unfolded.length ? [] : state.headings.map((_, i) => i)); };
async function foldNotebooks() { // all folded if any is open, else all open
	await showSection('notes');
	const open = state.open.filter(k => k.startsWith('folders/')), all = state.folders.map(f => `folders/${f.id}`);
	if (open.length) close(open); else state.open.push(...all);
	await reload(open.length ? [] : all);
}
const toggleSection = (name: string) => async () => { await panels().show(panel); await flipSection(name); };
const pickHeading = () => { const { headings } = state; return pick('Go to heading', headings, i => jumpTo(state.headings.indexOf(headings[i]), true)); }; // (none if the note changed meanwhile)
async function pickNote() { // a notebook, by its path (Projects / Sub), then one of its notes
	const paths = (parent = '', prefix = ''): any[] => state.folders.filter(f => f.parent_id === parent).flatMap(f => [{ key: `folders/${f.id}`, text: prefix + f.title }, ...paths(f.id, `${prefix}${f.title} / `)]);
	const folders = paths();
	await pick('Go to notebook', folders, async i => {
		const { key, text } = folders[i], notes = await listNotes(key);
		await pick(`Go to a note in ${text}`, notes.map(n => ({ text: n.title })), j => actions.open(notes[j].id));
	});
}
const setTabLimit = () => pick(`Max tabs, 1 to 100 (now ${state.tabLimit})`, null, async (_, typed) => {
	const limit = Math.round(+typed);
	if (!(limit >= 1 && limit <= 100)) return notify('Type a number from 1 to 100');
	await save('tabLimit', limit);
	await saveTabs();
});

/** Name, label, default shortcut (all changeable in Keyboard Shortcuts), and what JLIDE's do; the last ones are Joplin's, for the panel's buttons */
const commands: [string, string, string, (()=> any)?][] = [
	['jlide.toggle', 'show or hide the panel', 'CmdOrCtrl+Shift+A', async () => panels().show(panel, !await panels().visible(panel))],
	['jlide.menu', 'show or hide the panel\'s menu', mac ? 'Ctrl+Cmd+M' : 'Ctrl+Shift+W', inPanel('menu')], // (Cmd+Shift+Q logs out on macOS)
	['jlide.search', 'search all notes', mac ? 'Cmd+Option+F' : 'Ctrl+Shift+F', inPanel('search')],
	['jlide.toggleOutline', 'fold or unfold the outline', 'CmdOrCtrl+Shift+H', toggleSection('outline')], // (Ctrl+Shift+O is Joplin's)
	['jlide.foldHeadings', 'fold or unfold all headings', 'CmdOrCtrl+Shift+J', foldHeadings],
	['jlide.toggleNotes', 'fold or unfold the notes', 'CmdOrCtrl+Shift+X', toggleSection('notes')],
	['jlide.foldNotebooks', 'fold or unfold all notebooks', 'CmdOrCtrl+Shift+C', foldNotebooks],
	['jlide.toggleTags', 'fold or unfold the tags', '', toggleSection('tags')], // (no free key that is safe everywhere: set one in Keyboard Shortcuts)
	['jlide.gotoHeading', 'go to heading', 'CmdOrCtrl+Shift+E', pickHeading],
	['jlide.gotoNote', 'go to note by notebook', 'CmdOrCtrl+Shift+R', pickNote], // (Ctrl+Shift+D duplicates a line)
	['jlide.previousNote', 'previous note', `${stepKeys}+Shift+Left`, () => stepNote(-1)],
	['jlide.nextNote', 'next note', `${stepKeys}+Shift+Right`, () => stepNote(1)],
	['jlide.previousHeading', 'previous heading', `${stepKeys}+Left`, () => stepHeading(-1)],
	['jlide.nextHeading', 'next heading', `${stepKeys}+Right`, () => stepHeading(1)],
	['jlide.nextTab', 'next tab', 'Ctrl+Tab', () => stepTab(1)],
	['jlide.previousTab', 'previous tab', 'Ctrl+Shift+Tab', () => stepTab(-1)],
	['jlide.closeTab', 'close tab', mac ? 'Cmd+Option+W' : 'Ctrl+F4', () => closeTab()], // (Cmd+W closes Joplin's window)
	['jlide.reopenTab', 'reopen closed tab', 'CmdOrCtrl+Alt+Shift+T', reopenTab], // (Ctrl+Shift+T inserts the time)
	['jlide.clean', 'delete unused attachments', '', () => cleaning ||= clean().finally(() => { cleaning = null; })],
	['jlide.lineNumbers', 'show or hide line numbers', mac ? 'Cmd+Option+Y' : 'Ctrl+Shift+Y', async () => {
		await save('lineNumbers', !state.lineNumbers);
		await run('editor.execCommand', { name: 'jlideLineNumbers', args: [state.lineNumbers] }).catch(warn); // (no Markdown editor open)
	}],
	['jlide.bars', 'show or hide note bars', mac ? 'Ctrl+Cmd+B' : 'Ctrl+Shift+Q', async () => { await save('hideBars', !state.hideBars); await styleWindow(); }],
	['jlide.tabBar', 'tab bar: with 2+ tabs, always or never', '', () => save('tabBar', (state.tabBar + 1) % 3)],
	['jlide.tabLimit', 'how many tabs can be open', '', setTabLimit],
	['synchronize', 'synchronize', 'CmdOrCtrl+S'],
	['newNote', 'new note, in the open note\'s notebook', 'CmdOrCtrl+N'],
	['newFolder', 'new notebook', ''],
	['setTags', 'tags of the open note', mac ? 'Option+Cmd+T' : 'Ctrl+Alt+T'],
	['emptyTrash', 'empty trash', ''],
	['toggleMenuBar', 'show or hide Joplin\'s menu bar', 'Ctrl+Shift+M'],
];
/** The commands with their shortcuts as set in Keyboard Shortcuts: Joplin keeps the changed ones in a file; a missing or odd one is ignored */
async function describeCommands() {
	const changed = state.mobile ? [] : await joplinSetting('profileDir').then(dir => joplin.require('fs-extra').readJson(`${dir}/keymap-desktop.json`)).catch((): any => null);
	const own = new Map<string, any>((Array.isArray(changed) ? changed : []).map(k => [k?.command, k?.accelerator]));
	for (const [name, label, accelerator] of commands) {
		const key = own.has(name) ? own.get(name) : accelerator;
		state.commands[name] = { label, key: typeof key === 'string' ? key.slice(0, 100).replace('CmdOrCtrl', mac ? 'Cmd' : 'Ctrl').replace(/\bLeft$/, '←').replace(/\bRight$/, '→') : '' };
	}
}

/** For Android and iOS, where plugins have no shortcuts of their own: the commands whose keys the Markdown editor handles (cursor.ts), by key as CodeMirror names it */
const editorKeys = () => Object.fromEntries(commands.filter(([name, , key]) => key && /^jlide\.(goto|fold|toggle.|lineNumbers|(previous|next)(Heading|Note))/.test(name)).map(([name, , key]) =>
	[key.replace('CmdOrCtrl', 'Mod').replace('Option', 'Alt').replace(/(Left|Right)$/, 'Arrow$1').replace(/\+(\w)$/, (_, letter) => `+${letter.toLowerCase()}`).replace(/\+/g, '-'), name.slice(6)]));

// ---- What the views ask for (panel.js)

/** All notebooks by ID, in the trash too (fresh data: the panel may be older), and those from one up to the top: null if a sync left them in a loop */
async function readFolders() {
	const all = new Map<string, any>((await getAll('folders', [...FOLDER_FIELDS, 'share_id'], WITH_TRASH)).map(f => [f.id, f]));
	return { all, upFrom: (id: string) => { const up = new Set<string>(); for (; all.has(id); id = all.get(id).parent_id) { if (up.has(id)) return null; up.add(id); } return [...up]; } };
}

const actions: Record<string, (...args: any[])=> any> = {
	ready: () => state,
	open: async (id: string) => { await openNote(id); await dismiss(); },
	async command(name: string, ...args: any[]) { // only those the panel uses
		if (!has(state.commands, name) && !/^(deleteNote|permanentlyDeleteNote|openFolderDialog|renameTag|focusElementNoteTitle)$/.test(name)) return;
		if (name === 'deleteNote') { // Joplin's own does not ask
			const [ids] = args;
			if (!Array.isArray(ids) || !ids.length) return;
			if (!await confirm(`Move ${ids.length === 1 ? `"${(await get(`notes/${ids[0]}`, ['title'])).title}"` : `${ids.length} notes`} to the trash?`)) return;
		}
		await run(name, ...args);
		if (/deleteNote|emptyTrash/i.test(name)) await settle();
	},
	pick: (index: number) => { picked = index; },
	search: (query: string) => get('search', NOTE_FIELDS, { query: query.slice(0, 1000), limit: 50 }).then(r => r.items, () => 'Invalid search'),
	section: flipSection,
	outlineShare: (share: number) => save('outlineShare', checked.outlineShare(share)),
	fold: (index: string) => state.headings[+index] && setUnfolded(flip(state.unfolded, +index)),
	jump: (index: string) => jumpTo(+index),
	/** Opens or closes a notebook, tag or the trash */
	async toggle(key: string) {
		if (!/^(trash|(folders|tags|trash)\/\w+)$/.test(key)) return;
		if (state.open.includes(key)) { close([key]); return push(); }
		state.open.push(key);
		await reload([key]);
	},
	closeTab,
	async moveTab(id: string, to: string, after: boolean) {
		if (id === to || tabIndex(id) < 0 || tabIndex(to) < 0) return;
		const [tab] = state.tabs.splice(tabIndex(id), 1);
		state.tabs.splice(tabIndex(to) + +after, 0, tab);
		await saveTabs();
	},
	/** Into a notebook, out of the trash too. As Joplin's own move: a note keeps its modified time and takes the notebook's share */
	async moveNotes(ids: string[], folderId: string) {
		const target = () => get(`folders/${folderId}`, ['share_id', 'deleted_time']), { share_id, deleted_time } = await target(), was = new Map<string, any>();
		if (deleted_time) return notify('To trash notes, delete them'); // not into the trash: they would vanish
		const moved = await batched(ids, id => (async () => {
			const note = await get(`notes/${id}`, ['parent_id', 'deleted_time', 'share_id', 'user_updated_time']);
			was.set(id, note);
			await put(`notes/${id}`, { parent_id: folderId, deleted_time: 0, share_id: share_id || '', user_updated_time: note.user_updated_time });
		})().then(() => true, () => false));
		const trashed = (await target()).deleted_time, failed = moved.filter(ok => !ok).length;
		if (trashed) await batched([...was], ([id, note]) => put(`notes/${id}`, note).catch(warn)); // by a sync meanwhile: the notes go back, or else they would vanish in it
		await settle(MANY);
		if (trashed) return notify('The notebook was trashed meanwhile: notes not moved');
		if (failed) throw new Error(`${failed} of ${ids.length} notes not moved`);
	},
	/** Into another notebook, or to the top level (to: ""); out of the trash too (restored with what was deleted with it). As Joplin's own move: never the top of a shared notebook */
	async moveFolder(id: string, to: string) {
		if ((await get(`folders/${id}`, ['deleted_time'])).deleted_time) await run('restoreFolder', [id]);
		const { all, upFrom } = await readFolders(), folder = all.get(id), up = upFrom(to);
		// Not into itself, its sub-notebooks, the trash, or notebooks a sync left in a loop: it would vanish
		const bad = !folder || (to && !all.has(to)) || !up || up.some(f => f === id || all.get(f).deleted_time), sharedTop = folder?.share_id && !folder.parent_id;
		if (bad || sharedTop) await notify(sharedTop ? 'Cannot move the top of a shared notebook' : 'Cannot move notebook to this location', ToastType.Error);
		else await put(`folders/${id}`, { parent_id: to, ...(folder.share_id && !to ? { share_id: '' } : {}) }); // (at the top, a shared sub-notebook leaves its share)
		await settle(MANY);
	},
	/** With all it holds, to the trash or for good, after asking */
	async deleteFolder(id: string, forGood = false) {
		const { all, upFrom } = await readFolders(), what = `"${all.get(id)?.title}" and everything in it`;
		if (!all.has(id)) return settle(MANY); // already gone
		if (!upFrom(id)) return notify('A sync left this notebook in a loop: Joplin cannot delete it', ToastType.Error);
		const inbox = id === (await joplinSetting('sync.10.inboxId')) ? ' It is your Joplin Cloud inbox: recent email to it may be lost.' : '';
		if (!await confirm((forGood ? `Permanently delete ${what}? This cannot be undone.` : `Move ${what} to the trash?`) + inbox)) return;
		try { // for good, the notes under it too, also those already in the trash: Joplin's own delete leaves them
			for (const f of forGood ? all.keys() : []) if (upFrom(f)?.includes(id)) await batched(await getAll(`folders/${f}/notes`, ['id'], WITH_TRASH), n => remove(`notes/${n.id}`, true));
			await remove(`folders/${id}`, forGood);
		} finally { await settle(); } // (also if it failed halfway)
	},
	async toggleTodo(id: string, done: boolean) { await put(`notes/${id}`, { todo_completed: done ? Date.now() : 0 }); await updateNote(await get(`notes/${id}`, NOTE_FIELDS)); },
	/** After Joplin's tags or rename box. A tag of many notes, slow to list, only gets the open note added or removed */
	async reload() {
		await Promise.all([loadTags(), loadFolders()]);
		await reload(lists(MANY)); // (after the tags: reading a tag's notes drops it if empty)
		const note = state.noteId && await get(`notes/${state.noteId}`, NOTE_FIELDS), mine = note ? (await getAll(`notes/${note.id}/tags`, ['id'])).map(t => `tags/${t.id}`) : [];
		for (const k of state.open.filter(k => !lists(MANY).includes(k))) state.notes[k] = inOrder([...state.notes[k].filter(n => n.id !== note?.id), ...(mine.includes(k) && !note.deleted_time ? [note] : [])], k);
		push();
	},
	/** Plugins are only told that a sync had errors; Joplin writes them to log.txt: that sync's warnings, in its last megabyte (it can reach 100) */
	async syncError() {
		if (state.mobile) return 'On Android, see the log in Joplin\'s settings.';
		const file = `${await joplinSetting('profileDir')}/log.txt`, fs = joplin.require('fs-extra'), { size } = await fs.stat(file);
		let log = '';
		for await (const part of fs.createReadStream(file, { start: Math.max(0, size - 1e6), encoding: 'utf8' })) log += part;
		const warnings = log.slice(log.lastIndexOf('There was some errors:')).split('\n').slice(1).map(l => l.split('Synchronizer: [warn] ')[1]).filter(l => l);
		return warnings.slice(0, 20).join('\n') || `No error details in ${file}`;
	},
};

/** From a view: an action and its arguments; anything else is ignored */
const onViewMessage = safely((m: any) => (has(actions, m?.type) && Array.isArray(m.args) ? actions[m.type](...m.args) : undefined));

/** From the Markdown editor (cursor.ts): one of JLIDE's commands to run; as it starts, what it needs to know; or the cursor's line */
function onEditorMessage(m: any) {
	if (m?.command) return has(state.commands, `jlide.${m.command}`) && run(`jlide.${m.command}`);
	if (m?.start) return { lineNumbers: state.lineNumbers, keys: state.mobile ? editorKeys() : {} };
	if (!(m?.line >= 0)) return;
	if (Date.now() - jumpedAt < 1000) return; // just after a jump, Joplin may move the cursor (into a tall table above)
	state.current = state.headings.reduce((last, h, i) => (h.line <= m.line ? i : last), -1); // the last heading at or above the cursor
	push('current');
}

joplin.plugins.register({
	onStart: async () => {
		state.mobile = (await joplin.versionInfo()).platform === 'mobile';
		const keys = Object.keys(checked) as Key[], types: Record<string, SettingItemType> = { number: SettingItemType.Int, boolean: SettingItemType.Bool, object: SettingItemType.String };
		await joplin.settings.registerSettings(Object.fromEntries(keys.map(k => [k, { value: stored(state[k]), type: types[typeof state[k]], public: false, label: k }])));
		await Promise.all(keys.map(async k => { (state as any)[k] = checked[k](await joplin.settings.value(k)); }));
		await Promise.all([styleWindow(), describeCommands()]);

		const addPanel = async (id: string, element: string) => { const view = await panels().create(id); await panels().setHtml(view, `<style>${CSS}</style><div id="${element}"></div>`); return view; };
		panel = await addPanel('jlide', 'nav-app');
		if (!state.mobile) tabBar = await addPanel('tabs', 'nav-tabs'); // above the note once put there in View > Change application layout
		[picker, asker] = await Promise.all(['headingPicker', 'confirm'].map(id => dialogs().create(id)));
		const own = commands.filter(([, , , execute]) => execute);
		await Promise.all([ // what does not wait for one another, together: each is a round trip to Joplin
			...[picker, asker].map(dialog => dialogs().setFitToContent(dialog, true)),
			dialogs().setButtons(asker, [{ id: 'delete', title: 'Delete' }, { id: 'cancel' }]), // no "ok": Enter does not delete
			...[panel, tabBar, picker].filter(v => v).map(async view => { await panels().onMessage(view, onViewMessage); await panels().addScript(view, './panel.js'); }), // (works for dialogs too)
			joplin.contentScripts.register(ContentScriptType.CodeMirrorPlugin, 'jlideCursor', './cursor.js').then(() => joplin.contentScripts.onMessage('jlideCursor', onEditorMessage)),
			...own.map(([name, label, , execute]) => joplin.commands.register({ name, label: `JLIDE: ${label}`, execute: safely(execute) })),
		]);
		if (!state.mobile) await joplin.views.menus.create('jlide-menu', 'JLIDE', own.map(([commandName, , key]) => ({ commandName, accelerator: key || undefined })), MenuItemLocation.Tools);

		await Promise.all([
			joplin.workspace.onNoteSelectionChange(safely(refresh, warn)),
			joplin.workspace.onNoteChange(safely(async () => { const note = await loadNote(); if (note) await updateNote(note); }, warn)),
			joplin.workspace.onSyncStart(() => { state.sync = { ...state.sync, running: true }; push('sync'); }),
			// Its result at once; a second later (Joplin logs note changes in the background) all again, as at a note switch, and tags
			joplin.workspace.onSyncComplete(safely(async ({ withErrors }: any) => {
				state.sync = { running: false, time: Date.now(), errors: !!withErrors };
				push('sync');
				await sleep(1000);
				await Promise.all([loadTags(), refresh()]);
				await reload(lists(MANY).filter(k => k.startsWith('tags/')));
			}, warn)),
			safely(refresh, warn)(), safely(loadTags, warn)(),
		]);
		push();
	},
});
