// End-to-end tests of a built JLIDE: node tests.js <dist> [--json]. Features are driven as a user would (the panel's DOM, Joplin's commands).
const assert = require('assert'), fs = require('fs');
const { boot, tick } = require('./fake'), seed = require('./seed');

const dist = process.argv[2], tests = [];
const test = (name, fn, group = 'feature') => tests.push({ name, fn, group });
const plain = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const eq = (a, b, m) => assert.deepStrictEqual(plain(a), plain(b), m), ok = (x, m) => assert.ok(x, m);
const start = (o = {}) => boot(dist, { seed, ...o });
const state = w => w.toPlugin('jlide', 'ready');
const ran = (w, name) => w.stats.ran.filter(r => r[0] === name).map(r => r.slice(1));
const drag = async (w, from, to, view = 'jlide', init = {}) => {
	const W = w.pages[view].window, ev = (t, more) => Object.assign(new W.Event(t, { bubbles: true, cancelable: true }), more);
	from.dispatchEvent(ev('dragstart')); to.dispatchEvent(ev('dragover', init)); const marked = to.className; to.dispatchEvent(ev('drop')); from.dispatchEvent(ev('dragend'));
	await tick(60);
	return marked;
};
const wheel = async (w, el, init) => { el.dispatchEvent(new (el.ownerDocument.defaultView.WheelEvent)('wheel', { bubbles: true, cancelable: true, deltaY: 100, ...init })); await tick(40); };
const noteRows = w => w.$$('.nav-body [data-action=open]').map(r => r.querySelector('.nav-label').firstChild.textContent + (r.classList.contains('nav-current') ? ' *' : ''));

// ---- Start
test('start: panel, sections, menu, window CSS, settings', async () => {
	const w = await start();
	eq(w.rows(), ['v outline', 'None', 'v notes', '> Archive', '> Projects', '> Trash', '> tags']);
	eq(Object.keys(w.defs).sort(), ['hideBars', 'lineNumbers', 'outlineShare', 'sections', 'tabBar', 'tabLimit', 'tabs']);
	ok(Object.values(w.defs).every(d => d.public === false));
	eq(w.menus[0][1], 'JLIDE'); ok(w.menus[0][2].length >= 22);
	ok(w.chromeCss.includes('user-dialog-button-bar') && !w.chromeCss.includes('.editor-toolbar'));
	eq(w.shown.tabs, false, 'tab bar hidden with no tabs');
	ok(Object.keys(w.registered).length >= 22);
	ok(Object.values(w.registered).every(c => c.label.startsWith('JLIDE: ')));
});
test('outline: headings as Joplin sees them; fenced code is skipped; markup is dropped', async () => {
	const w = await start(); await w.open(w.s.alpha);
	eq(w.rows().slice(0, 6), ['v outline', '> One', 'Two', 'One', 'Setext', 'With code and em ']);
	const s = await state(w);
	eq(s.headings.map(h => [h.num, h.slug, h.line]), [['1', 'one', 0], ['1.1', 'one-a', 2], ['1.1.1', 'deep', 4], ['1.2', 'one-b', 6], ['2', 'two', 7], ['3', 'one-2', 11], ['4', 'setext', 12], ['5', 'with-code-and-em', 14]]);
});
test('outline: click jumps by line in the Markdown editor, by anchor elsewhere or if the editor is closed', async () => {
	const w = await start(); await w.open(w.s.alpha);
	const lines = []; w.editor = c => lines.push(c);
	await w.click(w.row('Two'));
	eq(lines, [{ name: 'jlideGoToLine', args: [7] }]); eq(ran(w, 'scrollToHash'), []);
	ok(w.row('Two').classList.contains('nav-current'));
	w.global['editor.codeView'] = false;
	await w.click(w.row('One', 'jump')); eq(ran(w, 'scrollToHash'), [['one']]);
	w.global['editor.codeView'] = true; w.noEditor = true;
	await w.click(w.row('Setext')); eq(ran(w, 'scrollToHash'), [['one'], ['setext']]);
});
test('outline: twisty folds one heading; the command folds or unfolds all; folds are kept per note', async () => {
	const w = await start(); await w.open(w.s.alpha);
	await w.click(w.row('One', 'jump').querySelector('.nav-twisty'));
	eq(w.rows().slice(1, 5), ['v One', '  > One A', '  One B', 'Two']);
	eq(ran(w, 'editor.execCommand'), [], 'folding does not jump');
	await w.run('jlide.foldHeadings'); await tick(20);
	eq(w.rows().slice(1, 3), ['> One', 'Two']);
	await w.run('jlide.foldHeadings'); await tick(20);
	eq(w.rows().slice(1, 6), ['v One', '  v One A', '    Deep', '  One B', 'Two']);
	await w.open(w.s.eps); eq(w.rows().slice(1, 3), ['E1', 'E2']);
	await w.open(w.s.alpha); eq(w.rows().slice(1, 4), ['v One', '  v One A', '    Deep']);
});
test('outline: the current heading follows the editor cursor, marks a folded parent, and step commands wrap', async () => {
	const w = await start(); await w.open(w.s.alpha);
	w.editorSays({ line: 5 }); await tick(10);
	ok(w.row('One', 'jump').classList.contains('nav-current'), 'folded parent marked');
	eq((await state(w)).current, 2);
	await w.run('jlide.nextHeading'); eq((await state(w)).current, 3);
	w.editorSays({ line: 0 }); eq((await state(w)).current, 3, 'cursor reports just after a jump are ignored');
	for (let i = 0; i < 5; i++) await w.run('jlide.nextHeading');
	eq((await state(w)).current, 0, 'wraps to the first');
	await w.run('jlide.previousHeading'); eq((await state(w)).current, 7);
});
test('editor: runs JLIDE commands sent from it, and only those; tells whether line numbers are on', async () => {
	const w = await start({ settings: { lineNumbers: true } }); await w.open(w.s.alpha);
	await w.editorSays({ command: 'nextHeading' }); eq((await state(w)).current, 0);
	await w.editorSays({ command: 'nope' }); await w.editorSays({ command: 'synchronize' }); eq(ran(w, 'synchronize'), []);
	const on = await w.editorSays({ lineNumbers: true, start: true }); ok(on === true || on.lineNumbers === true);
});

// ---- Tabs
test('tabs: each opened note gets a tab next to the current one; bar shows from two tabs; titles follow', async () => {
	const w = await start();
	await w.open(w.s.alpha); eq(w.tabs(), ['Alpha *']); eq(w.shown.tabs, false);
	await w.open(w.s.eps); eq(w.tabs(), ['Alpha', 'Epsilon *']); eq(w.shown.tabs, true);
	await w.open(w.s.alpha); await w.open(w.s.delta); eq(w.tabs(), ['Alpha', 'Delta *', 'Epsilon']);
	await w.edit(w.s.delta, { title: 'Delta!' }); eq(w.tabs(), ['Alpha', 'Delta! *', 'Epsilon']);
	eq(JSON.parse(w.stored.tabs).map(t => t.title), ['Alpha', 'Delta!', 'Epsilon'], 'kept across restarts');
});
test('tabs: click shows, × and middle-click close, closing the current shows its neighbour, reopen restores', async () => {
	const w = await start();
	for (const n of ['alpha', 'eps', 'delta']) await w.open(w.s[n]);
	await w.click(w.$$('.nav-tab', 'tabs')[0]); eq(w.tabs(), ['Alpha *', 'Epsilon', 'Delta']);
	await w.click(w.$$('.nav-tab i', 'tabs')[1]); eq(w.tabs(), ['Alpha *', 'Delta']);
	w.$$('.nav-tab', 'tabs')[0].dispatchEvent(new w.pages.tabs.window.MouseEvent('auxclick', { bubbles: true, button: 1 })); await tick(60);
	eq(w.tabs(), ['Delta *']);
	await w.run('jlide.reopenTab'); await tick(40); eq(w.tabs(), ['Delta', 'Alpha *']);
	await w.run('jlide.reopenTab'); await tick(40); eq(w.tabs(), ['Delta', 'Alpha', 'Epsilon *']);
	await w.run('jlide.closeTab'); await tick(40); eq(w.tabs(), ['Delta', 'Alpha *']);
});
test('tabs: Ctrl+Tab steps and wraps; drag reorders; plain scroll over the bar steps', async () => {
	const w = await start();
	for (const n of ['alpha', 'eps', 'delta']) await w.open(w.s[n]);
	await w.run('jlide.nextTab'); await tick(40); eq(w.tabs(), ['Alpha *', 'Epsilon', 'Delta']);
	await w.run('jlide.previousTab'); await tick(40); eq(w.tabs(), ['Alpha', 'Epsilon', 'Delta *']);
	const [a, , d] = w.$$('.nav-tab', 'tabs');
	d.getBoundingClientRect = () => ({ left: 0, width: 100 });
	a.getBoundingClientRect = () => ({ left: 0, width: 100 });
	eq((await drag(w, d, a, 'tabs', { clientX: 10 })).includes('nav-before'), true);
	eq(w.tabs(), ['Delta *', 'Alpha', 'Epsilon']);
	const [d2, , e2] = w.$$('.nav-tab', 'tabs'); e2.getBoundingClientRect = () => ({ left: 0, width: 100 });
	await drag(w, d2, e2, 'tabs', { clientX: 90 }); eq(w.tabs(), ['Alpha', 'Epsilon', 'Delta *']);
	await wheel(w, w.$('#nav-tabs', 'tabs')); eq(w.tabs(), ['Alpha *', 'Epsilon', 'Delta']);
});
test('tabs: past the limit the first closes, never the current; the limit is set in a text picker', async () => {
	const w = await start({ settings: { tabLimit: 2 } });
	for (const n of ['alpha', 'eps', 'delta']) await w.open(w.s[n]);
	eq(w.tabs(), ['Epsilon', 'Delta *']);
	await w.click(w.$$('.nav-tab', 'tabs')[0]); await w.open(w.s.zeta); eq(w.tabs(), ['Zeta *', 'Delta'], 'the new tab sits next to the one it was opened from; the first closes');
	w.pickWith('abc'); await w.run('jlide.tabLimit'); await tick(40); eq(w.stats.toasts.pop().message.includes('1 to 100'), true);
	w.pickWith('1'); await w.run('jlide.tabLimit'); await tick(40); eq(w.tabs(), ['Zeta *']); eq(w.stored.tabLimit, 1);
	await w.run('jlide.reopenTab'); await tick(40); eq(w.tabs(), ['Delta *']);
});
test('tabs: tabs of deleted notes go; tab bar mode cycles 2+ / always / never', async () => {
	const w = await start();
	for (const n of ['alpha', 'eps']) await w.open(w.s[n]);
	await w.data.delete(['notes', w.s.alpha]); await w.open(w.s.delta); eq(w.tabs(), ['Epsilon', 'Delta *']);
	await w.run('jlide.tabBar'); eq(w.stored.tabBar, 1);
	await w.run('jlide.tabBar'); eq(w.stored.tabBar, 2); eq(w.shown.tabs, false);
	await w.run('jlide.tabBar'); eq(w.shown.tabs, true);
});
test('stored settings are made valid, whatever was stored', async () => {
	const id = '0'.repeat(31) + 'a';
	const w = await start({ settings: { tabLimit: 5000, tabBar: -3, outlineShare: 'x', sections: '["notes","evil",3]', tabs: JSON.stringify([{ id, title: 5 }, { id }, { nope: 1 }, null, 'x']) } });
	const s = await state(w);
	eq([s.tabLimit, s.tabBar, s.outlineShare, s.sections], [100, 0, 0, ['notes']]);
	const w2 = await start({ settings: { tabs: '{not json', sections: '5' } }); eq([(await state(w2)).tabs, (await state(w2)).sections], [[], []]);
});

// ---- Notebooks, notes, tags, trash
test('notebooks: open, nest, Joplin\'s order (to-dos on top, own order per notebook, done to-dos hidden if so set)', async () => {
	const w = await start(); await w.open(w.s.alpha);
	await w.click(w.row('Projects')); await w.click(w.row('Sub'));
	eq(w.rows().slice(7, 14), ['> Archive', 'v Projects', '  v Sub', '    Delta', '  Beta', '  Alpha *', '  Gamma']);
	w.global['notes.perFolderSortOrders'] = { [`${w.s.projects}$field`]: 'title', [`${w.s.projects}$reverse`]: true }; w.global.showCompletedTodos = false;
	await w.open(w.s.delta);
	eq(w.rows().slice(-6, -2), ['  v Sub', '    Delta *', '  Beta', '  Alpha']);
	w.global.uncompletedTodosOnTop = false; w.global.showCompletedTodos = true; await w.open(w.s.alpha);
	eq(noteRows(w), ['Delta', 'Gamma', 'Beta', 'Alpha *']);
	await w.click(w.row('Projects')); eq(w.rows().slice(-4), ['> Archive', '> Projects', '> Trash', '> tags']);
});
test('notebooks: fold or unfold all; a clicked notebook is marked; icons as chosen in Joplin', async () => {
	const w = await start({ seed: x => { seed(x); x.folder('Emoji', '', { icon: JSON.stringify({ type: 1, emoji: '🔥' }) }); x.folder('Fa', '', { icon: JSON.stringify({ type: 3, name: 'fas fa-book' }) }); x.folder('Bad', '', { icon: JSON.stringify({ type: 3, name: 'x" onclick="1' }) }); x.folder('Img', '', { icon: JSON.stringify({ type: 2, dataUrl: 'data:image/png;base64,AAAA' }) }); x.folder('BadImg', '', { icon: JSON.stringify({ type: 2, dataUrl: 'javascript:alert(1)' }) }); } });
	await w.run('jlide.foldNotebooks'); await tick(40);
	eq(noteRows(w), ['Epsilon', 'Zeta', 'Delta', 'Beta', 'Alpha', 'Gamma']);
	await w.run('jlide.foldNotebooks'); await tick(40); eq(noteRows(w), []);
	w.row('Archive').focus(); await tick(10); ok(w.row('Archive').classList.contains('nav-current'));
	eq(w.row('Emoji').querySelector('span.nav-icon').textContent, '🔥'); ok(w.row('Fa').querySelector('i.fas.fa-book'));
	ok(w.row('Bad').querySelector('i.fa-folder') && !w.row('Bad').hasAttribute('onclick'));
	eq(w.row('Img').querySelector('img').getAttribute('src'), 'data:image/png;base64,AAAA'); ok(!w.row('BadImg').querySelector('img'));
});
test('trash: deleted notebooks hold what was deleted with them; the rest is at its top', async () => {
	const w = await start(); await w.click(w.row('Trash')); await w.click(w.row('Dead'));
	eq(w.rows().slice(-5), ['v Trash', '  v Dead', '    Ghost', '  Old', '> tags']);
	ok(w.row('Ghost').classList.contains('nav-trashed'));
});
test('tags: only tags with a note outside the trash; open lists its notes; the tags button reloads after Joplin\'s box', async () => {
	const w = await start(); await w.click(w.row('tags'));
	eq(w.rows().slice(-2), ['v tags', '> work']);
	await w.click(w.row('work')); eq(noteRows(w), ['Alpha', 'Delta']);
	await w.open(w.s.eps);
	await w.click(w.$('.nav-section [data-action=setTags]')); eq(ran(w, 'setTags').length, 1);
	w.db.tagged.push([w.s.work, w.s.eps], [w.s.none, w.s.eps]); // what the user did in Joplin's box
	w.win.dispatchEvent(new w.win.Event('blur')); w.$('#nav-app').dispatchEvent(new w.win.MouseEvent('mouseover', { bubbles: true })); await tick(80);
	eq(w.rows().slice(-6), ['v tags', '> unused', 'v work', '  Alpha', '  Delta', '  Epsilon *']);
});
test('a note edit updates its lines and tab in place, without listing notebooks again', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('tags')); await w.click(w.row('work'));
	const before = { ...w.stats.apiBy };
	await w.edit(w.s.alpha, { title: 'Aaa', body: '# New\n' });
	eq(noteRows(w), ['Beta', 'Aaa *', 'Gamma', 'Aaa *', 'Delta']); eq(w.rows().slice(1, 2), ['New']); eq(w.tabs(), ['Aaa *']);
	eq(w.stats.apiBy.folders, before.folders); eq(w.stats.apiBy.tags, before.tags);
	await w.edit(w.s.alpha, { title: 'Zzz' }); eq(noteRows(w).slice(0, 3), ['Beta', 'Gamma', 'Zzz *'], 'sorted again');
});
test('a note moved or trashed elsewhere leaves and enters open lists when it changes', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Archive')); await w.click(w.row('Trash'));
	await w.edit(w.s.alpha, { parent_id: w.s.archive }); eq(noteRows(w), ['Alpha *', 'Epsilon', 'Zeta', 'Beta', 'Gamma', 'Old']);
	await w.edit(w.s.alpha, { deleted_time: 9e12 }); eq(noteRows(w), ['Epsilon', 'Zeta', 'Beta', 'Gamma', 'Alpha *', 'Old']);
});

// ---- Selecting, keys
test('keys: arrows move and open notes; ←/→ and Ctrl+Shift+/ fold; Enter opens; Home/End', async () => {
	const w = await start(); await w.open(w.s.alpha);
	const projects = w.row('Projects'); projects.focus();
	await w.key(projects, 'ArrowRight'); eq(noteRows(w), ['Beta', 'Alpha *', 'Gamma']);
	await w.key(w.row('Projects'), 'ArrowRight'); eq(noteRows(w).length, 3, '→ on an open notebook keeps it open');
	await w.key(w.row('Projects'), 'ArrowDown'); eq(w.doc.activeElement, w.row('Sub'));
	await w.key(w.row('Sub'), 'ArrowDown'); eq(w.selected, w.s.beta); eq(w.doc.activeElement, w.row('Beta'));
	await w.key(w.row('Beta'), 'Enter'); eq(ran(w, 'focusElementNoteTitle').length, 1);
	await w.key(w.row('Beta'), 'End'); eq(w.doc.activeElement, w.row('tags'));
	await w.key(w.row('tags'), 'Home'); eq(w.doc.activeElement.dataset.id, 'outline');
	await w.key(w.row('Projects'), 'ArrowLeft'); eq(noteRows(w), []);
	await w.key(w.row('Projects'), '/', { code: 'Slash', ctrlKey: true, shiftKey: true }); eq(noteRows(w).length, 3);
	await w.key(w.row('Projects'), 'Enter'); eq(noteRows(w), []);
});
test('select: Ctrl+click adds or removes, Shift+click and Shift+arrows a range, Ctrl+A all, Esc none; a note switch ends it', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Archive'));
	await w.click(w.row('Zeta'), { ctrlKey: true }); eq(noteRows(w), ['Epsilon', 'Zeta *', 'Beta', 'Alpha *', 'Gamma']); eq(w.selected, w.s.alpha, 'Ctrl+click does not open');
	await w.click(w.row('Zeta'), { metaKey: true }); eq(noteRows(w).filter(r => r.endsWith('*')), ['Alpha *']);
	await w.click(w.row('Epsilon'), { shiftKey: true }); eq(noteRows(w).filter(r => r.endsWith('*')), ['Epsilon *', 'Zeta *'], 'from the note last Ctrl+clicked');
	w.row('Gamma').focus(); await w.key(w.row('Gamma'), 'a', { ctrlKey: true }); eq(noteRows(w).filter(r => r.endsWith('*')).length, 5);
	await w.key(w.row('Gamma'), 'Escape'); eq(noteRows(w).filter(r => r.endsWith('*')), ['Alpha *']);
	await w.click(w.row('Beta')); eq(w.selected, w.s.beta);
	await w.key(w.row('Beta'), 'ArrowDown', { shiftKey: true }); eq(noteRows(w).filter(r => r.endsWith('*')), ['Beta *', 'Alpha *']); eq(w.selected, w.s.beta);
	await w.open(w.s.zeta); eq(noteRows(w).filter(r => r.endsWith('*')), ['Zeta *']);
});
test('delete: Delete trashes after asking (Cancel keeps); Shift+Delete and Delete in the trash delete for good via Joplin; several at once', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Trash'));
	await w.key(w.row('Beta'), 'Delete'); ok(w.stats.dialogs.pop()[1].includes('Move &#34;Beta&#34; to the trash?')); eq(ran(w, 'deleteNote'), []);
	w.answer('delete'); await w.key(w.row('Beta'), 'Delete'); eq(ran(w, 'deleteNote'), [[[w.s.beta]]]); eq(noteRows(w), ['Alpha *', 'Gamma', 'Beta', 'Old']);
	await w.key(w.row('Gamma'), 'Delete', { shiftKey: true }); eq(ran(w, 'permanentlyDeleteNote'), [[[w.s.gamma]]]);
	await w.key(w.row('Old'), 'Delete'); eq(ran(w, 'permanentlyDeleteNote')[1], [[w.s.old]]); eq(noteRows(w), ['Alpha *', 'Beta']);
	await w.click(w.row('Archive')); await w.click(w.row('Epsilon')); await w.click(w.row('Zeta'), { shiftKey: true });
	w.answer('delete'); await w.key(w.row('Zeta'), 'Backspace', { metaKey: true });
	ok(w.stats.dialogs.pop()[1].includes('Move 2 notes to the trash?')); eq(ran(w, 'deleteNote')[1], [[w.s.eps, w.s.zeta]]);
});
test('keys: Space ticks a to-do; F2 renames a note in its title, a notebook and a tag in Joplin\'s boxes', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('tags')); await w.click(w.row('work'));
	await w.key(w.row('Beta'), ' '); ok(w.db.notes.get(w.s.beta).todo_completed > 0); ok(w.row('Beta').querySelector('.fa-check-square'));
	await w.key(w.row('Beta'), ' '); eq(w.db.notes.get(w.s.beta).todo_completed, 0);
	await w.key(w.row('Gamma'), 'F2'); eq(w.selected, w.s.gamma); eq(ran(w, 'focusElementNoteTitle').length, 1);
	await w.key(w.row('Projects'), 'F2'); eq(ran(w, 'openFolderDialog'), [[{ folderId: w.s.projects }]]);
	await w.key(w.row('work'), 'F2'); eq(ran(w, 'renameTag'), [[w.s.work]]);
	await w.key(w.row('Trash'), 'F2'); eq(ran(w, 'renameTag').length, 1);
});

// ---- Moving
test('drag: notes onto a notebook move there (the selection together), out of the trash too; onto the Trash asks and trashes', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Trash'));
	await w.click(w.row('Beta'), { ctrlKey: true });
	ok((await drag(w, w.row('Beta'), w.row('Archive'))).includes('nav-drop'));
	eq([w.db.notes.get(w.s.alpha).parent_id, w.db.notes.get(w.s.beta).parent_id], [w.s.archive, w.s.archive]);
	const t = w.db.notes.get(w.s.old).user_updated_time;
	await drag(w, w.row('Old'), w.row('Projects')); eq([w.db.notes.get(w.s.old).deleted_time, w.db.notes.get(w.s.old).user_updated_time], [0, t]);
	eq(noteRows(w), ['Gamma', 'Old']);
	w.answer('delete'); await drag(w, w.row('Gamma'), w.row('Trash')); ok(w.db.notes.get(w.s.gamma).deleted_time > 0);
	eq((await drag(w, w.row('Old'), w.row('notes'))).includes('nav-drop'), false, 'notes cannot go to the top level');
});
test('drag: a notebook nests in another or goes to the top level; never into itself, its own sub-notebooks or the trash', async () => {
	const w = await start(); await w.click(w.row('Projects')); await w.click(w.row('Trash'));
	await drag(w, w.row('Archive'), w.row('Sub')); eq(w.db.folders.get(w.s.archive).parent_id, w.s.sub);
	await drag(w, w.row('Projects'), w.row('Sub')); eq(w.db.folders.get(w.s.projects).parent_id, ''); ok(w.stats.toasts.pop().message.includes('Cannot move notebook'));
	await drag(w, w.row('Sub'), w.row('notes')); eq(w.db.folders.get(w.s.sub).parent_id, '');
	await drag(w, w.row('Dead'), w.row('Projects')); eq([w.db.folders.get(w.s.dead).deleted_time, w.db.folders.get(w.s.dead).parent_id, w.db.notes.get(w.s.ghost).deleted_time], [0, w.s.projects, 0]);
	await w.toPlugin('jlide', 'moveNotes', [w.s.alpha], w.s.dead); eq(w.db.notes.get(w.s.alpha).parent_id, w.s.dead);
	w.db.folders.get(w.s.dead).deleted_time = 5; await w.toPlugin('jlide', 'moveNotes', [w.s.alpha], w.s.dead).catch(() => {}); await w.toPlugin('jlide', 'moveNotes', [w.s.beta], w.s.dead);
	eq(w.db.notes.get(w.s.beta).parent_id, w.s.projects, 'never into a trashed notebook');
	w.answer('delete'); w.db.folders.get(w.s.dead).deleted_time = 0; await drag(w, w.row('Sub'), w.row('Trash')); ok(w.db.folders.get(w.s.sub).deleted_time > 0);
});
test('delete a notebook: to the trash or for good, with all it holds, after asking; a shared top notebook cannot move', async () => {
	const w = await start({ seed: x => { seed(x); x.s.shared = x.folder('Shared', '', { share_id: 'S' }); } }); await w.click(w.row('Projects'));
	await w.key(w.row('Sub'), 'Delete'); ok(w.stats.dialogs.pop()[1].includes('and everything in it')); eq(w.db.folders.get(w.s.sub).deleted_time, 0);
	w.answer('delete'); await w.key(w.row('Sub'), 'Delete'); ok(w.db.folders.get(w.s.sub).deleted_time > 0); ok(!w.row('Sub') || w.row('Sub').dataset.id.startsWith('trash'));
	w.answer('delete'); await w.key(w.row('Projects'), 'Delete', { shiftKey: true });
	ok(w.stats.dialogs.pop()[1].includes('Permanently delete')); eq([w.db.folders.has(w.s.projects), w.db.notes.has(w.s.alpha), w.db.notes.has(w.s.old), w.db.notes.has(w.s.delta)], [false, false, false, false]);
	ok(w.db.notes.has(w.s.eps));
	await drag(w, w.row('Shared'), w.row('Archive')); eq(w.db.folders.get(w.s.shared).parent_id, ''); ok(w.stats.toasts.pop().message.includes('shared'));
});

// ---- Search, pickers, stepping
test('search: as you type; results name their notebook; Enter opens the first; ↓ enters them; Esc and × clear; errors show', async () => {
	const w = await start(); const input = w.$('.nav-search');
	await w.type(input, 'ta'); eq(w.rows(), ['Beta', 'Delta', 'Zeta']); eq(w.row('Delta').querySelector('small').textContent, 'Sub');
	await w.key(input, 'ArrowDown'); eq(w.doc.activeElement, w.row('Beta'));
	await w.key(input, 'Enter'); eq(w.selected, w.s.beta);
	await w.type(input, 'qqq'); eq(w.rows(), ['No notes found']);
	await w.type(input, '!!'); eq(w.rows(), ['Invalid search']);
	await w.key(input, 'Escape'); eq(input.value, ''); eq(w.rows()[0], 'v outline');
	await w.type(input, 'ta'); await w.click(w.$('[data-action=clearSearch]')); eq(w.rows()[0], 'v outline'); eq(w.doc.activeElement, input);
	await w.run('jlide.search'); eq(w.doc.activeElement, input);
});
test('pickers: headings (filter, Enter), then notes by notebook path (a leading @ is skipped); cancel does nothing', async () => {
	const w = await start(); await w.open(w.s.alpha);
	const lines = []; w.editor = c => lines.push(c.args[0]);
	w.pickWith('one b'); await w.run('jlide.gotoHeading'); await tick(60);
	eq(lines, [6]); eq(ran(w, 'focusElementNoteBody').length, 1);
	eq([...w.lastPicker.document.querySelectorAll('#nav-pick .nav-row')].slice(0, 3).map(r => r.textContent), ['1One', '1.1One A', '1.1.1Deep']);
	w.pickWith('@sub'); w.pickWith(null, 'Delta'); await w.run('jlide.gotoNote'); await tick(120);
	eq(w.selected, w.s.delta); ok(w.stats.dialogs.some(d => d[1].includes('Go to a note in Projects / Sub')));
	await w.run('jlide.gotoHeading'); await tick(40); eq(lines, [6]);
	w.pickWith('zzzz'); await w.run('jlide.gotoHeading'); await tick(40); eq(w.selected, w.s.delta, 'nothing matches: nothing happens');
	ok(w.stats.dialogs.every(d => !/<script/i.test(d[1])));
});
test('step notes: previous / next among open notebooks, in the panel\'s order, wrapping; Ctrl+Alt+Shift+scroll too', async () => {
	const w = await start(); await w.run('jlide.foldNotebooks'); await tick(40); await w.open(w.s.eps);
	await w.run('jlide.nextNote'); await tick(40); eq(w.selected, w.s.zeta);
	await w.run('jlide.nextNote'); await tick(40); eq(w.selected, w.s.delta);
	await w.run('jlide.previousNote'); await w.run('jlide.previousNote'); await w.run('jlide.previousNote'); await tick(60); eq(w.selected, w.s.gamma, 'wraps');
	await wheel(w, w.$('#nav-app'), { ctrlKey: true, altKey: true, shiftKey: true }); eq(w.selected, w.s.eps);
	await w.open(w.s.alpha); await wheel(w, w.$('#nav-app'), { ctrlKey: true, altKey: true }); eq((await state(w)).current, 0);
	const e = new w.win.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 }); w.$('#nav-app').dispatchEvent(e); eq(e.defaultPrevented, false, 'plain scrolling scrolls');
});
test('quick steps: each starts from where the last was headed, and only the note they end on opens', async () => {
	const w = await start(); await w.run('jlide.foldNotebooks'); await tick(40); await w.open(w.s.eps); w.openDelay = 20;
	const n = ran(w, 'openNote').length;
	w.run('jlide.nextNote'); w.run('jlide.nextNote'); w.run('jlide.nextNote'); await tick(200);
	eq(w.selected, w.s.beta); ok(ran(w, 'openNote').length - n <= 2);
});

// ---- Sync, menu, window
test('sync: the button spins, turns green or red; error details open from the log and close', async () => {
	const w = await start(); const b = w.$('[data-action=synchronize]');
	fs.writeFileSync(`${w.profile}/log.txt`, 'x\nThere was some errors:\n2026 Synchronizer: [warn] first bad thing\n2026 Synchronizer: [warn] second\nother line\n');
	await w.click(b); eq(ran(w, 'synchronize').length, 1);
	await w.handlers.syncStart[0](); await tick(10); ok(b.querySelector('i').classList.contains('fa-spin'));
	await w.sync(false); eq(b.className, 'nav-ok'); ok(w.$('.nav-log').hidden);
	await w.sync(true); await tick(80); eq(b.className, 'nav-bad'); eq(w.$('.nav-log pre').textContent, 'first bad thing\nsecond'); ok(!w.$('.nav-log').hidden);
	await w.click(w.$('[data-action=closeLog]')); ok(w.$('.nav-log').hidden);
});
test('after a sync, notebooks, open lists and tags are read again', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('tags'));
	const n = w.folder('Synced'); w.note('FromSync', w.s.projects); w.tag('newtag', [w.s.beta]); void n;
	await w.sync(); await tick(120);
	ok(w.row('Synced')); ok(w.row('FromSync')); ok(w.row('newtag'));
});
test('menu: opens from the button and the command; arrows wrap, Esc closes; items run commands and show their state', async () => {
	const w = await start(); const m = w.$('.nav-menu');
	await w.click(w.$('[data-action=menu]')); ok(!m.hidden);
	eq(w.$$('.nav-menu button').map(b => b.textContent), ['Menu bar', 'Hide panel', 'Note bars', 'Line numbers', 'Reopen closed tab', 'Tabs: 2+', 'Max tabs: 10']);
	eq(w.$$('.nav-menu .nav-on').length, 1, 'note bars are shown');
	const cmds = []; w.editor = c => cmds.push(c);
	await w.click(w.$('.nav-menu [data-action="jlide.lineNumbers"]')); ok(m.hidden); eq(w.stored.lineNumbers, true); eq(cmds, [{ name: 'jlideLineNumbers', args: [true] }]);
	await w.run('jlide.menu'); await tick(20); ok(!m.hidden); eq(w.doc.activeElement, w.$('.nav-menu button')); eq(w.$$('.nav-menu .nav-on').length, 2);
	await w.key(w.doc.activeElement, 'ArrowUp'); eq(w.doc.activeElement.textContent, 'Max tabs: 10');
	await w.key(w.doc.activeElement, 'Escape'); ok(m.hidden);
	await w.run('jlide.bars'); ok(w.chromeCss.includes('.editor-toolbar')); eq(w.stored.hideBars, true);
	await w.run('jlide.bars'); ok(!w.chromeCss.includes('.editor-toolbar'));
	await w.run('jlide.toggle'); eq(w.shown.jlide, false); await w.run('jlide.toggle'); eq(w.shown.jlide, true);
});
test('sections: fold from their heading and commands, kept across restarts; the panel shows first', async () => {
	const w = await start(); w.shown.jlide = false;
	await w.click(w.row('outline')); eq(w.rows()[0], '> outline'); eq(JSON.parse(w.stored.sections).sort(), ['outline', 'tags']);
	await w.run('jlide.toggleNotes'); await tick(20); eq(w.rows(), ['> outline', '> notes', '> tags']); eq(w.shown.jlide, true);
	await w.run('jlide.toggleOutline'); await tick(20); ok(w.$('#nav-app').classList.contains('nav-wide-outline'));
	await w.run('jlide.toggleOutline'); await w.run('jlide.foldHeadings'); await tick(20); eq(w.rows()[0], 'v outline', 'folding headings unfolds their section');
});
test('tooltips show shortcuts as set in Keyboard Shortcuts; section headings list theirs', async () => {
	const w = await start({ keymap: [{ command: 'jlide.gotoHeading', accelerator: 'Ctrl+G' }, { command: 'synchronize', accelerator: null }, { command: 5, accelerator: {} }, null] });
	eq(w.$('[data-action="jlide.gotoHeading"]').title, 'Go to heading (Ctrl+G)');
	eq(w.$('[data-action=newNote]').title, 'New note, in the open note\'s notebook (Ctrl+N)');
	ok(w.$('[data-action=synchronize]').title.startsWith('Synchronize: '));
	ok(w.row('outline').title.includes('Ctrl+G: go to heading') && w.row('outline').title.includes('Ctrl+Alt+←: previous heading') && w.row('notes').title.includes('Ctrl+Shift+X: fold or unfold the notes'));
});
test('the outline keeps the share of the panel it was dragged to', async () => {
	const w = await start(); const o = w.$('.nav-outline');
	o.style.height = '200px'; Object.defineProperty(o, 'offsetHeight', { value: 200 }); w.win.innerHeight = 800;
	o.dispatchEvent(new w.win.MouseEvent('mouseup', { bubbles: true })); await tick(30);
	eq(w.stored.outlineShare, 250); eq(o.style.height, '25vh');
});

// ---- Unused attachments
const cleanWorld = async (more = {}) => {
	const w = await start(more);
	const r = w.r = { linked: w.resource(), inTrash: w.resource(), inConflict: w.resource(), young: w.resource({ created_time: Date.now() - 86400000 }), indexed: w.resource(), free1: w.resource(), free2: w.resource() };
	w.db.notes.get(w.s.alpha).body += `![](:/${r.linked})`; w.db.notes.get(w.s.old).body = `[x](:/${r.inTrash})`;
	w.note('Conflict', w.s.projects, { is_conflict: 1, body: r.inConflict }); w.db.notes.get(w.s.beta).indexed = [r.indexed];
	return w;
};
test('clean: deletes only attachments no note links to (trash, conflicts, Joplin\'s index and the last week are kept), after asking', async () => {
	const w = await cleanWorld();
	await w.run('jlide.clean'); ok(w.stats.dialogs.pop()[1].includes('Delete 2 unused attachment(s)?')); eq(w.db.resources.size, 7, 'Cancel keeps all');
	w.answer('delete'); await w.run('jlide.clean');
	eq([...w.db.resources.keys()].sort(), [w.r.linked, w.r.inTrash, w.r.inConflict, w.r.young, w.r.indexed].sort());
	ok(w.stats.toasts.pop().message.includes('Deleted 2 unused attachment(s)'));
	await w.run('jlide.clean'); ok(w.stats.toasts.pop().message.includes('No unused attachments'));
});
test('clean: waits for a good sync, refuses while notes are encrypted or locked, keeps what was linked while it asked, stops if a sync starts', async () => {
	let w = await cleanWorld({ globals: { 'sync.target': 8 } });
	w.answer('delete'); await w.run('jlide.clean'); eq(w.db.resources.size, 7); ok(w.stats.toasts.pop().message.includes('Sync without errors first'));
	await w.sync(true); w.answer('delete'); await w.run('jlide.clean'); eq(w.db.resources.size, 7);
	await w.sync(false); w.db.notes.get(w.s.zeta).encryption_applied = 1; w.answer('delete'); await w.run('jlide.clean'); eq(w.db.resources.size, 7); ok(w.stats.toasts.pop().message.includes('Unlock'));
	w.db.notes.get(w.s.zeta).encryption_applied = 0; w.db.notes.get(w.s.zeta).body = 'The content of this note is locked'; w.answer('delete'); await w.run('jlide.clean'); eq(w.db.resources.size, 7);
	w = await cleanWorld();
	w.answers.push(async () => { await w.edit(w.s.zeta, { body: `late link ${w.r.free1}` }); return { id: 'delete' }; });
	await w.run('jlide.clean'); eq([w.db.resources.has(w.r.free1), w.db.resources.has(w.r.free2)], [true, false]);
	w = await cleanWorld();
	w.answers.push(async () => { await w.handlers.syncStart[0](); return { id: 'delete' }; });
	await w.run('jlide.clean'); eq(w.db.resources.size, 7); ok(w.stats.toasts.pop().message.includes('a sync ran meanwhile'));
	w = await cleanWorld(); w.failDelete = (t, id) => t === 'resources' && id === w.r.free1;
	w.answer('delete'); await w.run('jlide.clean'); ok(w.stats.toasts.pop().message.includes('1 could not be deleted'));
});
test('clean: scans every note, across pages', async () => {
	const w = await start({ seed: x => { seed(x); x.big = []; for (let i = 0; i < 250; i++) { const r = x.resource(); x.big.push(r); x.note(`n${i}`, x.s.archive, { body: i % 2 ? r : '' }); } } });
	w.answer('delete'); await w.run('jlide.clean'); eq(w.db.resources.size, 125);
});

// ---- Android
test('Android: no tab bar, menu or window CSS; messages in a box; the panel closes on opening a note or heading', async () => {
	const w = await start({ mobile: true }); eq(w.pages.tabs, undefined); eq(w.menus, []); eq(w.chromeCss, undefined);
	ok(w.$('#nav-app').classList.contains('nav-mobile'));
	await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Beta')); eq(ran(w, 'dismissPluginPanels').length, 1);
	await w.open(w.s.alpha); await w.click(w.row('Two')); eq(ran(w, 'dismissPluginPanels').length, 2);
	w.global['sync.target'] = 8; await w.run('jlide.clean'); eq(w.stats.boxes.length, 1); eq(w.stats.toasts, []);
	await w.sync(true); await tick(60); ok(w.$('.nav-log pre').textContent.includes('On Android'));
	w.lastPicker = null; w.pickWith('two'); await w.run('jlide.gotoHeading'); await tick(40); eq(w.lastPicker.document.querySelectorAll('button').length, 0, 'the picker has no ✓ ✕ there');
});

// ---- Hardening: what a faulty or hostile view, setting or timing must not do
test('odd messages from a view are ignored: no errors, nothing runs', async () => {
	const w = await start(); await w.open(w.s.alpha);
	for (const m of [null, 5, {}, { type: 'constructor', args: ['x'] }, { type: '__proto__', args: [] }, { type: 'toString' }, { type: 'jump', args: 'nope' }, { type: 'hasOwnProperty', args: ['a'] }, { type: 'command', args: ['restoreFolder', ['x']] }, { type: 'command', args: ['jlide.nope'] }]) await w.raw('jlide', m);
	eq(w.stats.toasts, []); eq(ran(w, 'restoreFolder'), []);
}, 'hardening');
test('odd arguments are refused: sections, folds, lists, paths', async () => {
	const w = await start(); await w.open(w.s.alpha);
	await w.toPlugin('jlide', 'section', '<img src=x>'); await w.toPlugin('jlide', 'section', 'nope'); eq((await state(w)).sections, ['tags']); eq(w.stored.sections, undefined);
	await w.toPlugin('jlide', 'fold', 'x'); await w.toPlugin('jlide', 'fold', 99); await w.toPlugin('jlide', 'fold', -1); eq((await state(w)).unfolded, []);
	await w.toPlugin('jlide', 'toggle', 'folders/../notes'); await w.toPlugin('jlide', 'toggle', 'notes'); eq((await state(w)).open, []);
	await w.toPlugin('jlide', 'command', 'deleteNote', []); await w.toPlugin('jlide', 'command', 'deleteNote', ['../x']); await w.toPlugin('jlide', 'command', 'deleteNote', 'abc');
	eq(w.stats.dialogs, []); eq(ran(w, 'deleteNote'), []);
	await w.toPlugin('jlide', 'moveNotes', 'abc', w.s.archive); await w.toPlugin('jlide', 'moveNotes', [w.s.beta], 'a/../b').catch(() => {});
	eq(w.db.notes.get(w.s.beta).parent_id, w.s.projects);
}, 'hardening');
test('a stored tab with an odd ID is dropped', async () => {
	const w = await start({ settings: { tabs: JSON.stringify([{ id: '../../x', title: 'bad' }, { id: 'a b', title: 'bad' }]) } });
	eq((await state(w)).tabs, []);
}, 'hardening');
test('a deleted notebook in the trash still shows its notes after it is closed and opened again', async () => {
	const w = await start(); await w.click(w.row('Trash')); await w.click(w.row('Dead')); await w.click(w.row('Dead')); await w.click(w.row('Dead'));
	eq(w.rows().slice(-4), ['  v Dead', '    Ghost', '  Old', '> tags']);
}, 'hardening');
test('a to-do ticked in search results shows as ticked, and can be unticked', async () => {
	const w = await start(); await w.type(w.$('.nav-search'), 'Beta');
	await w.key(w.row('Beta'), ' '); await tick(60); ok(w.row('Beta').querySelector('.fa-check-square')); ok(w.db.notes.get(w.s.beta).todo_completed > 0);
	await w.key(w.row('Beta'), ' '); await tick(60); ok(!w.row('Beta').querySelector('.fa-check-square')); eq(w.db.notes.get(w.s.beta).todo_completed, 0);
}, 'hardening');
test('Esc in the menu gives the focus back to its button; reopening skips tabs that are open again', async () => {
	const w = await start(); await w.run('jlide.menu'); await tick(20); await w.key(w.doc.activeElement, 'Escape'); eq(w.doc.activeElement, w.$('[data-action=menu]'));
	for (const n of ['alpha', 'eps', 'delta']) await w.open(w.s[n]);
	await w.run('jlide.closeTab'); await tick(40); await w.open(w.s.delta); await w.click(w.$$('.nav-tab i', 'tabs')[0]); eq(w.tabs(), ['Epsilon', 'Delta *']);
	await w.run('jlide.reopenTab'); await tick(40); eq(w.tabs(), ['Epsilon', 'Delta', 'Alpha *']);
	const n = w.stats.ran.filter(r => r[0] === 'openNote').length; await w.run('jlide.reopenTab'); await tick(40); eq(w.stats.ran.filter(r => r[0] === 'openNote').length, n, 'nothing left to reopen');
}, 'hardening');
test('every message is under JLIDE\'s name; what cannot be done is an error', async () => {
	const w = await start({ globals: { 'sync.target': 8 } }); await w.run('jlide.clean'); await w.click(w.row('Projects')); await drag(w, w.row('Projects'), w.row('Sub'));
	eq(w.stats.toasts.map(t => [t.message.startsWith('JLIDE: '), t.type]), [[true, 'info'], [true, 'error']]);
}, 'hardening');
test('a list closed while it loads leaves nothing behind', async () => {
	const w = await start();
	const opening = w.toPlugin('jlide', 'toggle', `folders/${w.s.projects}`); await w.toPlugin('jlide', 'toggle', `folders/${w.s.projects}`); await opening; await tick(30);
	eq(Object.keys((await state(w)).notes), []);
}, 'hardening');
test('unchanged settings are not written again; a note edit sends the views only what changed', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects'));
	const writes = w.stats.setValue; w.sent.length = 0;
	await w.edit(w.s.alpha, { body: '# One\nmore text' }); await w.edit(w.s.alpha, { body: '# One\nmore text!' });
	eq(w.stats.setValue, writes);
	eq(w.sent.filter(([v]) => v === 'tabs'), [], 'the tab bar hears nothing');
}, 'hardening');
test('a note that Joplin never opens does not block the next ones for long', async () => {
	const w = await start(); w.stuck = id => id === w.s.alpha;
	w.toPlugin('jlide', ...(await opener(w)), w.s.alpha); await tick(20);
	w.stuck = null; w.toPlugin('jlide', ...(await opener(w)), w.s.eps); await tick(3000 / w.SPEED + 80); eq(w.selected, w.s.eps);
});
test('Android keys are those of the commands (one table)', async () => {
	const w = await start({ mobile: true });
	const keys = (await w.editorSays({ start: true }))?.keys;
	eq(keys && Object.fromEntries(Object.entries(keys).map(([k, c]) => [k.replace(/^Ctrl-Shift-(.)$/, 'Mod-Shift-$1'), c])), { // (off macOS, Mod is Ctrl)
		'Mod-Shift-e': 'gotoHeading', 'Mod-Shift-r': 'gotoNote', 'Mod-Shift-h': 'toggleOutline', 'Mod-Shift-x': 'toggleNotes',
		'Mod-Shift-j': 'foldHeadings', 'Mod-Shift-c': 'foldNotebooks', 'Mod-Shift-y': 'lineNumbers',
		'Ctrl-Alt-ArrowLeft': 'previousHeading', 'Ctrl-Alt-ArrowRight': 'nextHeading',
		'Ctrl-Alt-Shift-ArrowLeft': 'previousNote', 'Ctrl-Alt-Shift-ArrowRight': 'nextNote',
	});
}, 'hardening');
// ---- New in 1.0.2
test('clean: a note deleted for good while the notes are read does not make another one be skipped', async () => {
	const w = await start({ seed: x => { seed(x); x.pairs = []; for (let i = 0; i < 250; i++) { const r = x.resource(); x.pairs.push([x.note(`n${i}`, x.s.archive, { body: `![](:/${r})` }), r]); } } });
	let done = false; w.beforeGet = (p, q) => { if (p[0] === 'notes' && !p[1] && q.page === 2 && q.fields.includes('body') && !done) { done = true; w.db.notes.delete(w.pairs[0][0]); } };
	w.answer('delete'); await w.run('jlide.clean'); ok(done);
	eq(w.pairs.filter(([n, r]) => w.db.notes.has(n) && !w.db.resources.has(r)).length, 0, 'no attachment of a note that is still there was deleted');
}, 'new');
test('a change in one list of notes sends that list alone; a closed list is dropped', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Archive')); w.sent.length = 0;
	await w.edit(w.s.alpha, { title: 'Renamed' });
	eq(w.sent.filter(([v, m]) => v === 'jlide' && m.state.notes).map(([, m]) => Object.keys(m.state.notes)), [[`folders/${w.s.projects}`]]);
	eq(noteRows(w), ['Epsilon', 'Zeta', 'Beta', 'Gamma', 'Renamed *']);
	w.sent.length = 0; await w.click(w.row('Archive'));
	eq(w.sent.find(([v, m]) => v === 'jlide' && m.state.notes)[1].state.notes, { [`folders/${w.s.archive}`]: null }); eq(noteRows(w), ['Beta', 'Gamma', 'Renamed *']);
	const late = w.openPage('jlide'); await tick(40); eq([...late.document.querySelectorAll('[data-action=open] .nav-label')].map(l => l.textContent), ['Beta', 'Gamma', 'Renamed'], 'a panel opened later shows the same');
}, 'new');
test('what the notes and tags do not show (sync state, the cursor) does not list them again', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects'));
	const drawn = w.$('.nav-lower').rows; await w.handlers.syncStart[0](); w.editorSays({ line: 3 }); await tick(20);
	ok(w.$('.nav-lower').rows === drawn); ok(w.$('[data-action=synchronize] i').classList.contains('fa-spin'));
	await w.click(w.row('Sub')); ok(w.$('.nav-lower').rows !== drawn);
}, 'new');
test('screen readers: a tree with levels, open and selected states; a menu with ticks; tabs; a listbox in the pickers', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.open(w.s.eps); await w.open(w.s.alpha); await w.click(w.row('Projects'));
	eq(w.$('.nav-body').getAttribute('role'), 'tree'); ok(w.$$('.nav-body .nav-row').every(r => r.getAttribute('role') === 'treeitem' && +r.getAttribute('aria-level') >= 1));
	eq(['aria-level', 'aria-expanded', 'aria-selected'].map(a => w.row('Projects').getAttribute(a)), ['1', 'true', 'false']); eq(w.row('Archive').getAttribute('aria-expanded'), 'false');
	eq(['aria-level', 'aria-expanded', 'aria-selected'].map(a => w.row('Alpha').getAttribute(a)), ['2', null, 'true']);
	const beta = w.row('Beta'); await w.click(beta); ok(w.row('Beta') === beta, 'the row stays in place'); eq([beta.getAttribute('aria-selected'), w.row('Alpha').getAttribute('aria-selected')], ['true', 'false']);
	ok(w.$$('.nav-body i, button i').every(i => i.getAttribute('aria-hidden') === 'true')); ok(w.$('.nav-search').getAttribute('aria-label'));
	const b = w.$('[data-action=menu]'); eq(b.getAttribute('aria-expanded'), 'false'); await w.click(b); eq(b.getAttribute('aria-expanded'), 'true');
	eq(w.$$('.nav-menu button').map(x => [x.getAttribute('role'), x.getAttribute('aria-checked')]).slice(1, 4), [['menuitem', null], ['menuitemcheckbox', 'true'], ['menuitemcheckbox', 'false']]);
	await w.key(w.$('.nav-menu button'), 'Escape'); eq(b.getAttribute('aria-expanded'), 'false');
	eq(w.$('#nav-tabs', 'tabs').getAttribute('role'), 'tablist'); eq(w.$$('.nav-tab', 'tabs').map(x => [x.getAttribute('role'), x.getAttribute('aria-selected')]), [['tab', 'false'], ['tab', 'false'], ['tab', 'true']].slice(0, w.tabs().length).map((x, i) => [x[0], String(w.tabs()[i].endsWith('*'))]));
	await w.open(w.s.alpha); w.pickWith('two'); await w.run('jlide.gotoHeading'); await tick(40); const d = w.lastPicker.document;
	eq(d.querySelector('#nav-pick').getAttribute('role'), 'listbox'); eq([...d.querySelectorAll('[role=option]')].filter(o => o.getAttribute('aria-selected') === 'true').map(o => o.textContent), ['2Two']);
}, 'new');
test('the tags fold from a command too; with a key set for it, their heading lists it', async () => {
	const w = await start({ keymap: [{ command: 'jlide.toggleTags', accelerator: 'Ctrl+Shift+U' }] }); w.shown.jlide = false;
	await w.run('jlide.toggleTags'); await tick(20); ok(w.rows().includes('v tags')); eq(w.shown.jlide, true); eq(w.stored.sections, '[]');
	ok(w.row('tags').title.includes('Ctrl+Shift+U: fold or unfold the tags'));
	await w.run('jlide.toggleTags'); await tick(20); eq(w.rows().slice(-1), ['> tags']);
}, 'new');
test('on an iPad or iPhone the editor gets the macOS keys, as CodeMirror names them; on desktop none', async () => {
	const keys = (await (await start({ mobile: true, platform: 'MacIntel' })).editorSays({ start: true })).keys;
	eq([keys['Mod-Shift-e'], keys['Ctrl-Alt-ArrowLeft'], keys['Ctrl-Alt-Shift-ArrowRight'], keys['Cmd-Alt-y'], Object.keys(keys).length], ['gotoHeading', 'previousHeading', 'nextNote', 'lineNumbers', 11]);
	eq((await (await start()).editorSays({ start: true })).keys, {});
}, 'new');
// ---- New in 1.0.3
test('notes changed elsewhere show at the next note switch, each read alone; once switching stops all is read again, which also shows what the log missed', async () => {
	const w = await start(); for (const n of ['zeta', 'eps', 'alpha']) await w.open(w.s[n]);
	await w.click(w.row('Projects')); await w.click(w.row('Archive')); await w.click(w.row('Trash')); await tick(200);
	await w.edit(w.s.zeta, { title: 'Zed' }); w.db.notes.delete(w.s.eps); w.db.events.push(w.s.eps); w.note('Made', w.s.archive); await w.edit(w.s.gamma, { deleted_time: 9e12 });
	w.db.notes.get(w.s.beta).title = 'Unlogged';
	const lists = () => w.stats.ran.length * 0 + (w.listed ||= 0), before = w.stats.api; w.beforeGet = p => { if (p[2] === 'notes') w.listed = (w.listed || 0) + 1; };
	await w.open(w.s.delta);
	eq(noteRows(w), ['Made', 'Zed', 'Beta', 'Alpha', 'Gamma', 'Old']); eq(w.tabs(), ['Zed', 'Alpha', 'Delta *']);
	eq(lists(), 1, 'only the notebook that got a new note was listed'); ok(w.stats.api - before < 16);
	await tick(2000 / w.SPEED + 150); eq(noteRows(w), ['Made', 'Zed', 'Unlogged', 'Alpha', 'Gamma', 'Old']); ok(lists() >= 3);
}, 'new3');
test('quick switches after a change read everything once, after the last; switches with no change read nothing more', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('Projects')); await w.click(w.row('Archive')); await tick(200);
	let listed = 0; w.beforeGet = p => { if (p[2] === 'notes') listed++; };
	for (const n of ['delta', 'eps', 'zeta', 'alpha']) { await w.edit(w.s.beta, { title: `B${n}` }); await w.open(w.s[n]); }
	eq(listed, 0); eq(noteRows(w)[2], 'Balpha'); await tick(2000 / w.SPEED + 150); eq(listed, 2);
	for (const n of ['delta', 'eps']) await w.open(w.s[n]);
	await tick(2000 / w.SPEED + 150); eq(listed, 2);
}, 'new3');
test('a note in the trash gets no tab when opened; a renamed note shows in an open tag at the next switch', async () => {
	const w = await start(); await w.open(w.s.alpha); await w.click(w.row('tags')); await w.click(w.row('work')); await tick(200);
	await w.open(w.s.old); eq(w.tabs(), ['Alpha']);
	await w.edit(w.s.delta, { title: 'Dee' }); await w.open(w.s.eps); eq(noteRows(w), ['Alpha', 'Dee']);
}, 'new3');
/** How this build's panel asks to open a note */
async function opener(w) { return fs.readFileSync(`${dist}/panel.js`, 'utf8').includes('"openNote"') ? ['command', 'openNote'] : ['open']; }

const editorTests = android => JSON.parse(require('child_process').execFileSync('node', [`${__dirname}/cursorTest.js`, dist, ...(android ? ['android'] : [])], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n').pop());
for (const android of [false, true]) for (const r of editorTests(android)) if (!android || r.name.includes('Android')) test(r.name, () => { if (!r.pass) throw new Error(r.error); });

(async () => {
	const rejections = []; process.on('unhandledRejection', e => rejections.push(e));
	const out = [], only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
	for (const t of tests) {
		if (only && !t.name.includes(only)) continue;
		const before = rejections.length;
		try { await t.fn(); await tick(20); if (rejections.length > before) throw new Error(`unhandled rejection: ${rejections[rejections.length - 1]?.message}`); out.push({ ...t, pass: true }); } catch (e) { out.push({ ...t, pass: false, error: String(e.message).split('\n').slice(0, 30).join('\n') }); }
	}
	if (process.argv.includes('--json')) console.log(JSON.stringify(out.map(({ name, group, pass }) => ({ name, group, pass }))));
	else { for (const t of out) console.log(`${t.pass ? 'ok  ' : 'FAIL'} [${t.group}] ${t.name}${t.pass ? '' : `\n     ${t.error.replace(/\n/g, '\n     ')}`}`); for (const [g, label] of [['feature', 'features'], ['hardening', 'fixed in 1.0.1'], ['new', 'new in 1.0.2'], ['new3', 'new in 1.0.3']]) console.log(`${label}: ${out.filter(t => t.group === g && t.pass).length}/${out.filter(t => t.group === g).length}`); process.exitCode = out.some(t => !t.pass) ? 1 : 0; }
	process.exit();
})();
