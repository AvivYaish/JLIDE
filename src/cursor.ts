// Runs inside the Markdown editor. Tells the plugin the cursor's line (for the current heading); jumps to a line (Joplin's own
// jump-to-anchor ignores the -2, -3 of repeated headings); adds fold arrows, line numbers and cursors on the lines above or below;
// and, on Android and iOS, where plugins have no shortcuts of their own, handles JLIDE's keys.
import { EditorView, ViewPlugin, keymap, scrollPastEnd, lineNumbers } from '@codemirror/view';
import { Compartment } from '@codemirror/state';
import { foldGutter, foldKeymap, toggleFold } from '@codemirror/language';
import { addCursorAbove, addCursorBelow } from '@codemirror/commands';
import { clamp, wheelSteps } from './shared';

const theme = EditorView.theme({ // plain, narrow arrows: no gutter bar
	'& .cm-gutters, & .cm-activeLineGutter': { background: 'transparent', border: 'none' },
	'& .cm-line': { paddingLeft: '2px' }, // about Joplin's indent without a gutter
	'& .cm-foldGutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'center', width: '8px', padding: '0' }, // centred on tall lines
	'& .cm-foldGutter span': { opacity: '.5', fontSize: '10px', cursor: 'pointer' },
	'& .cm-foldPlaceholder': { background: 'transparent', border: 'none', color: 'inherit', opacity: '.5', padding: '0 .2em' }, // a folded section's …
});

export default (context: { postMessage: (message: any)=> Promise<any> }) => ({
	plugin: (editor: any) => {
		let timer: any;
		const view: EditorView = editor.editor, numbers = new Compartment(), keys = new Compartment();
		const post = (message: any) => context.postMessage(message).catch((): any => null), run = (command: string) => post({ command });
		const set = (part: Compartment, extension: any) => view.dispatch({ effects: part.reconfigure(extension) });
		const showNumbers = (on: boolean) => set(numbers, on ? lineNumbers() : []);
		editor.addExtension([
			EditorView.updateListener.of(update => { // once the cursor settles, its line: as it is then (another note may be open)
				if (!update.selectionSet) return;
				clearTimeout(timer);
				timer = setTimeout(() => post({ line: view.state.doc.lineAt(view.state.selection.main.head).number - 1 }), 150);
			}),
			// Caught on the whole editor before anything inside it: CodeMirror's own handlers skip drawings in the note, such as tables
			ViewPlugin.define(({ dom }) => {
				const wheel = wheelSteps(run);
				dom.addEventListener('wheel', wheel, { capture: true, passive: false });
				return { destroy: () => { clearTimeout(timer); dom.removeEventListener('wheel', wheel, { capture: true }); } };
			}),
			numbers.of([]), scrollPastEnd(), theme, // past the end: even the last headings can reach the top
			foldGutter({ openText: '▼', closedText: '▶' }),
			keymap.of([
				...foldKeymap, { key: 'Mod-Shift-/', mac: 'Cmd-Alt-/', run: toggleFold },
				{ key: 'Mod-Alt-ArrowUp', run: addCursorAbove }, { key: 'Mod-Alt-ArrowDown', run: addCursorBelow },
			]),
			keys.of([]),
		]);
		editor.registerCommand('jlideLineNumbers', showNumbers);
		editor.registerCommand('jlideGoToLine', (line: number) => {
			const { from } = view.state.doc.line(clamp(line + 1, 1, view.state.doc.lines)); // in range: the note may have changed since saved
			view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start' }) });
		});
		// The plugin's settings: whether line numbers are on and, on Android and iOS, its commands' keys
		void post({ start: true }).then(start => {
			if (start?.lineNumbers) showNumbers(true);
			if (start) set(keys, keymap.of(Object.entries<string>(start.keys).map(([key, command]) => ({ key, run: () => !!run(command) }))));
		});
	},
});
