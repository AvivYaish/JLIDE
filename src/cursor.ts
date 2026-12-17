// Runs inside the Markdown editor. Tells the plugin which line the cursor is on (for the current heading and previous/next heading);
// jumps to a line (Joplin's own jump-to-anchor ignores the -2, -3 of repeated headings); shows fold arrows (Joplin's Markdown
// support already knows where each heading's section ends); and adds cursors on the lines above or below. On Android, where
// plugins have no shortcuts of their own, it also handles the heading keys.
import { EditorView, ViewPlugin, keymap, scrollPastEnd, lineNumbers } from '@codemirror/view';
import { Compartment } from '@codemirror/state';
import { foldGutter, foldKeymap, toggleFold } from '@codemirror/language';
import { addCursorAbove, addCursorBelow } from '@codemirror/commands';

export default (context: { postMessage: (message: any)=> Promise<any> }) => ({
	plugin: (editor: any) => {
		let timer: any = null, sum = 0, seen = 0, stepped = 0; const post = (m: any) => context.postMessage(m).catch((): any => null); const numbers = new Compartment(), number = (on: boolean) => editor.editor.dispatch({ effects: numbers.reconfigure(on ? lineNumbers() : []) });
		editor.addExtension([
			EditorView.updateListener.of(update => { // after the cursor moves (and settles), tell the plugin its line: as it is then (another note may be open)
				if (update.selectionSet) { const { view } = update; clearTimeout(timer); timer = setTimeout(() => post({ line: view.state.doc.lineAt(view.state.selection.main.head).number - 1 }), 150); }
			}),
			// Ctrl+Alt+scroll (Ctrl+Option on macOS; right Alt too, as AltGr): the previous or next heading, with Shift note. As in the panel: one step a mouse notch, or each
			// 50 px of a touchpad's scroll (a new scroll steps at once); at most one each 60 ms. Caught on the whole editor before anything inside it,
			// as over a table that Joplin draws in the note (CodeMirror's own handlers skip what happens inside such drawings)
			ViewPlugin.define(view => { const wheel = (e: WheelEvent) => { const d = (e.deltaY || e.deltaX) * (e.deltaMode ? 40 : 1), now = Date.now(); if (!e.ctrlKey || !(e.altKey || e.getModifierState('AltGraph')) || !d) return; e.preventDefault(); e.stopPropagation();
				sum = now - seen > 200 || Math.sign(d) !== Math.sign(sum) ? Math.sign(d) * 50 : Math.max(-100, Math.min(100, sum + d)); seen = now;
				if (Math.abs(sum) >= 50 && now - stepped >= 60) { stepped = now; sum -= Math.sign(sum) * 50; post({ command: `${d < 0 ? 'previous' : 'next'}${e.shiftKey ? 'Note' : 'Heading'}` }); } }; view.dom.addEventListener('wheel', wheel, { capture: true, passive: false }); return { destroy: () => view.dom.removeEventListener('wheel', wheel, { capture: true }) }; }),
			// scrolling past the end, so that even the last headings reach the top; fold arrows, with Ctrl+Shift+[ and ] to fold and unfold, Ctrl+Shift+/ for either
			// and Ctrl+Alt+[ / ] for all (Cmd+Option on macOS)
			numbers.of([]), scrollPastEnd(), foldGutter({ openText: '▼', closedText: '▶' }),
			keymap.of([...foldKeymap, { key: 'Mod-Shift-/', mac: 'Cmd-Alt-/', run: toggleFold }, { key: 'Mod-Alt-ArrowUp', run: addCursorAbove }, { key: 'Mod-Alt-ArrowDown', run: addCursorBelow }]),
			EditorView.theme({ // plain, narrow arrows: no gutter bar
				'& .cm-gutters, & .cm-activeLineGutter': { background: 'transparent', border: 'none' }, '& .cm-line': { paddingLeft: '2px' }, // about Joplin's indent without a gutter
				'& .cm-foldGutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'center', width: '8px', padding: '0' }, // centred on tall lines
				'& .cm-foldGutter span': { opacity: '.5', fontSize: '10px', cursor: 'pointer' },
				'& .cm-foldPlaceholder': { background: 'transparent', border: 'none', color: 'inherit', opacity: '.5', padding: '0 .2em' }, // the … of a folded section
			}),
		]);
		editor.registerCommand('jlideLineNumbers', number); post({ lineNumbers: true }).then(on => on && number(true)).catch((): any => null); // line numbers: shown if set (JLIDE's menu)
		editor.registerCommand('jlideGoToLine', (line: number) => {
			const view: EditorView = editor.editor, at = view.state.doc.line(Math.max(1, Math.min(Math.floor(line) + 1 || 1, view.state.doc.lines))).from; // a line of the note as last saved: kept in range
			view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start' }) });
		});
		if (!/Android/.test(navigator.userAgent)) return; // on desktop, Joplin's menus handle these keys (the wheel above posts them anywhere)
		const run = (command: string) => () => { post({ command }); return true; };
		editor.addExtension(keymap.of(Object.entries({ e: 'gotoHeading', r: 'gotoNote', h: 'toggleOutline', x: 'toggleNotes', j: 'foldHeadings', c: 'foldNotebooks', y: 'lineNumbers', 'Alt-Shift-ArrowLeft': 'previousNote', 'Alt-Shift-ArrowRight': 'nextNote', 'Alt-ArrowLeft': 'previousHeading', 'Alt-ArrowRight': 'nextHeading' })
			.map(([key, command]) => ({ key: key.length > 1 ? `Ctrl-${key}` : `Mod-Shift-${key}`, run: run(command) }))));
	}, });
