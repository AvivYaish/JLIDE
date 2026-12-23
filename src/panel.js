/* global webviewApi */ // JLIDE's views: the side panel, the tab bar and the pickers. They draw the plugin's state (index.ts) and send it what is done
import { button, clamp, esc, mac, row as baseRow, stepKeys, wheelSteps, wrap } from './shared';
globalThis.exports = {}; // the built file ends by setting exports, which web pages lack

const $ = (selector, root = document) => root.querySelector(selector), $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const send = (type, ...args) => webviewApi.postMessage({ type, args }), command = (...args) => send('command', ...args), openNote = id => send('open', id);
const onWheel = (element, plain) => element.addEventListener('wheel', wheelSteps(name => command(`jlide.${name}`), plain), { passive: false });
const state = {};

/** A command's name and its shortcut, as set now */
const tip = name => { const { label, key } = state.commands[name]; return label[0].toUpperCase() + label.slice(1) + (key ? ` (${key})` : ''); };

/** For an up or down arrow key: the item before or after one, round the ends */
function arrow(e, items, item) {
	const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
	if (by) e.preventDefault();
	return by && items[wrap(items.indexOf(item), by, items.length)];
}

/** Dragging in box: what(element) is what is dragged; over(e, dragged) where it would land, if it can: { target, mark: its class meanwhile }; drop(dragged, place) */
function onDrag(box, what, over, drop) {
	let dragged = null, place = null;
	const at = to => { place?.target.classList.remove(place.mark); place = to; place?.target.classList.add(place.mark); };
	box.addEventListener('dragstart', e => { dragged = what(e.target); });
	box.addEventListener('dragover', e => { at(dragged && e.target.closest ? over(e, dragged) : null); if (place) e.preventDefault(); });
	box.addEventListener('drop', () => place && drop(dragged, place));
	box.addEventListener('dragend', () => { at(null); dragged = null; });
}

/** Puts rows (HTML, one element each) in box, drawing only those that changed; a row whose classes alone changed stays, so a scroll over it goes on */
function draw(box, rows) {
	const was = box.rows || [], same = Math.min(was.length, rows.length), CLASS = /class="([^"]*)"(?: aria-selected="(\w+)")?/;
	let start = 0, end = 0;
	while (start < same && was[start] === rows[start]) start++;
	while (end < same - start && was[was.length - 1 - end] === rows[rows.length - 1 - end]) end++;
	const old = [...box.children].slice(start, was.length - end), before = was.slice(start, was.length - end), now = rows.slice(start, rows.length - end);
	box.rows = rows;
	if (old.length !== now.length) {
		old.forEach(row => row.remove());
		if (box.children[start]) box.children[start].insertAdjacentHTML('beforebegin', now.join(''));
		else box.insertAdjacentHTML('beforeend', now.join(''));
	} else old.forEach((row, i) => {
		const [, classes, selected] = CLASS.exec(now[i]);
		if (before[i].replace(CLASS, '') !== now[i].replace(CLASS, '')) row.outerHTML = now[i];
		else { row.className = classes; if (selected) row.setAttribute('aria-selected', selected); }
	});
}

function sidePanel(app) {
	let results = null, searched = '', typing = 0; // the search: notes, or an error's text
	let chosen = null, anchor = null; // the notebook, tag or trash last clicked; where a range starts
	let edited = false, shownCurrent = -1, shownError = 0;
	const selected = new Set(); // several notes picked with Ctrl/Cmd or Shift; else empty, or the open one
	const local = name => button(`data-action="${name}"`, 'times', name === 'closeLog' ? 'Close' : 'Clear search (Esc)');
	/** A command's button; with text, an item of the menu (`on`: its tick, if it has one) */
	const action = (name, icon, text, on) => button(`data-action="${name}"${text ? ` role="menuitem${on === undefined ? '' : `checkbox" aria-checked="${!!on}`}"` : ''}`, icon, tip(name),
		text && esc(text) + (on ? '<i class="fas fa-check nav-on" aria-hidden="true"></i>' : ''));
	app.innerHTML = `<div class="nav-top"><input class="nav-search" placeholder="Search" aria-label="Search all notes" spellcheck="false">${local('clearSearch')}${action('synchronize', 'sync-alt')}${
		button('data-action="menu" aria-haspopup="menu" aria-expanded="false"', 'bars', tip('jlide.menu'))}</div><div class="nav-menu" role="menu" hidden></div><div class="nav-log" role="alert" hidden>${local('closeLog')}<pre></pre></div>
		<div class="nav-body" role="tree" aria-label="Outline, notes and tags"><div class="nav-head"></div><div class="nav-outline"></div><div class="nav-lower"></div></div>`;
	app.classList.toggle('nav-mobile', state.mobile);
	const [input, menu, log, body, head, outline, lower, sync] = ['.nav-search', '.nav-menu', '.nav-log', '.nav-body', '.nav-head', '.nav-outline', '.nav-lower', '[data-action=synchronize]'].map(s => $(s, app));

	// ---- Rows, as HTML

	const empty = text => `<span class="nav-empty">${text}</span>`, isFolder = id => /^(folders|trash)\//.test(id), isClosed = name => state.sections.includes(name);
	/** twisty: 'down', 'right', '' (blank) or null (none); it and the icon stay on the left of right-to-left titles */
	const row = (kind, id, depth, twisty, icon, label, { buttons = '', ...more } = {}) =>
		baseRow(`role="treeitem" aria-level="${depth + 1}"${twisty ? ` aria-expanded="${twisty === 'down'}"` : ''} tabindex="-1" ${kind === 'open' || isFolder(id) ? 'draggable="true" ' : ''}data-action="${kind}" data-id="${esc(id)}"`, depth, label, { ...more, after: buttons, before: `${
			twisty === null ? '' : `<span class="nav-twisty"${kind === 'jump' && twisty ? ` data-action="fold" data-id="${id}"` : ''}>${twisty && `<i class="fas fa-caret-${twisty}" aria-hidden="true"></i>`}</span>`}${
			icon.startsWith('<') ? icon : icon && `<i class="${icon} nav-icon" aria-hidden="true"></i>`}` });

	const isCurrent = id => (selected.size ? selected.has(id) : id === state.noteId);
	const noteRow = (n, depth, sub) => row('open', n.id, depth, null, n.is_todo ? `far fa-${n.todo_completed ? 'check-' : ''}square` : 'far fa-file-alt', n.title,
		{ sub, classes: `${isCurrent(n.id) ? 'nav-current' : ''} ${n.deleted_time ? 'nav-trashed' : ''}` });

	const editorKeys = mac ? 'Cmd+Option' : 'Ctrl+Shift', selectKey = mac ? 'Cmd' : 'Ctrl';
	const tips = { // a section's shortcuts: its commands', then the fixed ones
		outline: [['jlide.toggleOutline', 'jlide.foldHeadings', 'jlide.gotoHeading', 'jlide.previousHeading', 'jlide.nextHeading'],
			`${stepKeys}+scroll (panel, tabs, editor): previous or next heading`, `Editor: ${editorKeys}+[ or ] fold or unfold, ${editorKeys}+/ either, ${stepKeys}+[ or ] all`],
		notes: [['jlide.toggleNotes', 'jlide.foldNotebooks', 'jlide.gotoNote', 'jlide.previousNote', 'jlide.nextNote'],
			`${stepKeys}+Shift+scroll (panel, tabs, editor): previous or next note`, `↑ ↓, ← → or ${editorKeys}+/, Enter: move, fold, open`,
			`${selectKey} or Shift+click, ${selectKey}+A: select`, 'Delete: trash (Shift: for good) · F2: rename · Space: tick'],
		tags: [['jlide.toggleTags', 'setTags'], 'F2: rename a tag'],
	};
	const section = (name, buttons, rows) => {
		const [names, ...fixed] = tips[name], keys = names.map(c => state.commands[c]).filter(c => c.key).map(c => `${c.key}: ${c.label}`), closed = isClosed(name);
		return [row('section', name, 0, closed ? 'right' : 'down', '', name, { title: [...keys, ...fixed].join('\n'), classes: `nav-section ${closed ? 'nav-closed' : ''}`, buttons: `<span class="nav-buttons">${buttons}</span>` }),
			...(closed ? [] : rows())];
	};
	const orNone = rows => (rows.length ? rows : [empty('None')]);

	function headingRows() {
		const { headings, current } = state, open = new Set(state.unfolded), shown = [];
		let folded = 7, marked = -1; // folded: the depth of a folded heading, whose children are skipped; marked: the current heading, or the folded one it is in
		headings.forEach((h, i) => {
			if (h.depth > folded) return;
			const isParent = headings[i + 1]?.depth > h.depth;
			folded = isParent && !open.has(i) ? h.depth : 7;
			if (i <= current) marked = i;
			shown.push([h, i, isParent && (folded < 7 ? 'right' : 'down')]);
		});
		return orNone(shown.map(([h, i, twisty]) => row('jump', i, h.depth, twisty || '', '', h.text, { classes: `${h.depth ? '' : 'nav-strong'} ${i === marked ? 'nav-current' : ''}` })));
	}

	/** A notebook, tag or the trash, and its contents when it is open */
	const group = (key, depth, icon, title, children = () => [], buttons = '') => {
		const open = state.open.includes(key);
		return [row('toggle', key, depth, open ? 'down' : 'right', icon + (open && icon === 'fas fa-folder' ? '-open' : ''), title, { classes: key === chosen ? 'nav-current' : '', buttons }),
			...(open ? [...children(), ...(state.notes[key] || []).map(n => noteRow(n, depth + 1))] : [])];
	};
	/** A notebook's icon, as chosen in Joplin: an emoji, a picture or an icon */
	const folderIcon = folder => {
		try {
			const { type, emoji, dataUrl, name } = JSON.parse(folder.icon);
			if (type === 1 && emoji) return `<span class="nav-icon">${esc(emoji)}</span>`;
			if (type === 2 && dataUrl.length < 1e6 && /^data:image\/[\w.+-]+;base64,[\w+/=]+$/.test(dataUrl)) return `<img class="nav-icon" alt="" src="${dataUrl}">`;
			if (type === 3 && /^fa[srb] fa-[a-z0-9-]+$/.test(name)) return name;
		} catch { /* none */ }
		return 'fas fa-folder';
	};
	/** Notebooks, or deleted ones in the trash. Those whose parent is not listed are at the top */
	function tree(folders, prefix, depth) {
		const ids = new Set(folders.map(f => f.id)), kids = new Map();
		for (const f of folders) { const parent = ids.has(f.parent_id) ? f.parent_id : ''; kids.set(parent, kids.get(parent) || []).get(parent).push(f); }
		const under = (parent, at) => (kids.get(parent) || []).flatMap(f => group(`${prefix}/${f.id}`, at, folderIcon(f), f.title, () => under(f.id, at + 1)));
		return under('', depth);
	}
	const resultRows = () => (results.length && typeof results !== 'string' ? results.map(n => noteRow(n, 0, state.folders.find(f => f.id === n.parent_id)?.title)) : [empty(esc(results.length ? results : 'No notes found'))]);
	const lowerRows = () => [
		...section('notes', action('newFolder', 'folder-plus') + action('newNote', 'plus'), () => [...tree(state.folders, 'folders', 0),
			...group('trash', 0, 'fas fa-trash', 'Trash', () => tree(state.trashFolders, 'trash', 1), action('jlide.clean', 'broom') + action('emptyTrash', 'dumpster'))]),
		...section('tags', action('setTags', 'tags'), () => orNone(state.tags.flatMap(t => group(`tags/${t.id}`, 0, 'fas fa-tag', t.title))))];

	// ---- Drawing

	/** all: false when the notes and tags did not change (listing thousands of notes takes long) */
	function render(all = true) {
		const focused = body.contains(document.activeElement) && document.activeElement.dataset, showOutline = !results && !isClosed('outline');
		draw(head, results ? [] : section('outline', action('jlide.gotoHeading', 'heading') + action('jlide.gotoNote', 'file-alt'), () => []));
		outline.hidden = !showOutline;
		draw(outline, showOutline ? headingRows() : []);
		if (all) draw(lower, results ? resultRows() : lowerRows());
		app.classList.toggle('nav-wide-outline', showOutline && isClosed('notes'));
		if (focused?.id && !body.contains(document.activeElement)) $(`.nav-row[data-action="${focused.action}"][data-id="${CSS.escape(focused.id)}"]`, body)?.focus({ preventScroll: true }); // its row was drawn again
		if (state.current !== shownCurrent) { shownCurrent = state.current; $('.nav-current', outline)?.scrollIntoView({ block: 'nearest' }); }
	}
	/** The outline's height: a share of the panel's, once its corner was dragged */
	const sizeOutline = () => { outline.style.cssText = state.outlineShare ? `height: ${state.outlineShare / 10}vh; max-height: none` : ''; };
	/** The sync button: green after a good sync, red after one with errors, whose details show once */
	function renderSync() {
		const { running, time, errors } = state.sync, last = time ? `last sync at ${new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${errors ? ', with errors' : ''}` : 'none yet';
		sync.className = running || !time ? '' : errors ? 'nav-bad' : 'nav-ok';
		$('i', sync).classList.toggle('fa-spin', running);
		sync.title = running ? 'Synchronizing...' : `${tip('synchronize')}: ${last}`;
		if (!errors || running) log.hidden = true;
		else if (time !== shownError) { shownError = time; send('syncError').then(text => { $('pre', log).textContent = text || 'The sync had errors: see Joplin\'s log'; log.hidden = false; }); }
	}
	/** Joplin's menu bar (not on macOS), this panel, the note's bars, line numbers and tabs: drawn as it opens */
	const showMenu = on => { menu.hidden = !on; $('[data-action=menu]', app).setAttribute('aria-expanded', on); };
	function toggleMenu(focus) {
		showMenu(menu.hidden);
		if (menu.hidden) return;
		menu.innerHTML = [...(mac ? [] : [['toggleMenuBar', 'bars', 'Menu bar']]), ['jlide.toggle', 'eye-slash', 'Hide panel'], ['jlide.bars', 'compress', 'Note bars', !state.hideBars],
			['jlide.lineNumbers', 'sort-numeric-down', 'Line numbers', state.lineNumbers], ['jlide.reopenTab', 'undo', 'Reopen closed tab'],
			['jlide.tabBar', ['window-restore', 'window-maximize', 'window-close'][state.tabBar], `Tabs: ${['2+', 'always', 'never'][state.tabBar]}`], ['jlide.tabLimit', 'list-ol', `Max tabs: ${state.tabLimit}`]].map(item => action(...item)).join('');
		if (focus) $('button', menu).focus();
	}

	// ---- Search: as you type, once typing pauses; a slower, older search does not replace a newer one

	async function search() {
		const query = input.value, found = query.trim() ? await send('search', query) : null;
		if (query === input.value) { results = found; searched = query; render(); }
	}
	const clearSearch = () => { input.value = ''; results = null; render(); };
	input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(search, 150); });
	input.addEventListener('keydown', e => {
		if (e.key === 'Escape') clearSearch();
		else if (e.key === 'ArrowDown') { e.preventDefault(); $('.nav-row', body)?.focus(); } // into the results or the tree
		else if (e.key === 'Enter' && results?.[0]?.id && searched === input.value) openNote(results[0].id);
	});

	// ---- Selecting notes, as in Joplin's note list: a plain click (or arrow key) selects a note and opens it; Ctrl/Cmd+click adds or removes one;
	// Shift+click or Shift+arrows select a range; Ctrl/Cmd+A selects all listed notes; Esc unselects

	const listed = () => $$('[data-action=open]', body).map(r => r.dataset.id);
	/** What Delete and dragging a note act on: the selected notes still listed, if it is one of them */
	const withSelected = id => (selected.has(id) ? listed().filter(x => selected.has(x)) : [id]);
	function selectNote(id, { ctrlKey, metaKey, shiftKey, from = state.noteId }) {
		const add = ctrlKey || metaKey;
		if ((add || shiftKey) && !selected.size) selected.add(anchor = from); // starting from one note
		if (add) { selected.delete(id) || selected.add(id); anchor = id; }
		else if (shiftKey) {
			const ids = listed(), [first, last] = [ids.indexOf(anchor), ids.indexOf(id)].sort((a, b) => a - b);
			selected.clear();
			ids.slice(Math.max(0, first), last + 1).forEach(x => selected.add(x));
		} else { selected.clear(); selected.add(anchor = id); openNote(id); }
		render();
	}

	// ---- Keys, on any row, as in Joplin's note list

	/** Changes notes; a search that is shown is then run again, to show the change */
	const change = async (...args) => { await send(...args); if (results) search(); };
	function remove(id, forGood) { // in the trash, for good: never notes outside it. Joplin or the plugin asks first
		const ids = withSelected(id), trashed = new Set($$('.nav-trashed', body).map(r => r.dataset.id));
		if (isFolder(id)) change('deleteFolder', id.split('/')[1], forGood || id.startsWith('trash/'));
		else change('command', forGood || ids.every(x => trashed.has(x)) ? 'permanentlyDeleteNote' : 'deleteNote', ids);
	}
	async function rename(id) { // a note in its title; a notebook (and its icon) in Joplin's dialog; a tag in Joplin's box
		const [kind, itemId] = id.split('/');
		if (!itemId) { await openNote(id); return command('focusElementNoteTitle'); }
		edited = true;
		return kind === 'folders' ? command('openFolderDialog', { folderId: itemId }) : command('renameTag', itemId);
	}
	function moveTo(row, from, shiftKey) {
		row.focus();
		row.scrollIntoView({ block: 'nearest' });
		if (row.dataset.action === 'open') selectNote(row.dataset.id, { shiftKey, from });
	}
	body.addEventListener('keydown', e => {
		const el = e.target.closest('.nav-row');
		if (!el) return;
		const { action: kind, id } = el.dataset, { key, shiftKey, metaKey, altKey } = e, ctrl = e.ctrlKey || metaKey, isNote = kind === 'open';
		const rows = $$('.nav-row', body), i = rows.indexOf(el), page = Math.max(1, Math.floor(body.clientHeight / el.offsetHeight) - 1);
		const to = { ArrowUp: i - 1, ArrowDown: i + 1, PageUp: i - page, PageDown: i + page, Home: 0, End: rows.length - 1 }[key];
		const twisty = $('.nav-twisty i', el), box = $('.fa-square, .fa-check-square', el), either = e.code === 'Slash' && ctrl && (shiftKey || altKey); // Ctrl+Shift+/, as in the editor
		if (to !== undefined) moveTo(rows[clamp(to, 0, rows.length - 1)], isNote ? id : undefined, shiftKey);
		else if (twisty && (either || key === 'ArrowLeft' || key === 'ArrowRight')) {
			if (either || twisty.classList.contains('fa-caret-down') !== (key === 'ArrowRight')) ($('[data-action=fold]', el) || el).click();
		} else if (key === 'Enter') isNote ? command('focusElementNoteTitle') : el.click();
		else if ((isNote || isFolder(id)) && (key === 'Delete' || (key === 'Backspace' && metaKey))) remove(id, shiftKey || (altKey && metaKey)); // (Cmd+Backspace on macOS)
		else if (key === ' ' && box) change('toggleTodo', id, box.classList.contains('fa-square'));
		else if (key === 'F2' && (isNote || /^(folders|tags)\//.test(id))) rename(id);
		else if (key.toLowerCase() === 'a' && ctrl) { listed().forEach(x => selected.add(x)); render(); }
		else if (key === 'Escape' && selected.size > 1) { selected.clear(); render(); }
		else return;
		e.preventDefault();
	});
	menu.addEventListener('keydown', e => {
		if (e.key === 'Escape') { showMenu(false); $('[data-action=menu]', app).focus(); } // back to its button
		arrow(e, $$('button', menu), document.activeElement)?.focus();
	});

	// ---- Mouse

	const clicks = {
		open: selectNote, menu: () => toggleMenu(), closeLog: () => { log.hidden = true; }, clearSearch: () => { clearSearch(); input.focus(); },
	};
	app.addEventListener('click', e => {
		const { action: name, id } = e.target.closest('[data-action]')?.dataset || {};
		if (name !== 'menu') showMenu(false);
		if (clicks[name]) clicks[name](id, e);
		else if (/^(jump|fold|section|toggle)$/.test(name)) send(name, id);
		else if (name) { command(name); edited ||= name === 'setTags'; }
	});
	document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.nav-menu, [data-action=menu]')) showMenu(false); });
	body.addEventListener('focusin', ({ target: { dataset } }) => { // a notebook, tag or the trash is marked as selected until another row is
		const id = dataset.action === 'toggle' ? dataset.id : null;
		if (id !== chosen) { chosen = id; render(); }
	});
	// After Joplin's tags or rename box, which takes the focus: once back, read again
	addEventListener('blur', () => { showMenu(false); if (edited) edited = 'away'; });
	app.addEventListener('mouseover', () => { if (edited === 'away') { edited = false; send('reload'); } });
	app.addEventListener('mouseup', () => { // after dragging the outline's corner (which sets a height in px)
		if (outline.style.height.endsWith('px')) { send('outlineShare', state.outlineShare = Math.round(outline.offsetHeight / innerHeight * 1000)); sizeOutline(); }
	});
	onWheel(app);

	// ---- Dragging: notes or a notebook, live or deleted, onto a notebook moves them there, and onto the trash deletes them; a notebook onto the NOTES heading, to the top level

	onDrag(body, ({ dataset: { id } }) => (isFolder(id) ? id : withSelected(id)), (e, dragged) => { // a notebook's "folders/<id>", or notes' IDs
		const target = e.target.closest('[data-id^="folders/"], [data-id=trash], .nav-section[data-id=notes]'), id = target?.dataset.id, folder = typeof dragged === 'string';
		return id && (id === 'trash' ? !folder || dragged.startsWith('folders/') : folder || id !== 'notes') ? { target, mark: 'nav-drop' } : null;
	}, (dragged, { target: { dataset: { id } } }) => {
		const folder = typeof dragged === 'string' && dragged.split('/')[1], to = id.split('/')[1] || '';
		if (id === 'trash') folder ? send('deleteFolder', folder) : command('deleteNote', dragged);
		else folder ? send('moveFolder', folder, to) : send('moveNotes', dragged, to);
	});

	return {
		menu: () => toggleMenu(true), search: () => { input.focus(); input.select(); },
		changed: patch => {
			if ('noteId' in patch) selected.clear(); // a selection ends when another note opens
			if ('outlineShare' in patch) sizeOutline();
			if ('sync' in patch) renderSync();
			render(Object.keys(patch).some(key => /^(folders|trashFolders|tags|open|notes|noteId|sections)$/.test(key))); // (what the notes and tags show)
		},
	};
}

/** Click a tab to show its note, click its × or middle-click it to close it, drag it onto another to move it, scroll to step through them */
function tabBar(bar) {
	const onTab = (e, close) => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) close ? send('closeTab', id) : openNote(id); };
	bar.addEventListener('click', e => onTab(e, e.target.matches('i')));
	bar.addEventListener('auxclick', e => e.button === 1 && onTab(e, true));
	onWheel(bar, 'Tab');
	onDrag(bar, tab => tab.dataset.id, (e, dragged) => { // it lands after the tab under the pointer if over its right half
		const target = e.target.closest('[data-id]'), box = target?.getBoundingClientRect();
		return target && target.dataset.id !== dragged ? { target, mark: e.clientX > box.left + box.width / 2 ? 'nav-after' : 'nav-before' } : null;
	}, (dragged, { target, mark }) => send('moveTab', dragged, target.dataset.id, mark === 'nav-after'));
	bar.setAttribute('role', 'tablist');
	return { changed: () => draw(bar, state.tabs.map(t => `<div class="nav-tab ${t.id === state.noteId ? 'nav-current' : ''}" aria-selected="${t.id === state.noteId}" role="tab" draggable="true" data-id="${esc(t.id)}" title="${esc(t.title)}"><span dir="auto">${
		esc(t.title || 'Untitled')}</span><i class="fas fa-times" role="button" title="${esc(tip('jlide.closeTab'))}"></i></div>`)) };
}

/**
 * The pickers (rows drawn by the plugin): type to filter by text or number (a leading @ is skipped, as in Joplin's @notebook), arrows to choose, Enter, ✓ or click
 * to go. The choice is sent as it changes: on Android, where Enter and taps cannot close the picker, its OK button then goes there
 */
function picker(form) {
	const list = $('#nav-pick'), rows = [...list.children], shown = () => rows.filter(r => !r.hidden);
	let active = null;
	const mark = on => { active?.classList.toggle('nav-current', on); active?.setAttribute('aria-selected', on); };
	const select = r => {
		mark(false);
		active = r;
		mark(true);
		r?.scrollIntoView({ block: 'nearest' });
		send('pick', r ? +r.dataset.id : -1); // -1: nothing matches
	};
	form.q.addEventListener('input', () => {
		const text = form.q.value.toLowerCase().replace(/^@/, '');
		for (const r of rows) r.hidden = !r.textContent.toLowerCase().includes(text);
		select(shown()[0]);
	});
	form.q.addEventListener('keydown', e => {
		const next = arrow(e, shown(), active);
		if (next) select(next);
	});
	list.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { select(r); form.requestSubmit(); } });
	// On desktop, Joplin's own listeners close the picker: on a submit, and on Esc, which ✕ imitates
	form.addEventListener('submit', e => e.preventDefault());
	$('[data-cancel]', form)?.addEventListener('click', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
	select(rows[0]);
	form.q.focus();
}

(async function start() {
	const app = $('#nav-app'), bar = $('#nav-tabs'), form = $('#nav-pick-form');
	if (form) return picker(form);
	if (!app && !bar) return setTimeout(start, 30); // the HTML may arrive after this script
	let view = null; // messages: what changed in the state (of the notes, the lists that did; null for one that closed), or something to do
	const early = [], apply = ({ notes = {}, ...patch }) => {
		Object.assign(state, patch);
		for (const [key, list] of Object.entries(notes)) if (list) (state.notes ||= {})[key] = list; else delete state.notes?.[key];
	};
	webviewApi.onMessage(e => { const { state: patch, act } = e.message || e; if (act) view?.[act]?.(); else if (view) { apply(patch); view.changed(patch); } else early.push(patch); });
	Object.assign(state, await send('ready'));
	early.forEach(apply); // what came meanwhile is newer
	view = app ? sidePanel(app) : tabBar(bar);
	view.changed(state);
}());
