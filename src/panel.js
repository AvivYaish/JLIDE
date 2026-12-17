/* global webviewApi */ // JLIDE's UI: the side panel, the tab bar and the pickers. Talks only to the plugin.
(function start() {
	const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), send = msg => webviewApi.postMessage(msg);
	// Joplin's commands, run by the plugin; movable: a notebook, live or deleted
	const command = (name, ...args) => send({ type: 'command', name, args }), openNote = id => command('openNote', id), movable = id => /^(folders|trash)\//.test(id), onMessage = fn => webviewApi.onMessage(m => fn(m.message || m));
	const $ = (selector, root = document) => root.querySelector(selector), flip = (set, x) => set.delete(x) || set.add(x);
	// Scrolling as steps: one a mouse notch, or each 50 px of a touchpad's scroll; at most one each 60 ms, so that a long scroll keeps stepping
	const anywhere = e => e.ctrlKey && (e.altKey || e.getModifierState('AltGraph')) && (e.shiftKey ? 'stepNote' : 'stepHeading'); // Ctrl+Alt+scroll over the panel or tabs: headings; with Shift, notes
	const wheelSteps = step => { let sum = 0, seen = 0, stepped = 0; return (e, ...args) => { const d = (e.deltaY || e.deltaX) * (e.deltaMode ? 40 : 1), now = Date.now(); e.preventDefault(); if (!d) return;
		sum = now - seen > 200 || Math.sign(d) !== Math.sign(sum) ? Math.sign(d) * 50 : Math.max(-100, Math.min(100, sum + d)); seen = now; // a new scroll steps at once
		if (Math.abs(sum) >= 50 && now - stepped >= 60) { stepped = now; sum -= Math.sign(sum) * 50; step(Math.sign(d), ...args); } }; };
	// Puts html (drawn before as was) in place of nodes. When only classes changed, it sets them on the nodes there, which stay: a scroll over them goes on
	const redraw = (parent, nodes, was, html, before) => { const t = document.createElement('template'), all = list => [...list].filter(n => n.nodeType === 1).flatMap(n => [n, ...n.querySelectorAll('*')]), plain = h => h.replace(/ class="[^"]*"/g, '');
		t.innerHTML = html; const old = all(nodes), now = all(t.content.childNodes); if (plain(was) === plain(html) && old.length === now.length) old.forEach((n, i) => n.setAttribute('class', now[i].getAttribute('class') || '')); else { nodes.forEach(n => n.remove()); parent.insertBefore(t.content, before); } };
	if ($('#nav-pick')) return picker($('#nav-pick'), $('#nav-pick-form')); else if ($('#nav-tabs')) return tabBar($('#nav-tabs'));
	const app = $('#nav-app'); if (!app) return setTimeout(start, 30); // the HTML may arrive after this script
	let sectionsSent = null, state = null, results = null, shownCurrent = -1, shown = ['', ''], chosen = null, typing = null, searched = '', edited = false, anchor = null, dragged = null, errorsShown = 0;
	const selected = new Set(); // selected notes, as in Joplin's note list: the open one, or several picked with Ctrl/Cmd or Shift
	// noteId -> unfolded headings (all folded at first; those of the last 500 notes); folded sections
	const openHeadings = new Map(), closedSections = new Set(['tags']), unfolded = () => { if (!openHeadings.has(state.noteId)) openHeadings.set(state.noteId, new Set()).size > 500 && openHeadings.delete(openHeadings.keys().next().value); return openHeadings.get(state.noteId); };

	// One line of the outline, tree or search results. twisty: 'down', 'right', '' (blank) or null (none).
	// dir="auto" shows right-to-left titles the right way round, while arrows and icons stay on the left.
	const row = (action, id, depth, twisty, icon, label, extra = '', sub = '', buttons = '') =>
		`<div class="nav-row ${extra}" tabindex="-1"${action === 'open' || movable(id) ? ' draggable="true"' : ''} data-action="${action}" data-id="${esc(id)}" style="--depth:${depth}" title="${esc(label)}">${
			twisty === null ? '' : `<span class="nav-twisty"${action === 'jump' && twisty ? ` data-action="fold" data-id="${id}"` : ''}>${twisty ? `<i class="fas fa-caret-${twisty}"></i>` : ''}</span>`
		}${icon.startsWith('<') ? icon : icon ? `<i class="${icon} nav-icon"></i>` : ''}<span class="nav-label" dir="auto">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${buttons}</div>`;
	const isCurrent = id => (selected.size ? selected.has(id) : id === state.noteId), noteRow = (n, depth, sub) => row('open', n.id, depth, null, n.is_todo ? `far fa-${n.todo_completed ? 'check-' : ''}square` : 'far fa-file-alt',
		n.title, `${isCurrent(n.id) ? 'nav-current' : ''} ${n.deleted_time ? 'nav-trashed' : ''}`, sub);
	// A button, its shortcut in its tooltip
	const key = action => (state?.keys?.[action] ? ` (${esc(state.keys[action])})` : ''), button = (action, icon, title) => `<button data-action="${action}" title="${title}${key(action)}"><i class="fas fa-${icon}"></i></button>`;
	// A section's tooltip: its shortcuts (those that can be changed, as set now)
	const sectionTip = name => { const k = (cmd, what) => (state?.keys?.[cmd] ? [`${state.keys[cmd]}: ${what}`] : []), mac = /Mac/.test(navigator.platform), alt = mac ? 'Ctrl+Option' : 'Ctrl+Alt', fold = mac ? 'Cmd+Option' : 'Ctrl+Shift', cmd = mac ? 'Cmd' : 'Ctrl';
		return ({ outline: [...k('jlide.toggleOutline', 'fold or unfold this section'), ...k('jlide.foldHeadings', 'fold or unfold all headings'), ...k('jlide.gotoHeading', 'go to a heading'), ...k('jlide.previousHeading', 'previous heading'), ...k('jlide.nextHeading', 'next heading'), `${alt}+scroll (panel, tabs, editor): previous or next heading`, `Editor: ${fold}+[ or ] fold or unfold, ${fold}+/ either, ${alt}+[ or ] all`],
			notes: [...k('jlide.toggleNotes', 'fold or unfold this section'), ...k('jlide.foldNotebooks', 'fold or unfold all notebooks'), ...k('jlide.gotoNote', 'go to a note'), ...k('jlide.previousNote', 'previous note'), ...k('jlide.nextNote', 'next note'), `${alt}+Shift+scroll (panel, tabs, editor): previous or next note`, `↑ ↓, ← → or ${fold}+/, Enter: move, fold, open`, `${cmd} or Shift+click, ${cmd}+A: select`, 'Delete: trash (Shift: for good) · F2: rename · Space: tick'], tags: [...k('setTags', 'tags of the open note'), 'F2: rename a tag'] }[name] || []).join('\n'); };
	const section = (name, content, buttons = '') => `<div class="nav-row nav-section${closedSections.has(name) ? ' nav-closed' : ''}" tabindex="-1" data-action="section" data-id="${name}" title="${esc(sectionTip(name))}"><span class="nav-twisty">
		<i class="fas fa-caret-${closedSections.has(name) ? 'right' : 'down'}"></i></span>${name}<span class="nav-buttons">${buttons}</span></div>${closedSections.has(name) ? '' : content() || '<span class="nav-empty">None</span>'}`;
	app.innerHTML = `<div class="nav-top"><input class="nav-search" placeholder="Search" spellcheck="false">${button('clearSearch', 'times', 'Clear search (Esc)')}${button('synchronize', 'sync-alt', 'Synchronize')}${button('menu', 'bars', 'View')}</div>
		<div class="nav-menu" hidden></div><div class="nav-log" hidden>${button('closeLog', 'times', 'Close')}<pre></pre></div><div class="nav-body"></div>`;
	const input = $('.nav-search', app), logBox = $('.nav-log', app), body = $('.nav-body', app), menu = $('.nav-menu', app);
	// The ☰ menu: Joplin's menu bar (not on macOS), this panel, the note's bars, the tab bar and how many tabs; drawn as it opens
	const menuHtml = () => [!/Mac/.test(navigator.platform) && ['toggleMenuBar', 'bars', 'Menu bar', "Show or hide Joplin's menu bar"], ['jlide.toggle', 'eye-slash', 'Hide panel', 'Hide this panel'], ['jlide.bars', 'compress', 'Note bars', "The note's title, details and toolbar", !state.hideBars],
		['jlide.lineNumbers', 'sort-numeric-down', 'Line numbers', 'In the Markdown editor', state.lineNumbers],
		['jlide.reopenTab', 'undo', 'Reopen closed tab', 'Most recent first'], ['jlide.tabBar', ['window-restore', 'window-maximize', 'window-close'][state.tabBar] || 'window-restore', `Tabs: ${['2+', 'always', 'never'][state.tabBar] || '2+'}`, 'Show the tab bar: with 2+ tabs, always or never'], ['tabLimit', 'list-ol', `Max tabs: ${state.tabLimit || 10}`, 'How many tabs can be open']].filter(Boolean).map(([action, icon, label, title, on]) => `<button data-action="${action}" title="${esc(title)}${key(action)}"><i class="fas fa-${icon}"></i>${esc(label)}${on ? '<i class="fas fa-check nav-on"></i>' : ''}</button>`).join('');

	function outlineHtml() { const h = state.headings, open = openHeadings.get(state.noteId) || new Set(), top = h.reduce((least, x) => Math.min(least, x.level), 6); // (no spread: a note may have 200,000 headings)
		let html = '', folded = null; // a folded heading, whose children are skipped
		h.forEach((x, i) => { if (folded && x.level > folded.level) return; // skipped
			const hasChildren = h[i + 1]?.level > x.level, end = () => h.findIndex((y, j) => j > i && y.level <= x.level); // (looked for only when folded)
			folded = hasChildren && !open.has(i) ? x : null; // a folded heading is highlighted for its hidden children too
			const current = state.current === i || (folded && state.current > i && (end() < 0 || state.current < end()));
			html += row('jump', i, x.level - top, hasChildren ? (folded ? 'right' : 'down') : '', '', x.text, `${x.level === top ? 'nav-strong' : ''} ${current ? 'nav-current' : ''}`);
		});
		return `<div class="nav-outline" style="${state.outlineShare ? `height:${state.outlineShare / 10}vh;max-height:none` : ''}">${html || '<span class="nav-empty">None</span>'}</div>`; // its size kept when empty
	}
	const group = (key, depth, icon, title, children = () => '', buttons = '') => { // a notebook, tag or the trash, and its contents when it is open
		const isOpen = state.open.includes(key); return row('toggle', key, depth, isOpen ? 'down' : 'right', icon + (isOpen && icon === 'fas fa-folder' ? '-open' : ''), title, key === chosen ? 'nav-current' : '', '', buttons)
			+ (isOpen ? children() + (state.notes[key] || []).map(n => noteRow(n, depth + 1)).join('') : ''); };
	const folderIcon = f => { try { const i = JSON.parse(f.icon); return i.type === 1 && i.emoji ? `<span class="nav-icon">${esc(i.emoji)}</span>` : i.type === 2 && i.dataUrl.length < 1e6 && /^data:image\/[\w.+-]+;base64,[\w+/=]+$/.test(i.dataUrl) ? `<img class="nav-icon" src="${i.dataUrl}">`
		: i.type === 3 && /^fa[srb] fa-[a-z0-9-]+$/.test(i.name) ? `<i class="${i.name} nav-icon"></i>` : 'fas fa-folder'; } catch { return 'fas fa-folder'; } }; // the notebook's icon, as chosen in Joplin: an emoji, a picture or an icon
	const childrenOf = folders => { const ids = new Set(folders.map(f => f.id)), kids = new Map(); for (const f of folders) { const p = ids.has(f.parent_id) ? f.parent_id : ''; kids.get(p)?.push(f) ?? kids.set(p, [f]); } return kids; }; // parent id -> notebooks, in order ("": the top)
	const treeHtml = (folders, prefix, parentId, depth, kids = childrenOf(folders)) => (kids.get(parentId) || []) // (kids: once per tree)
		.map(f => group(`${prefix}/${f.id}`, depth, folderIcon(f), f.title, () => treeHtml(folders, prefix, f.id, depth + 1, kids))).join(''); // notebooks, or deleted ones in the trash

	// What scrolls below the outline: the search results, or notebooks with the trash, and tags
	const rowsOf = html => html.split(/(?=<div class="nav-row|<span class="nav-empty)/).filter(Boolean); // one per row: rows hold no other rows
	const lowerHtml = () => `${results ? (results.error || !results.length ? `<span class="nav-empty">${results.error || 'No notes found'}</span>` : results.map(n => noteRow(n, 0, state.folders.find(f => f.id === n.parent_id)?.title)).join(''))
		: section('notes', () => treeHtml(state.folders, 'folders', '', 0)
			+ group('trash', 0, 'fas fa-trash', 'Trash', () => treeHtml(state.trashFolders, 'trash', '', 1), button('jlide.clean', 'broom', 'Delete unused attachments') + button('emptyTrash', 'dumpster', 'Empty trash')), button('newFolder', 'folder-plus', 'New notebook') + button('newNote', 'plus', 'New note, in the open note\'s notebook'))
			+ section('tags', () => state.tags.map(t => group(`tags/${t.id}`, 0, 'fas fa-tag', t.title)).join(''), button('setTags', 'tags', 'Tags of the open note'))}`; // in .nav-lower: notes and tags scroll on their own
	// onlyOutline: the heading at the cursor changed (redrawing hundreds of notes takes long). Folded sections: as saved, at first; then saved when they change
	function render(onlyOutline = false) { if (sectionsSent === null && state.closed) { closedSections.clear(); state.closed.forEach(c => closedSections.add(c)); } const folded = [...closedSections].join(); if (sectionsSent !== null && folded !== sectionsSent) send({ type: 'sections', closed: [...closedSections] }); sectionsSent = folded;
		const focused = body.contains(document.activeElement) && document.activeElement.dataset; // keep the keyboard focus on its row
		const outlineScroll = $('.nav-outline', app)?.scrollTop; app.classList.toggle('nav-mobile', !!state.mobile); app.classList.toggle('nav-wide-outline', !results && closedSections.has('notes') && !closedSections.has('outline')); // nav-mobile: hides what Android lacks
		// Only the parts whose HTML changed are drawn again (redrawing thousands of rows takes long): the outline, or what scrolls below it
		const top = results ? '' : section('outline', outlineHtml, button('jlide.gotoHeading', 'heading', 'Jump to a heading') + button('jlide.gotoNote', 'file-alt', 'Jump to a note')), lower = onlyOutline ? null : lowerHtml();
		// Below the outline, only the rows that changed: those between the unchanged ones at the start and at the end
		const box = $('.nav-lower', body) || (body.innerHTML = '<div class="nav-lower"></div>', shown = ['', ''], body.firstChild);
		if (!onlyOutline && lower !== shown[1]) { const was = rowsOf(shown[1]), now = rowsOf(lower), same = Math.min(was.length, now.length); let a = 0, b = 0; while (a < same && was[a] === now[a]) a++; while (b < same - a && was[was.length - 1 - b] === now[now.length - 1 - b]) b++;
			if (box.children.length !== was.length) box.innerHTML = now.join(''); else redraw(box, [...box.children].slice(a, was.length - b), was.slice(a, was.length - b).join(''), now.slice(a, now.length - b).join(''), box.children[was.length - b] || null); shown[1] = lower; }
		if (top !== shown[0]) { const nodes = [...body.childNodes]; redraw(body, nodes.slice(0, nodes.indexOf(box)), shown[0], top, box); shown[0] = top; }
		if (focused) $(`.nav-row[data-action="${focused.action}"][data-id="${CSS.escape(focused.id)}"]`, body)?.focus({ preventScroll: true });
		const outline = $('.nav-outline', app); if (outline) outline.scrollTop = outlineScroll; // keep its scroll, but follow the cursor
		if (state.current !== shownCurrent) { if (outline) $('.nav-current', outline)?.scrollIntoView({ block: 'nearest' }); shownCurrent = state.current; }
		const s = state.sync, time = s.time && new Date(s.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), sync = $('[data-action="synchronize"]', app);
		// the sync button's colour tells how the last sync went: green, red (errors) or plain (none yet)
		sync.className = s.running || !time ? '' : s.errors ? 'nav-bad' : 'nav-ok'; $('i', sync).classList.toggle('fa-spin', s.running);
		$('[data-action="menu"]', app).title = `View${key('jlide.menu')}`; sync.title = s.running ? 'Synchronizing...' : `Synchronize${key('synchronize')}: ${!time ? 'none yet' : `last sync at ${time}${s.errors ? ', with errors' : ''}`}`;
		if (!s.errors || s.running) logBox.hidden = true; else if (s.time !== errorsShown) { errorsShown = s.time; send({ type: 'syncError' }).catch(() => 'The sync had errors: see Joplin\'s log').then(t => { $('pre', logBox).textContent = t; logBox.hidden = false; }); } // once per failed sync
	}
	input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(async () => { // search as you type, once typing pauses: a slower, older search must not replace a newer one
		const query = input.value, found = query.trim() ? await send({ type: 'search', query: query.slice(0, 1000) }).catch(() => ({ error: 'Invalid search' })) : null;
		if (query === input.value) { results = found; searched = query; render(); } }, 150); });
	input.addEventListener('keydown', e => {
		if (e.key === 'Escape') { input.value = ''; results = null; render(); } else if (e.key === 'ArrowDown') { e.preventDefault(); $('.nav-row', body)?.focus(); } // into the results or the tree
		if (e.key === 'Enter' && results?.[0] && searched === input.value) openNote(results[0].id); // not an older search's
	});

	// Selecting notes as in Joplin's note list: a plain click (or arrow key) selects one note and opens it; Ctrl/Cmd+click adds or
	// removes one; Shift+click or Shift+arrows select a range; Ctrl/Cmd+A selects all listed notes; Esc unselects
	// shownSelection: what Delete and dragging act on, the selected notes still listed (a refresh may have moved some away)
	const listedNotes = () => [...body.querySelectorAll('.nav-row[data-action="open"]')].map(r => r.dataset.id), shownSelection = () => { const listed = new Set(listedNotes()); return [...selected].filter(x => listed.has(x)); };
	// Marks the selected rows as a redraw would, but quicker
	const restyle = () => { for (const r of body.querySelectorAll('.nav-row[data-action="open"], .nav-row[data-action="toggle"]')) r.classList.toggle('nav-current', r.dataset.action === 'open' ? isCurrent(r.dataset.id) : r.dataset.id === chosen); shown[1] = lowerHtml(); };
	function selectNote(id, e) {
		if ((e.ctrlKey || e.metaKey || e.shiftKey) && !selected.size) selected.add(anchor = e.from || state.noteId); // starting from one note
		if (e.ctrlKey || e.metaKey) { flip(selected, id); anchor = id; } else if (e.shiftKey) {
			const ids = listedNotes(), [from, to] = [ids.indexOf(anchor), ids.indexOf(id)].sort((a, b) => a - b);
			selected.clear(); ids.slice(from, to + 1).forEach(x => selected.add(x));
		} else { selected.clear(); selected.add(anchor = id); openNote(id); } restyle();
	}
	// Joplin's note list keys, on any row: arrows, Page Up/Down and Home/End move (and select notes), Left/Right fold and unfold,
	// Enter opens (on a note: goes to its title), Delete trashes notes, Shift+Delete deletes them for good, Space ticks a to-do
	body.addEventListener('keydown', e => {
		const el = e.target.closest('.nav-row'), rows = [...body.querySelectorAll('.nav-row')], i = rows.indexOf(el); if (!el) return;
		const { action, id } = el.dataset, page = Math.max(1, Math.floor(body.clientHeight / el.offsetHeight) - 1), twisty = $('.nav-twisty i', el);
		const to = { ArrowUp: i - 1, ArrowDown: i + 1, PageUp: i - page, PageDown: i + page, Home: 0, End: rows.length - 1 }[e.key];
		if (to !== undefined) { const r = rows[Math.max(0, Math.min(rows.length - 1, to))]; r.focus(); r.scrollIntoView({ block: 'nearest' });
			if (r.dataset.action === 'open') selectNote(r.dataset.id, { shiftKey: e.shiftKey, from: action === 'open' && id });
		} else if (twisty && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || (e.code === 'Slash' && (e.ctrlKey || e.metaKey) && (e.shiftKey || e.altKey)))) { // Ctrl+Shift+/ (Cmd+Option+/): either, as in the editor
			if (e.code === 'Slash' || twisty.classList.contains('fa-caret-down') !== (e.key === 'ArrowRight')) ($('[data-action="fold"]', el) || el).click();
		} else if (e.key === 'Enter') action === 'open' ? command('focusElementNoteTitle') : el.click();
		else if ((action === 'open' || movable(id)) && (e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey))) { // Cmd+Backspace on macOS
			const ids = action !== 'open' ? [] : selected.has(id) ? shownSelection() : [id], trashed = new Set([...body.querySelectorAll('.nav-trashed')].map(r => r.dataset.id));
			const forGood = e.shiftKey || (e.altKey && e.metaKey) || id.startsWith('trash/') || (ids.length && ids.every(x => trashed.has(x))); // in the trash, Delete deletes for good: never notes outside it
			send(action !== 'open' ? { type: 'deleteFolder', id: id.split('/')[1], forGood } // a notebook (the plugin asks first)
				: { type: 'command', name: forGood ? 'permanentlyDeleteNote' : 'deleteNote', args: [ids] }) // notes (Joplin asks)
				.then(() => results && input.dispatchEvent(new Event('input'))); // search again
		} else if (e.key === ' ' && $('.fa-square, .fa-check-square', el)) send({ type: 'toggleTodo', id, done: !$('.fa-check-square', el) }); // to-dos only
		else if (e.key === 'F2' && action === 'open') openNote(id).then(() => command('focusElementNoteTitle')); // rename a note in its title
		else if (e.key === 'F2' && /^(folders|tags)\//.test(id)) { id[0] === 'f' ? command('openFolderDialog', { folderId: id.split('/')[1] }) : command('renameTag', id.split('/')[1]); edited = true; } // Joplin's notebook dialog (name and icon) or tag box
		else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) { listedNotes().forEach(x => selected.add(x)); render(); }
		else if (e.key === 'Escape' && selected.size > 1) { selected.clear(); render(); }
		else return; e.preventDefault(); });
	app.addEventListener('click', e => {
		const el = e.target.closest('[data-action]'), { action, id } = el?.dataset || {}; if (action !== 'menu') menu.hidden = true; // any click closes the menu
		if (action === 'fold') { flip(unfolded(), +id); render(); } // (unfolded headings of the last 500 notes)
		else if (action === 'section') { flip(closedSections, id); render(); } // outline, notes, tags
		else if (action === 'toggle') send({ type: 'toggle', key: id }); else if (action === 'jump') send({ type: 'jump', index: +id }); else if (action === 'open') selectNote(id, e);
		else if (action === 'menu') { menu.innerHTML = menuHtml(); menu.hidden = !menu.hidden; } else if (action === 'tabLimit') send({ type: 'tabLimit' });
		else if (action === 'closeLog') logBox.hidden = true; else if (action === 'clearSearch') { input.value = ''; results = null; render(); input.focus(); }
		else if (action) { command(action); edited ||= action === 'setTags'; } // synchronize, toggleMenuBar, newFolder, newNote, setTags, jlide.*
	});
	// Drag notes (the selected ones, if the dragged note is one of them) onto a notebook to move them there; drag a notebook onto
	// another, or onto the NOTES heading (the top level). dragged: the notes' ids, or a notebook's "folders/<id>"
	const dropTarget = e => { $('.nav-drop', body)?.classList.remove('nav-drop'); return e?.target.closest?.('.nav-row[data-id^="folders/"], .nav-row[data-id="trash"], .nav-section[data-id="notes"]'); };
	body.addEventListener('dragstart', e => { const id = e.target.dataset.id; dragged = movable(id) ? id : selected.has(id) ? shownSelection() : [id]; });
	body.addEventListener('dragover', e => { const t = dropTarget(e); if (t && dragged && (t.dataset.id === 'trash' ? !String(dragged).startsWith('trash/') : typeof dragged === 'string' || t.dataset.id !== 'notes')) { t.classList.add('nav-drop'); e.preventDefault(); } });
	// Dropped on a notebook or NOTES (to: "", the top level): notes and notebooks move there, out of the trash too; on the Trash: they go to it, after asking
	body.addEventListener('drop', e => { const t = dropTarget(e), to = t?.dataset.id.slice(8) || '', id = typeof dragged === 'string' && dragged.split('/')[1]; if (!t || !dragged) return;
		send(t.dataset.id === 'trash' ? (id ? { type: 'deleteFolder', id, forGood: false } : { type: 'command', name: 'deleteNote', args: [dragged] })
			: !id ? { type: 'moveNotes', ids: dragged, folderId: to } : { type: dragged.startsWith('trash/') ? 'restoreFolder' : 'moveFolder', id, to }); });
	body.addEventListener('dragend', () => { dropTarget(); dragged = null; });
	// Scrolling scrolls, as usual; Ctrl+Alt+scroll steps through the headings, and with Shift the notes (in open notebooks)
	const steps = wheelSteps((by, type) => send({ type, by })); app.addEventListener('wheel', e => { const type = anywhere(e); if (type) steps(e, type); }, { passive: false });
	// A notebook, tag or the trash clicked or arrowed to is marked as selected, as a note is, until another row is
	body.addEventListener('focusin', e => { const id = e.target.dataset?.action === 'toggle' ? e.target.dataset.id : null; if (id !== chosen) { chosen = id; restyle(); } });
	// The menu: ↑ ↓ to move, Enter to choose, Esc to close; a click outside it closes it
	menu.addEventListener('keydown', e => { const b = [...menu.querySelectorAll('button')], i = b.indexOf(document.activeElement); if (e.key === 'Escape') menu.hidden = true; else if (/^Arrow(Down|Up)$/.test(e.key)) { e.preventDefault(); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length].focus(); } }); document.addEventListener('pointerdown', e => { if (!e.target.closest?.('.nav-menu, [data-action="menu"]')) menu.hidden = true; });
	addEventListener('blur', () => { menu.hidden = true; if (edited) edited = 'away'; }); // Joplin's tags or rename box took the focus...
	app.addEventListener('mouseover', () => { if (edited === 'away') { edited = false; send({ type: 'reload' }); } }); // ...and we are back
	app.addEventListener('mouseup', () => { // after dragging the outline's corner (which sets a height in px), keep it as a share of the panel's height
		const outline = $('.nav-outline', app); if (outline?.style.height.endsWith('px')) { send({ type: 'outlineShare', value: state.outlineShare = Math.round(outline.offsetHeight / innerHeight * 1000) }); render(); }
	});
	onMessage(m => {
		if (m.focusSearch) { input.focus(); input.select(); return; } if (m.toggleMenu && state) { menu.innerHTML = menuHtml(); menu.hidden = !menu.hidden; if (!menu.hidden) $('button', menu).focus(); return; } if (state && /^(outline|notes)$/.test(m.toggleSection)) { flip(closedSections, m.toggleSection); render(); return; } if (state && /^(outline|notes)$/.test(m.foldAll)) { closedSections.delete(m.foldAll); if (m.foldAll === 'notes') send({ type: 'foldNotebooks' }); else { const open = unfolded(); if (open.size) open.clear(); else state.headings.forEach((_, i) => open.add(i)); } render(); return; } // the menu from its shortcut has the keyboard; fold all: headings or notebooks, closed if any is open. Then: only the heading at the cursor, or all
		if (!m.headings) { if (state) { state.current = m.current; render(true); } return; } if (m.noteId !== state?.noteId) selected.clear(); state = { ...m, notes: m.notes || state?.notes || {} }; render(); }); // a selection ends when another note opens
	send({ type: 'ready' }).then(s => { if (s) { state = s; render(); } });

	// The tab bar: click a tab to show its note, click its × or middle-click it to close it, drag it onto another tab to move it
	function tabBar(bar) { let dragged = null, drawn = '';
		const steps = wheelSteps((by, type) => send({ type, by })); bar.addEventListener('wheel', e => steps(e, anywhere(e) || 'stepTab'), { passive: false }); // scrolling over the tab bar steps through the tabs
		const tabId = e => e.target.closest?.('[data-id]')?.dataset.id, onTab = (e, close) => { const id = tabId(e); if (id) close ? send({ type: 'closeTab', id }) : openNote(id); };
		const draw = s => { const html = s.tabs.map(t => `<div class="nav-tab${t.id === s.noteId ? ' nav-current' : ''}" draggable="true" data-id="${esc(t.id)}"
			title="${esc(t.title)}"><span dir="auto">${esc(t.title || 'Untitled')}</span><i class="fas fa-times" data-close="1" title="Close${s.keys?.['jlide.closeTab'] ? ` (${esc(s.keys['jlide.closeTab'])})` : ''}"></i></div>`).join(''); if (html !== drawn) redraw(bar, [...bar.childNodes], drawn, drawn = html, null); }; // the same tabs: only the marks change
		bar.addEventListener('click', e => onTab(e, !!e.target.dataset.close)); bar.addEventListener('auxclick', e => e.button === 1 && onTab(e, true)); // middle-click
		const side = e => { // the tab under the pointer, and whether the drop goes after it (its right half); marks the spot
			bar.querySelector('.nav-before, .nav-after')?.classList.remove('nav-before', 'nav-after');
			const tab = e.target.closest?.('[data-id]'), box = tab?.getBoundingClientRect();
			return tab && tab.dataset.id !== dragged && { tab, after: e.clientX > box.left + box.width / 2 };
		};
		bar.addEventListener('dragover', e => { const s = side(e); if (s) { s.tab.classList.add(s.after ? 'nav-after' : 'nav-before'); e.preventDefault(); } });
		bar.addEventListener('drop', e => { const s = side(e); if (dragged && s) send({ type: 'moveTab', id: dragged, to: s.tab.dataset.id, after: s.after }); });
		bar.addEventListener('dragstart', e => { dragged = tabId(e); }); bar.addEventListener('dragend', () => { side({ target: bar }); dragged = null; });
		onMessage(draw); send({ type: 'ready' }).then(s => s && draw(s)); }
	// The pickers (rows drawn by the plugin): type to filter by text or number (a leading @ is skipped, as in Joplin's @notebook), arrows to choose, Enter, ✓ or click to go.
	// The choice is sent as it changes: on Android, where Enter and taps cannot close the picker, its OK button then jumps there.
	function picker(list, form) { const rows = [...list.children], shown = () => rows.filter(r => !r.hidden); let active = null;
		// The row chosen: marked, and sent (-1: nothing matches the filter)
		const select = r => { active?.classList.remove('nav-current'); active = r; r?.classList.add('nav-current'); r?.scrollIntoView({ block: 'nearest' }); send({ type: 'pick', index: r ? +r.dataset.id : -1 }); };
		form.q.addEventListener('input', () => { rows.forEach(r => { r.hidden = !r.textContent.toLowerCase().includes(form.q.value.toLowerCase().replace(/^@/, '')); }); select(shown()[0]); });
		form.q.addEventListener('keydown', e => { const v = shown(); if (/^Arrow(Down|Up)$/.test(e.key)) { e.preventDefault(); select(v[(v.indexOf(active) + (e.key === 'ArrowDown' ? 1 : v.length - 1)) % v.length]); } });
		list.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { select(r); form.requestSubmit(); } });
		form.addEventListener('submit', e => e.preventDefault()); $('[data-cancel]', form)?.addEventListener('click', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
		// (Joplin's own listeners close the picker on desktop: on a submit, and on Esc, which ✕ imitates)
		select(rows[0]); form.q.focus(); }
}());
