import joplin from 'api';
import { ContentScriptType, MenuItem, MenuItemLocation, SettingItemType, ToastType } from 'api/types';
const uslug = require('@joplin/fork-uslug'), md = new (require('markdown-it'))({ html: true }); // Joplin's slugger and Markdown parser (version 15: 13 is slow on some HTML)

// JLIDE (Joplin Lite IDE): outline, search, notebooks, tags and sync in a side panel (panel.js), browser-like tabs, heading and note pickers, and in the
// Markdown editor, cursor-aware heading keys, folding and extra cursors (cursor.ts). Only Joplin's local API: no network code.
// Always write the full joplin.x.y path: Joplin's API object remembers partial paths, so keeping joplin.views (say) in a variable breaks it
const run = (name: string, ...args: any[]) => joplin.commands.execute(name, ...args), missing = (e: any) => e?.httpCode === 404 || /not found/i.test(e?.message), // missing: Joplin's answer for an item that is gone
	 joplinSetting = (key: string) => joplin.settings.globalValue(key), isId = (x: any) => typeof x === 'string' && x !== '', sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// To the panel: a message; or, for a command, show the panel first
const toPanel = (m: any) => joplin.views.panels.postMessage(panel, m), showing = (m: any) => async () => { await joplin.views.panels.show(panel); toPanel(m); };
const emptyTags = new Set<string>(), ours = new Set<string>(); let jumpedAt = 0, foldersAt = '', // ours: JLIDE's commands; foldersAt: the notebook changed last, as last read
	 changeCursor = '', cleaning: Promise<any> = null, panel = '', tabBar = '', picker = '', asker = '', picked = -1, savedTabs = '', pushed = '', pushedNotes = '', noteLoads = 0, mobile = false, cssWrites: Promise<any> = Promise.resolve(), closedTabs: string[] = [], sorting: Record<string, any> = {}, tabsShown: boolean = null, dialogOpen = false, refreshing: Promise<any> = null, again = false; // closedTabs: most recent last. Android: no tab bar, menus or window styles
const state = { folders: [] as any[], trashFolders: [] as any[], tags: [] as any[], open: [] as string[], notes: {} as Record<string, any[]>, // open: "folders/<id>", "tags/<id>", "trash", "trash/<id>"
	mobile, noteId: '', headings: [] as any[], current: -1, // current: the heading at the editor's cursor, or the last one jumped to
	outlineShare: 0, hideBars: false, lineNumbers: false, closed: ['tags'], tabBar: 0, tabLimit: 10, keys: {} as Record<string, string>, sync: { running: false, time: 0, errors: false }, tabs: [] as { id: string, title: string }[], };
const push = () => { const notes = JSON.stringify(state.notes), json = JSON.stringify({ ...state, notes: null }); if (json === pushed && notes === pushedNotes) return; // the notes only when they changed (thousands, on each note switch)
	toPanel(notes === pushedNotes ? { ...state, notes: null } : state); pushed = json; pushedNotes = notes; if (tabBar) joplin.views.panels.postMessage(tabBar, { tabs: state.tabs, noteId: state.noteId, keys: state.keys }); const showTabs = [state.tabs.length > 1, true, false][state.tabBar] ?? true; if (tabBar && showTabs !== tabsShown) joplin.views.panels.show(tabBar, tabsShown = showTabs); }; // the tab bar: when there are two tabs or more, always or never // if changed
// Styles of the side panel, tab bar and pickers. Colours come from Joplin's theme, so light and dark both work.
const CSS = `
html, body { height: 100%; overflow: hidden; } [hidden] { display: none !important; } .nav-ok { color: var(--joplin-color-correct); } .nav-bad { color: var(--joplin-color-error); }
::-webkit-scrollbar { width: 7px; height: 7px; } ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: none; } ::-webkit-scrollbar-track:hover { background: rgba(0, 0, 0, .1); } /* Joplin's own */
::-webkit-scrollbar-thumb { border-radius: 4.9px; background: var(--joplin-scrollbar-thumb-color); } ::-webkit-scrollbar-thumb:hover { background: var(--joplin-scrollbar-thumb-color-hover); } ::-webkit-resizer { background: linear-gradient(135deg, transparent 55%, var(--faded) 55% 62%, transparent 62% 75%, var(--faded) 75% 82%, transparent 82%); }
#nav-app, #nav-pick-form, #nav-tabs { position: fixed; inset: 0; display: flex; flex-direction: column; user-select: none; line-height: 1.3;
	color: var(--joplin-color); font: var(--joplin-font-size) var(--joplin-font-family); /* Joplin's interface font */ --faded: var(--joplin-color-faded);
	--line: var(--joplin-divider-color); --accent: var(--joplin-color4); --hover: var(--joplin-background-color-hover3); --icon: var(--joplin-icon-color); } button { flex: none; padding: 1px 2px; border: 0; background: none; color: var(--icon); font-size: 12px !important; cursor: pointer; } .nav-row:hover, button:hover { background: var(--hover); border-radius: 3px; } button:focus:not(:focus-visible) { outline: none; } /* no focus ring after a click */ .nav-row:hover button:hover { background: color-mix(in srgb, var(--hover), var(--joplin-color) 12%); }
.nav-top { display: flex; align-items: center; gap: 0; padding: 3px 1px; } button i.fas { display: inline-block; width: 13px; text-align: center; } ${Object.entries({ 8.75: 'eye-slash broom tags', 9.5: 'dumpster', 10.5: 'compress', 11: 'window-restore window-maximize window-close folder-plus check list-ol file-alt', 11.25: 'sync-alt', 11.5: 'times', 11.75: 'heading', 12.5: 'bars expand plus' }).map(([px, icons]) => `button :is(${icons.split(' ').map(i => `.fa-${i}`)}) { font-size: ${px}px; }`).join(' ')} /* every icon drawn about 11px across (in Joplin's Font Awesome 5), in a box of the same width */ #nav-app { font-size: calc(var(--joplin-font-size) * 1.0833); } /* as Joplin's sidebar */
.nav-search { box-sizing: border-box; flex: 1; min-width: 0; height: 26px; padding: 0 8px; border: 1px solid color-mix(in srgb, var(--joplin-color3) 60%, transparent); /* like Joplin's search */
	border-radius: 3px; outline: none; background: none; color: inherit; font: inherit; font-size: var(--joplin-font-size); } .nav-search:focus { border-color: var(--joplin-color3); } .nav-menu { position: fixed; top: 30px; right: 4px; max-width: calc(100vw - 8px); overflow: hidden; z-index: 5; display: flex; flex-direction: column; padding: 3px; border: 1px solid var(--line); border-radius: 4px; background: var(--joplin-background-color); box-shadow: 0 2px 8px rgba(0, 0, 0, .25); } .nav-menu .nav-on { margin-left: auto; padding-left: 6px; } .nav-menu button { display: flex; align-items: center; gap: 6px; padding: 4px 8px; color: var(--joplin-color); font-size: var(--joplin-font-size) !important; white-space: nowrap; text-align: left; } /* the ☰ menu, as Joplin's menus */ .nav-top .nav-search { margin-right: 2px; padding-right: 22px; } [data-action=clearSearch] { width: 16px; margin: 0 4px 0 -20px; color: var(--faded); } [data-action=clearSearch]:hover { color: var(--icon); } .nav-search:placeholder-shown + [data-action=clearSearch] { display: none; } /* the × inside the search box, once there is text */ .nav-search::placeholder { color: var(--faded); }
.nav-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 1px; } .nav-body > * { flex-shrink: 0; } .nav-body > .nav-outline { flex-shrink: 1; min-height: 3em; } .nav-lower { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; } .nav-lower > * { flex-shrink: 0; } /* notes and tags, scrolling on their own */ .nav-section[data-id="tags"], .nav-closed[data-id="notes"] { margin-top: auto; } .nav-closed[data-id="notes"] + .nav-section { margin-top: 0; } /* folded NOTES sits on TAGS, */ .nav-wide-outline .nav-body > .nav-outline { flex: 1 1 0; height: auto !important; max-height: none; resize: none; } .nav-wide-outline .nav-lower { flex: 0 1 auto; } /* and the outline takes the rest */ /* Tags at the bottom if there is room */
.nav-outline { max-height: 40vh; overflow-y: scroll; resize: vertical; } /* scroll, even when short: the resize grip is drawn the scrollbar's size, or else larger */ .nav-outline:active { max-height: none; } /* while dragging its corner */ .nav-row { display: flex; align-items: center; gap: 2px; padding: 1px 2px 1px calc(2px + var(--depth, 0) * 9px); border-radius: 3px; cursor: pointer; white-space: nowrap; }
.nav-drop { outline: 1px dashed var(--accent); outline-offset: -1px; } .nav-row:focus { outline: none; } .nav-row:focus-visible { outline: 1px solid var(--joplin-focus-outline-color); outline-offset: -1px; } /* the keyboard's row, as Joplin marks it */
.nav-section { position: relative; overflow: hidden; gap: 0; margin-top: 6px; padding: 6px 0 2px 2px; border-top: 1px solid var(--line); border-radius: 0; font-size: 1.015em; font-weight: bold; text-transform: uppercase; color: var(--faded); } .nav-buttons { position: absolute; right: 0; display: flex; background: var(--joplin-background-color); } .nav-section:hover .nav-buttons { background: var(--hover); } /* at the edge, over the name if narrow */
.nav-body > .nav-section:first-child, .nav-lower > :first-child:not(.nav-section) { margin: 0; padding-top: 2px; border: 0; } .nav-section > .nav-twisty { font-size: .9em; margin-right: 4px; }
.nav-current { background: var(--joplin-selected-color); } .nav-current, .nav-strong { font-weight: 600; } .nav-twisty { flex: none; width: 7px; margin-right: 1px; font-size: .85em; color: var(--faded); } .nav-icon { flex: none; width: 14px; text-align: center; font-size: .9em; color: var(--icon); }
.nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; } /* full width, so right-to-left text sits on the right */ .nav-label small { display: block; font-size: var(--joplin-font-size); } .nav-label small, .nav-empty, .nav-num { color: var(--faded); }
.nav-mobile [data-action="jlide.toggle"], .nav-mobile [data-action="newFolder"], .nav-mobile [data-action="emptyTrash"], .nav-mobile [data-action="menu"] { display: none; } img.nav-icon { height: 1.1em; object-fit: contain; } span.nav-icon { overflow: hidden; white-space: nowrap; } /* notebook icons */ /* Android: the pop-up has its own close button; the others are not commands there */
.nav-log { max-height: 40%; overflow: auto; margin: 0 6px 4px; padding: 4px; border: 1px solid var(--joplin-color-error); border-radius: 3px; font-size: .83em; } .nav-log > button { float: right; } .nav-log pre { margin: 0; font-family: inherit; white-space: pre-wrap; user-select: text; }

/* The pickers (headings; notebooks, then notes) */
#nav-pick-form { position: static; width: 360px; } #nav-pick-form .nav-top { padding: 0; } #nav-pick-form .nav-search { height: 24px; padding: 0 5px; border-color: var(--line); border-radius: 0; } /* as Joplin's Goto Anything */ #nav-pick-form button { padding: 1px 3px; }
#nav-pick { max-height: 480px; overflow-y: auto; margin-top: 4px; } #nav-pick .nav-row { padding: 4px 10px 4px calc(10px + var(--depth) * 4px); border-bottom: 1px solid var(--line); border-radius: 0; } .nav-num { margin-right: .4em; }

/* The tab bar, like an editor's: the current tab takes the note's background and an accent line; tabs fill the bar's height */
#nav-tabs { flex-direction: row; overflow-x: auto; background: var(--joplin-background-color3); } .nav-tab { display: flex; align-items: center; gap: 6px; max-width: 200px; padding: 0 10px; border-top: 2px solid transparent; border-right: 1px solid var(--line); color: var(--faded); cursor: pointer; white-space: nowrap; }
.nav-tab:hover { background: var(--hover); } .nav-tab.nav-before { box-shadow: inset 2px 0 var(--accent); } .nav-tab.nav-after { box-shadow: inset -2px 0 var(--accent); } /* where a dragged tab lands */ .nav-tab span { overflow: hidden; text-overflow: ellipsis; }
.nav-tab.nav-current { border-top-color: var(--accent); background: var(--joplin-background-color); color: var(--joplin-color); } .nav-tab i { font-size: 12px; visibility: hidden; } .nav-tab:hover i, .nav-tab.nav-current i { visibility: visible; }
`;
// Loaded into Joplin's own window. Hides the OK/Cancel bar under JLIDE's pickers only (it has its own ✓ and ✕), and, while
// JLIDE's panel is shown (its Tags row has a tags button), the status bar under the note, with its "Click to add tags..." row.
// That bar stays when Joplin's "Tab moves focus" notice is on. And it draws a line on each side of the panel that touches another
// visible part of the window, wherever the panel was put (Joplin marks rows and columns, and hidden parts, with inline styles).
// The lines are overlays (the panel's content fills its box and would hide a border), drawn on the panel or on the container that
// holds it: moving a panel in Joplin can put it in a column of its own, next to the rest. Each :has() starts from a layout item and looks
// at its children only: a bare or body-wide :has() makes the browser recheck styles on every keystroke in the editor.
const VIEW = '[class~="rli-plugin-view-com.github.avivyaish.jlide-jlide"]', ITEM = `:is(${VIEW}, .resizableLayoutItem:has(> ${VIEW}))`, SHOWN = ':not([style*="display: none"])';
const JOPLIN_CSS = `${ITEM}::before, ${ITEM}::after { position: absolute; z-index: 10; pointer-events: none; background: var(--joplin-divider-color, #ddd); } /* Joplin's own divider colour */
${[['row', 'top: 0; bottom: 0', 'right', 'left', 'width'], ['column', 'left: 0; right: 0', 'bottom', 'top', 'height']].map(([dir, across, after, before, size]) => `[style*="flex-direction: ${dir}"] > ${ITEM}:has(~ ${SHOWN})::after { content: ""; ${across}; ${after}: 0; ${size}: 1px; }
[style*="flex-direction: ${dir}"] > ${SHOWN} ~ ${ITEM}::before { content: ""; ${across}; ${before}: 0; ${size}: 1px; }`).join('\n')}
.user-webview-dialog:has(iframe[id="plugin-view-com.github.avivyaish.jlide-headingPicker"]) .user-dialog-button-bar,
.rli-root:has(> ${VIEW}${SHOWN}, > .resizableLayoutItem > ${VIEW}${SHOWN}) .editor-status-bar:not(:has(.editor-status-indicator.-show)) { display: none; }`;
// The note's title, details and toolbar, hidden (the title still shows while focused: F2 and Enter on a note type in it). In every editor
const HIDE_BARS = '.note-title-wrapper:not(:focus-within, .-conflict) { height: 0; overflow: hidden; } .editor-toolbar, .tox-editor-header { display: none !important; }';
// Joplin's own window takes styles only from a file: written to the plugin's data folder. Loading it again applies it again, changed. Quick
const windowCss = () => cssWrites = cssWrites.then(async () => { if (mobile) return; const file = `${await joplin.plugins.dataDir()}/joplin.css`; await joplin.require('fs-extra').writeFile(file, JOPLIN_CSS + (state.hideBars ? HIDE_BARS : '')); await joplin.window.loadChromeCssFile(file); }).catch((e: any) => console.warn('JLIDE: window styles not loaded', e)); // clicks are written one at a time, so the file is whole when loaded; a failure is not worth stopping for
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'), ICONS = '<button type="submit" title="Go (Enter)"><i class="fas fa-check"></i></button><button type="button" data-cancel title="Cancel (Esc)"><i class="fas fa-times"></i></button>'; // the picker's
// Asks before deleting. Not with Joplin's message box: on desktop, Esc there answers OK unless Cancel is called "Cancel" in Joplin's language
// One dialog at a time: a second one (from a menu item, say, clicked while one is open) is refused, so an answer never goes to another question
const alone = async <T>(dialog: () => Promise<T>, refused: T): Promise<T> => { if (dialogOpen) return refused; dialogOpen = true; try { return await dialog(); } finally { dialogOpen = false; } }, confirm = (message: string) => alone(async () => { await joplin.views.dialogs.setHtml(asker, `<p style="max-width: 30em">${esc(message)}</p>`); return (await joplin.views.dialogs.open(asker))?.id === 'delete'; }, false);
const notify = (message: string, type: ToastType) => (mobile ? joplin.views.dialogs.showMessageBox(message) : joplin.views.dialogs.showToast({ message, type })), info = (message: string) => notify(message, ToastType.Info);

async function getAll(path: string[], query: any): Promise<any[]> { const all: any[] = []; // every page (in a loop: no copying), leaving out the trash unless asked for (include_deleted: '1', a string)
	for (let page = 1; ; page++) { const r = await joplin.data.get(path, { ...query, page, limit: 100 }); all.push(...r.items.filter((i: any) => query.include_deleted || !i.deleted_time)); if (!r.has_more) return all; } }
// Whether notes changed since last asked, from Joplin's change log (which logs notes only: not notebooks, tags or tagging); when it cannot say, yes; and the folded sections, as saved (or sent by the panel): only known names
const changes = async () => { const r = await joplin.data.get(['events'], changeCursor ? { cursor: changeCursor } : {}).catch((): any => null), was = changeCursor; changeCursor = r?.cursor ?? ''; return !r || !was || !!r.items?.length; }; const folded = (closed: any): string[] => { try { const c = typeof closed === 'string' ? JSON.parse(closed) : closed; return Array.isArray(c) ? c.filter(x => /^(outline|notes|tags)$/.test(x)) : ['tags']; } catch { return ['tags']; } };
// Like Promise.all, 20 at a time: a big selection, notebook or tag list would otherwise send thousands of requests at once
const batched = async <T, R>(items: T[], fn: (item: T) => Promise<R>) => { const out: R[] = []; for (let i = 0; i < items.length; i += 20) out.push(...await Promise.all(items.slice(i, i + 20).map(fn))); return out; };
// Notes are sorted here (see inOrder): the API cannot sort a tag's notes
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' }), byTitle = (a: any, b: any) => collator.compare(a.title, b.title), noteFields = ['id', 'title', 'parent_id', 'is_todo', 'todo_completed', 'todo_due', 'order', 'deleted_time', 'user_updated_time', 'user_created_time'];
// Notes in the order Joplin is set to show them: its sort field and direction (a notebook's own, if it has one), to-dos not done first if so
// set, done ones left out if so set, ties broken as Joplin breaks them; notebooks by title, reversed if so set. Read again as another note opens
const loadSorting = async () => { for (const k of ['notes.sortOrder.field', 'notes.sortOrder.reverse', 'notes.perFolderSortOrderEnabled', 'notes.perFolderSortOrders', 'uncompletedTodosOnTop', 'showCompletedTodos', 'folders.sortOrder.reverse']) sorting[k] = await joplinSetting(k).catch((): any => undefined); };
const inOrder = (notes: any[], folderId = '') => { const own = sorting['notes.perFolderSortOrderEnabled'] !== false && sorting['notes.perFolderSortOrders']?.[`${folderId}$field`], field = own || sorting['notes.sortOrder.field'] || 'user_updated_time', cmp = (x: any, y: any) => +(x > y) - +(x < y), top = (n: any) => +!!(sorting.uncompletedTodosOnTop !== false && n.is_todo && !n.todo_completed);
	const by: [string, boolean][] = field === 'order' ? [['order', true], ['user_created_time', true]] : [[field, own ? !!sorting['notes.perFolderSortOrders'][`${folderId}$reverse`] : sorting['notes.sortOrder.reverse'] !== false]];
	return notes.filter(n => sorting.showCompletedTodos !== false || !n.is_todo || !n.todo_completed).sort((a, b) => top(b) - top(a) || by.reduce((r, [f, desc]) => r || (f === 'title' ? collator.compare(a.title, b.title) : cmp(a[f], b[f])) * (desc ? -1 : 1), 0) || cmp(a.user_updated_time, b.user_updated_time) || cmp(a.user_created_time, b.user_created_time) || cmp(a.title.toLowerCase(), b.title.toLowerCase()) || cmp(a.id, b.id)); };
async function loadNotes(key: string) { // a notebook's or tag's notes, in Joplin's order; or the whole trash
	if (!key.startsWith('trash')) { const notes = state.notes[key] = inOrder(await getAll([...key.split('/'), 'notes'], { fields: noteFields }), key.startsWith('folders/') ? key.slice(8) : '');
		if (!notes.length) state.tags = state.tags.filter(t => `tags/${t.id}` !== key); return; } // (a tag found empty is no longer shown)
	// The trash as Joplin shows it: a deleted notebook holds the deleted notes and notebooks it had; the rest is at its top (the last 100 deleted)
	const deleted = async (type: string, fields: string[]) => (await joplin.data.get([type], { fields, include_deleted: '1', order_by: 'deleted_time', order_dir: 'DESC', limit: 100 })).items.filter((i: any) => i.deleted_time);
	const folders = (await deleted('folders', ['id', 'title', 'parent_id', 'deleted_time', 'icon'])).sort(byTitle), trash: Record<string, any[]> = {};
	for (const n of await deleted('notes', noteFields)) (trash[folders.some(f => f.id === n.parent_id) ? `trash/${n.parent_id}` : 'trash'] ||= []).push(n);
	state.trashFolders = folders; for (const k of Object.keys(state.notes)) if (k.startsWith('trash')) delete state.notes[k]; Object.assign(state.notes, trash); } // in one go: loads can overlap
// Reloads open notebooks, tags and the trash. Tags not when another note opens: Joplin lists a tag's notes slowly, all of them for every page, so a tag of
// 2,000 notes takes it seconds (tags: true, false, or the most notes of a tag that is listed again). One that cannot load (deleted for good, say) is closed.
// For a note (only, an object), only what must: lists that hold it are patched in place (so a save while typing reads nothing), its notebook is read if it
// is not listed there yet, and the trash if the note is or was in it. Else all open lists (only, a string: one; tags: up to that many notes; notebooks: theirs too)
const reloadOpen = async (only?: any, tags: boolean | number = !only, notebooks = true) => { const note = only?.id ? only : null, has = (k: string) => !!state.notes[k]?.some(n => n.id === note.id); await batched(state.open.filter(k => !k.startsWith('trash/') && (notebooks || k.startsWith('tags/')) && (typeof only === 'string' ? k === only : note ? (k === 'trash' ? !!note.deleted_time || Object.keys(state.notes).some(t => t.startsWith('trash') && has(t)) : k === `folders/${note.parent_id}` && !note.deleted_time && !has(k))
		: tags === true || !k.startsWith('tags/') || (state.notes[k]?.length ?? 0) <= +tags)), key => loadNotes(key).catch(() => forget([key]))); // 20 at a time: all may be open
	if (note) for (const k of state.open) if (/^(tags|folders)\//.test(k) && has(k)) state.notes[k] = inOrder(state.notes[k].map(n => (n.id === note.id ? { ...n, ...Object.fromEntries(noteFields.map(f => [f, note[f]])) } : n)).filter(n => !n.deleted_time && (!k.startsWith('folders/') || n.parent_id === k.slice(8))), k.startsWith('folders/') ? k.slice(8) : ''); push(); };
const forget = (keys: string[]) => { state.open = state.open.filter(k => !keys.includes(k)); for (const k of keys) delete state.notes[k]; }; // closed lists, and their notes
// Notebooks, read again only if another one changed last since (ifChanged; else always: after a sync, which can bring older times, or a change JLIDE made)
const loadFolders = async (ifChanged = false) => { const last = (await joplin.data.get(['folders'], { fields: ['id', 'updated_time'], include_deleted: '1', order_by: 'updated_time', order_dir: 'DESC', limit: 1 })).items[0], at = `${last?.id}:${last?.updated_time}`; if (ifChanged && at === foldersAt) return; foldersAt = at;
	state.folders = (await getAll(['folders'], { fields: ['id', 'title', 'parent_id', 'deleted_time', 'icon'] })).sort((a, b) => byTitle(a, b) * (sorting['folders.sortOrder.reverse'] ? -1 : 1)); };
// Like Joplin's sidebar, only tags on a note outside the trash (Joplin 3.7 lists only those; its first 100 tell, in any case). Asking takes Joplin as long as the tag has notes, so a tag already shown is
// not asked again (after a sync, say): one whose notes all went to the trash stays until it is opened and found empty, or Joplin restarts
// Has notes: Joplin's search tells quickly, but its index can lag, so only its yes counts; else the tag is asked as above (directly, for one found empty last time: quick when empty)
async function loadTags() { const tags = (await getAll(['tags'], { fields: ['id', 'title'] })).sort(byTitle), shown = new Set(state.tags.map(t => t.id)); const found = (t: any) => joplin.data.get(['search'], { query: `tag:"${t.title.replace(/"/g, '')}"`, fields: ['id'], limit: 1 }).then((r: any) => r.items.length > 0, () => false);
	state.tags = (await batched(tags, async t => { if (shown.has(t.id) || (!emptyTags.has(t.id) && await found(t))) return [t]; const has = (await joplin.data.get(['tags', t.id, 'notes'], { fields: ['deleted_time'], limit: 100 })).items.some((n: any) => !n.deleted_time); emptyTags[has ? 'delete' : 'add'](t.id); return has ? [t] : []; })).flat(); }

// Headings as Joplin sees them, with their line, outline number (1, 1.1, 2...) and the anchor Joplin gives them: like its anchor plugin,
// the slug of their text and inline code (images, HTML and markup left out); repeats get -2, -3... (Slugs of at most 1,000 characters: long ones are slow.)
// The headings of the last 20 notes opened, kept while unchanged (same time of change and length): going back to a long note does not parse it again
const parsed = new Map<string, { at: string, headings: any[] }>(), headingsOf = (note: any) => { const at = `${note.updated_time}:${note.body.length}`, hit = parsed.get(note.id); parsed.delete(note.id); const headings = hit && note.updated_time && hit.at === at ? hit.headings : extractHeadings(note.body); parsed.set(note.id, { at, headings }); if (parsed.size > 20) parsed.delete(parsed.keys().next().value); return headings; };
function extractHeadings(body: string) { const headings: any[] = [], used = new Set<string>(), next = new Map<string, number>(), parents = [{ level: 0, num: '', kids: 0 }];
	const env = {}, tokens: any[] = []; md.block.parse(body.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD'), md, env, tokens); // the blocks; then the text of headings only (fast on long notes)
	tokens.forEach((t: any, i: number) => { if (t.type !== 'heading_open') return;
		const level = +t.tag[1], text = md.parseInline(tokens[i + 1].content, env)[0].children.filter((c: any) => c.type === 'text' || c.type === 'code_inline').map((c: any) => c.content).join('');
		const base = uslug(text.slice(0, 1000)); let slug = base, n = next.get(base) || 2; while (used.has(slug)) slug = `${base}-${n++}`; next.set(base, n);
		while (parents[parents.length - 1].level >= level) parents.pop(); const parent = parents[parents.length - 1], num = parent.num + ++parent.kids;
		used.add(slug); parents.push({ level, num: `${num}.`, kids: 0 }); headings.push({ level, text, slug, line: t.map[0], num });
	}); return headings; }

// Tabs: every note opened, from anywhere, gets a tab next to the current one. The current tab is the open note's.
const tabIndex = (id = state.noteId) => state.tabs.findIndex(t => t.id === id), showTab = (i: number) => state.tabs[i] && goTo(state.tabs[i].id);
// Quick steps go on from the note last stepped to while Joplin still shows one the steps passed (else each would start from the same note).
// Notes open one at a time, in order, skipping those a later step has passed already; one that Joplin leaves unanswered holds the rest 3 s at most
let going = { path: [] as string[], to: '', at: 0 }, opening: Promise<any> = Promise.resolve(); const here = () => (going.path.includes(state.noteId) && Date.now() - going.at < 2000 ? going.to : state.noteId), goTo = (id: string) => {
	going = { path: [...(here() === state.noteId ? [state.noteId] : going.path.slice(-99)), id], to: id, at: Date.now() };
	return opening = opening.catch((): any => null).then(() => id === going.to && Promise.race([run('openNote', id), new Promise(done => setTimeout(done, 3000))])); };
// The previous or next note among those the panel shows in open notebooks (sub-notebooks first, as there), from the last back to the first
const shownNotes = (parent = ''): any[] => state.folders.filter(f => f.parent_id === parent && state.open.includes(`folders/${f.id}`)).flatMap(f => [...shownNotes(f.id), ...(state.notes[`folders/${f.id}`] || [])]);
const stepNote = async (by: number) => { const notes = shownNotes(), i = notes.findIndex(n => n.id === here()); if (notes.length) await goTo(notes[i < 0 ? (by > 0 ? 0 : notes.length - 1) : (i + by + notes.length) % notes.length].id); };
// The previous or next tab, and heading (before the first heading, the first or the last one), from the last back to the first
const stepTab = (step: number) => showTab((tabIndex(here()) + step + state.tabs.length) % state.tabs.length), stepHeading = (by: number) => { const n = state.headings.length; if (n) jumpTo(state.current < 0 ? (by > 0 ? 0 : n - 1) : (state.current + by + n) % n); }; // both wrap around
async function saveTabs(prune = false) { // prune: drop the tabs of notes deleted since, and update titles (renamed elsewhere, or by a sync); a failed read changes nothing
	if (prune) await Promise.all([...state.tabs].map(async t => { const n = await joplin.data.get(['notes', t.id], { fields: ['title', 'deleted_time'] }).catch((e: any) => (missing(e) ? null : t)); if (n && !n.deleted_time) t.title = n.title; else state.tabs = state.tabs.filter(x => x !== t); })); // all at once
	const json = JSON.stringify(state.tabs); if (json !== savedTabs) await joplin.settings.setValue('tabs', savedTabs = json); }
// At most state.tabLimit tabs (10 unless set otherwise): the first ones close (and can reopen), never the current one
const trimTabs = () => { while (state.tabs.length > state.tabLimit) closedTabs = [...closedTabs.slice(-99), state.tabs.splice(state.tabs[0].id === state.noteId ? 1 : 0, 1)[0].id]; };
async function closeTab(id = state.noteId) { // the next tab, or else the previous one, replaces a closed current tab
	const i = tabIndex(id); if (i < 0) return; closedTabs = [...closedTabs.slice(-99), id]; state.tabs.splice(i, 1); saveTabs(); push(); if (id === state.noteId) await showTab(Math.min(i, state.tabs.length - 1)); }
async function loadNote() { // only the latest call counts: when notes are switched quickly, an older answer can come last
	const load = ++noteLoads, note = await joplin.workspace.selectedNote(), previous = tabIndex(); if (load !== noteLoads) return;
	if (note?.id !== state.noteId) Object.assign(state, { noteId: note?.id || '', current: -1 }); if (note?.id === going.to) going.path = []; state.headings = note ? headingsOf(note) : []; if (!note) return; // (steps that arrive end)
	if (tabIndex() < 0) state.tabs.splice(previous + 1, 0, { id: note.id, title: '' }); state.tabs[tabIndex()].title = note.title; trimTabs(); saveTabs(); return note; } // a new tab after the current one

// After asking, deletes every attachment that no note links to: no note's text has its ID (notes in the trash and conflicts included).
// The notes themselves are read, a page at a time: Joplin's indexes of links and of search lag behind syncs and edits, and cannot read
// encrypted or locked notes. So it waits while any note is still encrypted or locked (its text unknown), while a sync runs, and, with
// sync on, until a sync has completed without errors. Attachments younger than a week are kept: another device may not have uploaded
// their note yet. It stops if a sync runs meanwhile. The API cannot see note history: the dialog says so.
// One clean-up at a time (the broom and the menu run the same)
const cleanAttachments = () => cleaning ||= cleanUp().finally(() => { cleaning = null; }); async function cleanUp() {
	const synced = state.sync.time; if (state.sync.running || ((await joplinSetting('sync.target')) && (!synced || state.sync.errors))) return info('Sync without errors first');
	const started = Date.now(), unused = new Set((await getAll(['resources'], { fields: ['id', 'created_time'] })).filter(r => started - r.created_time > 7 * 86400000).map(r => r.id));
	// Leaves out of unused what notes link to: all notes; or, since a time, those changed since then (newest first). False if a note cannot be read
	const read = async (since = 0) => { for (let page = 1, more = unused.size > 0; more; page++) { const r = await joplin.data.get(['notes'], { fields: ['body', 'encryption_applied', 'updated_time'], include_deleted: '1', include_conflicts: '1', page, limit: 100, ...(since ? { order_by: 'updated_time', order_dir: 'DESC' } : {}) }); more = r.has_more && r.items.every((n: any) => n.updated_time >= since);
		for (const n of r.items) { if (n.encryption_applied || n.body === 'The content of this note is locked') return false; for (const id of (n.body || '').match(/[0-9a-f]{32}/g) || []) unused.delete(id); } } return true; };
	if (!(await read())) return info('Unlock encrypted or locked notes first'); await batched([...unused], async id => { if ((await joplin.data.get(['resources', id, 'notes'], { fields: ['id'] })).items.length) unused.delete(id); }); // and, to be sure, those Joplin's index links (asked 20 at a time)
	if (!unused.size) return info('No unused attachments'); if (!(await confirm(`Delete ${unused.size} unused attachment(s)? Note history loses them too. This cannot be undone.`)) || !(await read(started - 60000))) return; // (and again: a link added while it read or asked keeps its attachment)
	let deleted = 0, failed = 0; for (const id of unused) if (!state.sync.running && state.sync.time === synced) await joplin.data.delete(['resources', id]).then(() => deleted++, () => failed++); // one at a time; none once a sync has run
	await notify(`Deleted ${deleted} unused attachment(s)${failed ? `; ${failed} could not be deleted` : ''}${unused.size - deleted - failed ? `; ${unused.size - deleted - failed} kept: a sync ran meanwhile` : ''}`, failed ? ToastType.Error : ToastType.Success); }
async function lastSyncErrors() { // plugins are only told that a sync had errors; Joplin writes them to log.txt
	if (mobile) return 'On Android, see the log in Joplin\'s settings.';
	const file = `${await joplinSetting('profileDir')}/log.txt`, fs = joplin.require('fs-extra'), { size } = await fs.stat(file).catch(() => ({ size: 0 }));
	let log = ''; if (size) for await (const part of fs.createReadStream(file, { start: Math.max(0, size - 1e6), encoding: 'utf8' })) log += part; // its last megabyte: Joplin lets it reach 100 MB
	const errors = log.slice(log.lastIndexOf('There was some errors:')).split('\n').slice(1).filter(l => l.includes('Synchronizer: [warn] ')); // that sync's warnings
	return errors.slice(0, 20).map(l => l.replace(/^.*?Synchronizer: \[warn\] /, '')).join('\n') || `No error details in ${file}`; }

async function jumpTo(index: number, focusNote = false) {
	const heading = Number.isInteger(index) && state.headings[index]; if (!heading) return; state.current = index; jumpedAt = Date.now(); toPanel({ current: index }); // alone: redraws only the outline
	if (mobile) await run('dismissPluginPanels'); else if (focusNote) await run('focusElementNoteBody'); // Android: the panel covers the note; else focus first, as it can move the view
	const markdownEditor = mobile || (await joplinSetting('editor.codeView') && (await joplinSetting('noteVisiblePanes')).includes('editor'));
	// By line in the Markdown editor (the viewer of split view follows); otherwise, or if Android's editor turns out to be closed, by anchor
	await (markdownEditor ? run('editor.execCommand', { name: 'jlideGoToLine', args: [heading.line] }) : Promise.reject()).catch(() => run('scrollToHash', heading.slug)); }
// The pickers (headings; notebooks, then notes). In a plugin dialog, Enter or a form submit presses "ok" and Escape "cancel" (both hidden
// by joplin.css); the picker sends its choice by message as it changes. "max-content" lets Joplin size the dialog to it. Gives -1 if none.
// With items null, the picker is a text box: go gets what was typed (an empty list is just an empty picker)
async function pick(placeholder: string, items: { text: string, num?: string, level?: number }[] | null, go: (index: number, typed?: string) => any) {
	const top = (items || []).reduce((least, h) => Math.min(least, h.level || 0), 6), rows = (items || []).map((h, i) => `<div class="nav-row" data-id="${i}" style="--depth:${(h.level || 0) - top}">${h.num ? `<span class="nav-num">${h.num}</span>` : ''}<span class="nav-label" dir="auto">${esc(h.text)}</span></div>`);
	const choice = await alone(async () => { await joplin.views.dialogs.setHtml(picker, `<style>${CSS} #joplin-plugin-content { width: max-content; }</style><form id="nav-pick-form" name="pick">
		<div class="nav-top"><input class="nav-search" name="q" placeholder="${esc(placeholder)}" autocomplete="off">${mobile ? '' : ICONS}</div><div id="nav-pick">${rows.join('')}</div></form>`); picked = -1; const r = await joplin.views.dialogs.open(picker); return r?.id === 'ok' ? { index: picked, typed: String(r.formData?.pick?.q ?? '') } : null; }, null);
	if (choice && (!items || items[choice.index])) { await sleep(150); await go(choice.index, choice.typed); } } // once it has closed
// A notebook (listed as in the sidebar, by its path: Projects / Sub), then one of its notes, last modified first
const notebookPaths = (parent = '', prefix = ''): any[] => state.folders.filter(f => f.parent_id === parent).flatMap(f => [{ id: f.id, text: prefix + f.title }, ...notebookPaths(f.id, `${prefix + f.title} / `)]);
const pickNote = (folders = notebookPaths()) => pick('Go to notebook', folders, async i => { const notes = inOrder(await getAll(['folders', folders[i].id, 'notes'], { fields: noteFields }), folders[i].id);
	await pick(`Go to a note in ${folders[i].text}`, notes.map(n => ({ text: n.title })), j => actions.command({ name: 'openNote', args: [notes[j].id] })); });

const actions: Record<string, (m: any) => any> = { // messages from panel.js
	command: async m => { // only the commands the panel uses:
		if (!/^(openNote|synchronize|newNote|newFolder|setTags|deleteNote|permanentlyDeleteNote|emptyTrash|openFolderDialog|renameTag|toggleMenuBar|focusElementNoteTitle)$/.test(m.name) && !ours.has(m.name)) return; // and JLIDE's own
		const ids = [].concat(m.args?.[0] ?? []), title = Object.values(state.notes).flat().find(n => n.id === ids[0])?.title; // notes to the trash: Joplin's Delete does not ask, JLIDE does
		if (m.name === 'deleteNote' && !(await confirm(ids.length > 1 ? `Move ${ids.length} notes to the trash?` : `Move ${title === undefined ? 'the note' : `"${title}"`} to the trash?`))) return;
		await run(m.name, ...(/deleteNote$/i.test(m.name) ? [ids.filter(isId)] : m.args || [])); if (mobile && m.name === 'openNote') await run('dismissPluginPanels'); // on Android, show the note
		if (/deleteNote|emptyTrash/i.test(m.name)) { await saveTabs(true); await reloadOpen(); } }, // (the panel shows what Joplin did, unless it was cancelled)
	tabLimit: () => pick(`Max tabs, 1 to 100 (now ${state.tabLimit})`, null, async (_, typed) => { const n = Math.round(+typed);
		if (!(n >= 1 && n <= 100)) return info('Type a number from 1 to 100'); await joplin.settings.setValue('tabLimit', state.tabLimit = n); trimTabs(); await saveTabs(); push(); }), stepNote: m => stepNote(m.by < 0 ? -1 : 1), sections: m => joplin.settings.setValue('sections', JSON.stringify(state.closed = folded(m.closed))),
	// All notebooks closed if any is open, else all open; and the small ones
	foldNotebooks: async () => { const open = state.open.filter(k => k.startsWith('folders/')); if (open.length) { forget(open); push(); } else { state.open.push(...state.folders.map(f => `folders/${f.id}`)); await reloadOpen(undefined, false); } }, ready: () => state, closeTab: m => closeTab(m.id), stepTab: m => state.tabs.length && stepTab(m.by < 0 ? -1 : 1), stepHeading: m => stepHeading(m.by < 0 ? -1 : 1), jump: m => jumpTo(m.index), syncError: lastSyncErrors,
	moveTab: m => { if (tabIndex(m.id) < 0 || tabIndex(m.to) < 0) return; const [tab] = state.tabs.splice(tabIndex(m.id), 1); state.tabs.splice(tabIndex(m.to) + (m.after ? 1 : 0), 0, tab); saveTabs(); push(); }, // dropped on a tab's left or right half
	moveNotes: async m => { if (!isId(m.folderId) || !Array.isArray(m.ids)) return; m.ids = m.ids.filter(isId); // dropped on a notebook (out of the trash too). As Joplin's own move: a note keeps its modified time, takes the notebook's share
		const target = await joplin.data.get(['folders', m.folderId], { fields: ['share_id', 'deleted_time'] }), was = new Map<string, any>(), fields = ['parent_id', 'deleted_time', 'share_id', 'user_updated_time'];
		if (target.deleted_time) return info('To trash notes, delete them'); // not into the trash: they would vanish
		const failed = (await batched(m.ids, (id: any) => (async () => { const n = await joplin.data.get(['notes', id], { fields }); was.set(id, n); await joplin.data.put(['notes', id], null, { parent_id: m.folderId, deleted_time: 0, share_id: target.share_id || '', user_updated_time: n.user_updated_time }); })().then(() => false, () => true))).filter(Boolean).length;
		// If the notebook went to the trash meanwhile (a sync), the notes go back where they were: else they would vanish in it
		if ((await joplin.data.get(['folders', m.folderId], { fields: ['deleted_time'] })).deleted_time) { await batched([...was], ([id, n]) => joplin.data.put(['notes', id], null, n).catch((): any => null)); await reloadOpen(undefined, false); return info('The notebook was trashed meanwhile: notes not moved'); }
		await reloadOpen(undefined, false); if (failed) throw new Error(`${failed} of ${m.ids.length} notes not moved`); }, // all at once; the panel shows what moved
	// A notebook dropped on another, or on NOTES (to: "", the top level; a missing one is not). As Joplin's own move: never the top of a shared notebook, nor into
	moveFolder: async m => { if (!isId(m.id) || typeof m.to !== 'string') return;
		const get = (f: string) => joplin.data.get(['folders', f], { fields: ['parent_id', 'share_id', 'deleted_time'] }), folder = await get(m.id); if (folder.share_id && !folder.parent_id) return info('Cannot move the top of a shared notebook');
		let p = m.to; for (const seen = new Set(); p && !seen.has(p); seen.add(p)) { const f = await get(p); if (p === m.id || f.deleted_time) break; p = f.parent_id; } // itself, its sub-notebooks, the trash (fresh data);
		// nor under notebooks a sync left in a loop (p is then set): it would vanish. A shared sub-notebook moved to the top leaves its share
		if (p) return info('Cannot move notebook to this location'); await joplin.data.put(['folders', m.id], null, { parent_id: m.to, ...(folder.share_id && folder.parent_id && !m.to ? { share_id: '' } : {}) }); await loadFolders(); push(); },
	restoreFolder: async m => { if (!isId(m.id)) return; if ((await joplin.data.get(['folders', m.id], { fields: ['deleted_time'] })).deleted_time) await run('restoreFolder', [m.id]); await actions.moveFolder(m); await reloadOpen(); }, // as Joplin restores it (with what was deleted with it; only if still deleted: the panel may be older), then moved
	deleteFolder: async m => { if (!isId(m.id)) return; // a notebook, with all it holds: to the trash, or for good (Shift+Delete, or Delete in the trash). After asking
		// (fresh data; and, as Joplin's own delete, a warning for the inbox of Joplin Cloud)
		const all = await getAll(['folders'], { fields: ['id', 'parent_id', 'title'], include_deleted: '1' }), ids = [m.id], name = `"${all.find(f => f.id === m.id)?.title}" and everything in it`, inbox = m.id === (await joplinSetting('sync.10.inboxId')) ? ' It is your Joplin Cloud inbox: recent email to it may be lost.' : '';
		// Joplin's own delete never ends on notebooks that a sync left in a loop: those are refused (fresh data, as the panel may be older)
		if (!all.some(f => f.id === m.id)) { await loadFolders(); return push(); } for (let p = m.id, seen = new Set(); p; seen.add(p), p = all.find(f => f.id === p)?.parent_id) if (seen.has(p)) return notify('A sync left this notebook in a loop: Joplin cannot delete it', ToastType.Error);
		if (!(await confirm((m.forGood ? `Permanently delete ${name}? This cannot be undone.` : `Move ${name} to the trash?`) + inbox))) return;
		// For good: the notebook, everything under it, and their notes, those already in the trash too (Joplin's own delete leaves them, as its Empty trash knows)
		if (m.forGood) { for (const id of ids) ids.push(...all.filter(f => f.parent_id === id && !ids.includes(f.id)).map(f => f.id));
			for (const id of ids) await batched(await getAll(['folders', id, 'notes'], { fields: ['id'], include_deleted: '1' }), n => joplin.data.delete(['notes', n.id], { permanent: '1' })); }
		await joplin.data.delete(['folders', m.id], m.forGood ? { permanent: '1' } : {}); await loadFolders(); await saveTabs(true); await reloadOpen(); },
	// Space on a to-do; and a reload after Joplin's tags or rename box
	toggleTodo: async m => { if (!isId(m.id)) return; await joplin.data.put(['notes', m.id], null, { todo_completed: m.done ? Date.now() : 0 }); await reloadOpen(await joplin.data.get(['notes', m.id], { fields: noteFields })); }, reload: async () => { await Promise.all([loadTags(), loadFolders(), reloadOpen(undefined, 500)]); // after Joplin's tags or rename box
		// (a tag of more than 500 notes, slow to list, only gets the open note added or removed, as its tags now are)
		const note = state.noteId && await joplin.data.get(['notes', state.noteId], { fields: noteFields }).catch((): any => null), mine = note ? (await getAll(['notes', note.id, 'tags'], { fields: ['id'] })).map((t: any) => `tags/${t.id}`) : [];
		for (const k of state.open) if (k.startsWith('tags/') && (state.notes[k]?.length ?? 0) > 500) state.notes[k] = inOrder([...state.notes[k].filter(n => n.id !== note?.id), ...(mine.includes(k) && !note.deleted_time ? [note] : [])]); push(); },
	// The outline's height, in thousandths of the panel's; and a search, as Joplin's search box does it
	outlineShare: m => joplin.settings.setValue('outlineShare', state.outlineShare = Math.min(1000, Math.max(0, Math.round(+m.value) || 0))), search: async m => (await joplin.data.get(['search'], { query: String(m.query ?? '').slice(0, 1000), fields: noteFields, limit: 50 })).items,
	toggle: async m => { if (typeof m.key !== 'string' || !/^(trash|(folders|tags|trash)\/[^/]+)$/.test(m.key)) return; if (!state.open.includes(m.key)) state.open.push(m.key); else forget([m.key]); await reloadOpen(m.key); }, // open or close (and forget) a notebook, tag or the trash
};

joplin.plugins.register({
	onStart: async () => {
		state.mobile = mobile = (await joplin.versionInfo()).platform === 'mobile';
		const saved = { outlineShare: 0, tabs: '[]', hideBars: false, lineNumbers: false, sections: '["tags"]', tabBar: 0, tabLimit: 10 }; // JLIDE's own settings, kept by Joplin (not shown)
		await joplin.settings.registerSettings(Object.fromEntries(Object.entries(saved).map(([k, value]) => [k, { value, public: false, label: k, type: { number: SettingItemType.Int, boolean: SettingItemType.Bool }[typeof value] ?? SettingItemType.String }])));
		const setting = async (key: string, min: number, max: number, unset: number) => Math.min(max, Math.max(min, Math.round(+(await joplin.settings.value(key))) || unset)); // a number in range, whatever was stored
		state.outlineShare = await setting('outlineShare', 0, 1000, 0); state.hideBars = !!(await joplin.settings.value('hideBars')); state.lineNumbers = !!(await joplin.settings.value('lineNumbers')); state.closed = folded(await joplin.settings.value('sections')); state.tabBar = await setting('tabBar', 0, 2, 0); state.tabLimit = await setting('tabLimit', 1, 100, 10);
		const seen = new Set<string>(); state.tabs = await joplin.settings.value('tabs').then((s: string) => JSON.parse(s)).then((t: any) => (Array.isArray(t) ? t.filter(x => typeof x?.id === 'string' && !seen.has(x.id) && seen.add(x.id)).slice(0, 100).map(x => ({ id: x.id, title: String(x.title ?? '') })) : [])).catch((): any[] => []); // none if unreadable; each note once, 100 at most (the most tabs)

		panel = await joplin.views.panels.create('jlide'); await joplin.views.panels.setHtml(panel, `<style>${CSS}</style><div id="nav-app"></div>`);
		if (!mobile) { tabBar = await joplin.views.panels.create('tabs'); await joplin.views.panels.setHtml(tabBar, `<style>${CSS}</style><div id="nav-tabs"></div>`); } // put it above the note in View > Change application layout
		picker = await joplin.views.dialogs.create('headingPicker'); await joplin.views.dialogs.setFitToContent(picker, true);
		asker = await joplin.views.dialogs.create('confirm'); await joplin.views.dialogs.setFitToContent(asker, true); await joplin.views.dialogs.setButtons(asker, [{ id: 'delete', title: 'Delete' }, { id: 'cancel' }]); // no "ok": Enter does not delete
		for (const view of [panel, tabBar].filter(v => v)) await joplin.views.panels.onMessage(view, m => actions.hasOwnProperty(m.type) && Promise.resolve(actions[m.type](m)).catch((e: any) => { if (!/^(search|ready)$/.test(m.type)) notify(`JLIDE: ${e?.message || e}`, ToastType.Error); throw e; }));
		await joplin.views.panels.onMessage(picker, m => { picked = Number.isInteger(m.index) ? m.index : -1; }); await windowCss(); // (listening before the script can talk; and Joplin's window styled)
		for (const view of [panel, tabBar, picker].filter(v => v)) await joplin.views.panels.addScript(view, './panel.js'); // works for dialogs too

		await joplin.contentScripts.register(ContentScriptType.CodeMirrorPlugin, 'jlideCursor', './cursor.js'); await joplin.contentScripts.onMessage('jlideCursor', (m: any) => {
			if (m.command) return ours.has(`jlide.${m.command}`) && run(`jlide.${m.command}`); // the editor's own keys (on Android) and Ctrl+Alt+scroll: JLIDE's commands only
			// A Markdown editor starting asks for line numbers. Just after a jump, the cursor's line is not taken (Joplin may move it, into a tall table above)
			if (m.lineNumbers) return state.lineNumbers; if (!Number.isInteger(m.line) || Date.now() - jumpedAt < 1000) return; const current = state.headings.reduce((c, h, i) => (h.line <= m.line ? i : c), -1); // the last heading at or above the cursor
			if (current !== state.current) { state.current = current; toPanel({ current }); } // alone: redraws only the outline
		});

		const flip = async (k: 'hideBars' | 'lineNumbers') => { await joplin.settings.setValue(k, state[k] = !state[k]); push(); }, mac = /Mac/.test(navigator.platform), toggle = async () => joplin.views.panels.show(panel, !(await joplin.views.panels.visible(panel))), keys: Record<string, string> = { synchronize: 'CmdOrCtrl+S', newNote: 'CmdOrCtrl+N', setTags: mac ? 'Option+Cmd+T' : 'Ctrl+Alt+T', toggleMenuBar: 'Ctrl+Shift+M' }; // Joplin's, for the tooltips
		const items: MenuItem[] = []; for (const [name, label, accelerator, execute] of [ // default shortcuts, all changeable in Keyboard Shortcuts
			['toggle', 'show or hide the panel', 'CmdOrCtrl+Shift+A', toggle], ['menu', "show or hide the panel's menu", mac ? 'Ctrl+Cmd+M' : 'Ctrl+Shift+W', showing({ toggleMenu: true })], // one-handed; the menu (Cmd+Shift+Q logs out on macOS)
			// Search; fold or unfold a section (Ctrl+Shift+O is Joplin's), or everything in it (the key next to it; no Alt, which is AltGr on the right in many layouts)
			['search', 'search all notes', mac ? 'Cmd+Option+F' : 'Ctrl+Shift+F', showing({ focusSearch: true })], ...[['outline', 'H', 'Headings', 'J'], ['notes', 'X', 'Notebooks', 'C']].flatMap(([section, key, all, allKey]) => [[`toggle${section[0].toUpperCase()}${section.slice(1)}`, `fold or unfold the ${section}`, `CmdOrCtrl+Shift+${key}`, showing({ toggleSection: section })], [`fold${all}`, `fold or unfold all ${all.toLowerCase()}`, `CmdOrCtrl+Shift+${allKey}`, showing({ foldAll: section })]]),
			['gotoHeading', 'go to heading', 'CmdOrCtrl+Shift+E', () => { const h = state.headings; return pick('Go to heading', h, i => jumpTo(state.headings.indexOf(h[i]), true)); }], // (none if a sync changed the note meanwhile)
			['gotoNote', 'go to note by notebook', 'CmdOrCtrl+Shift+R', pickNote], // next to E; Ctrl+Shift+D duplicates a line
			// Previous and next note (in open notebooks) and heading (Option+arrows move by word on macOS)
			...([['note', 'Note', 'Shift+', stepNote], ['heading', 'Heading', '', stepHeading]] as [string, string, string, (by: number) => any][]).flatMap(([what, What, shift, step]) => [['previous', 'Left', -1], ['next', 'Right', 1]].map(([dir, arrow, by]: any[]) => [`${dir}${What}`, `${dir} ${what}`, `${mac ? 'Ctrl+Option' : 'Ctrl+Alt'}+${shift}${arrow}`, () => step(by)])),
			['nextTab', 'next tab', 'Ctrl+Tab', () => stepTab(1)], ['previousTab', 'previous tab', 'Ctrl+Shift+Tab', () => stepTab(-1)],
			['closeTab', 'close tab', mac ? 'Cmd+Option+W' : 'Ctrl+F4', () => closeTab()], // Cmd+W closes Joplin's window
			['reopenTab', 'reopen closed tab', 'CmdOrCtrl+Alt+Shift+T', async () => { while (closedTabs.length) { const id = closedTabs.pop(); if (!(await joplin.data.get(['notes', id], { fields: ['deleted_time'] }).catch((e: any) => ({ deleted_time: +missing(e) }))).deleted_time) return run('openNote', id); } }], // skipping deleted notes, and those in the trash; Ctrl+Shift+T inserts the time
			['clean', 'delete unused attachments', undefined, cleanAttachments], ['lineNumbers', 'show or hide line numbers', mac ? 'Cmd+Option+Y' : 'Ctrl+Shift+Y', async () => { await flip('lineNumbers'); await run('editor.execCommand', { name: 'jlideLineNumbers', args: [state.lineNumbers] }).catch((): any => null); }], ['bars', 'show or hide note bars', mac ? 'Ctrl+Cmd+B' : 'Ctrl+Shift+Q', async () => { await flip('hideBars'); await windowCss(); }], ['tabBar', 'tab bar: with 2+ tabs, always or never', undefined, async () => { await joplin.settings.setValue('tabBar', state.tabBar = (state.tabBar + 1) % 3); push(); }],
		] as [string, string, string, ()=> any][]) {
			await joplin.commands.register({ name: `jlide.${name}`, label: `JLIDE: ${label}`, execute }); keys[`jlide.${name}`] = accelerator; ours.add(`jlide.${name}`);
			items.push({ commandName: `jlide.${name}`, accelerator }); }
		// Its own submenu under Tools; the shortcuts work as for any menu item. Joplin shows each command's label there, and every item needs a command (no separators)
		if (!mobile) await joplin.views.menus.create('jlide-menu', 'JLIDE', items, MenuItemLocation.Tools);

		// The shortcuts as set in Keyboard Shortcuts (Joplin keeps the changed ones in keymap-desktop.json), shown in the panel's tooltips; a missing or odd file is ignored
		for (const k of mobile ? [] : await (async () => joplin.require('fs-extra').readJson(`${await joplinSetting('profileDir')}/keymap-desktop.json`))().then(list => (Array.isArray(list) ? list : []), (): any[] => [])) if (typeof k?.command === 'string') keys[k.command] = k.accelerator; state.keys = Object.fromEntries(Object.entries(keys).filter(([, v]) => typeof v === 'string' && v && v.length < 100).map(([k, v]) => [k, v.replace('CmdOrCtrl', mac ? 'Cmd' : 'Ctrl').replace(/\bLeft$/, '←').replace(/\bRight$/, '→')]));
		// No polling: notebooks reload when another note is opened and after syncs; open notebooks also when the note changes
		const refreshAll = async (): Promise<any> => { if (refreshing) { again = true; return refreshing; } // one at a time: calls meanwhile make it run once more (quick note switches do not pile up)
			return refreshing = (async () => { do { again = false; const sorted = JSON.stringify(sorting); await loadSorting(); const resorted = JSON.stringify(sorting) !== sorted, fresh = (await changes()) || resorted;
				// No note changed: notebooks' note lists are not read again (nor the trash's), unless the open note is missing (just made, not yet in the log)
				const [, , note] = await Promise.all([loadFolders(!resorted), saveTabs(fresh), loadNote()]), key = note && `folders/${note.parent_id}`;
				await reloadOpen(undefined, false, fresh || (state.open.includes(key) && !state.notes[key]?.some(n => n.id === note.id))); push(); } while (again); })().finally(() => { refreshing = null; }); };
		await joplin.workspace.onNoteSelectionChange(refreshAll); await joplin.workspace.onNoteChange(async () => { const note = await loadNote(); if (note) await reloadOpen(note); else push(); }); // (none: a newer read is under way, or no note)
		await joplin.workspace.onSyncStart(() => { state.sync.running = true; push(); });
		// After a sync, its result at once; a second later (Joplin logs note changes in the background) all again, as at a note switch, and tags with up to 500 notes
		await joplin.workspace.onSyncComplete(async (e: any) => { state.sync = { running: false, time: Date.now(), errors: !!e.withErrors }; foldersAt = ''; push(); await sleep(1000); await Promise.all([loadTags(), refreshAll()]); await reloadOpen(undefined, 500, false); }); // (see reloadOpen)
		await loadTags(); await refreshAll(); }, });
