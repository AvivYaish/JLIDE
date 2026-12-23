// Every icon drawn about 11px across (in Joplin's Font Awesome 5), in a box of the same width
const ICON_SIZES = Object.entries({
	8.75: 'eye-slash broom tags', 9.5: 'dumpster', 10.5: 'compress', 11: 'window-restore window-maximize window-close folder-plus check list-ol file-alt',
	11.25: 'sync-alt', 11.5: 'times', 11.75: 'heading', 12.5: 'bars expand plus',
}).map(([px, icons]) => `button :is(${icons.split(' ').map(i => `.fa-${i}`)}) { font-size: ${px}px; }`).join('\n');

/** The side panel, tab bar and pickers. Colours come from Joplin's theme, so light and dark both work */
export const CSS = `
html, body { height: 100%; overflow: hidden; }
[hidden] { display: none !important; }
::-webkit-scrollbar { width: 7px; height: 7px; } /* Joplin's own */
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: none; }
::-webkit-scrollbar-track:hover { background: rgba(0, 0, 0, .1); }
::-webkit-scrollbar-thumb { border-radius: 4.9px; background: var(--joplin-scrollbar-thumb-color); }
::-webkit-scrollbar-thumb:hover { background: var(--joplin-scrollbar-thumb-color-hover); }
::-webkit-resizer { background: linear-gradient(135deg, transparent 55%, var(--faded) 55% 62%, transparent 62% 75%, var(--faded) 75% 82%, transparent 82%); }
#nav-app, #nav-pick-form, #nav-tabs {
	--faded: var(--joplin-color-faded); --line: var(--joplin-divider-color); --accent: var(--joplin-color4);
	--hover: var(--joplin-background-color-hover3); --icon: var(--joplin-icon-color);
	position: fixed; inset: 0; display: flex; flex-direction: column; user-select: none;
	color: var(--joplin-color); font: var(--joplin-font-size) var(--joplin-font-family);
}
#nav-app { font-size: calc(var(--joplin-font-size) * 1.0833); } /* as Joplin's sidebar */

button { flex: none; padding: 1px 2px; border: 0; background: none; color: var(--icon); font-size: 12px !important; cursor: pointer; }
button:focus, .nav-row:focus { outline: none; } /* no focus ring after a click */
:is(button, .nav-row):focus-visible { outline: 1px solid var(--joplin-focus-outline-color); outline-offset: -1px; } /* the keyboard's row or button, as Joplin marks it */
button i.fas { display: inline-block; width: 13px; text-align: center; }
${ICON_SIZES}
.nav-row:hover, button:hover { background: var(--hover); border-radius: 3px; }
.nav-row:hover button:hover { background: color-mix(in srgb, var(--hover), var(--joplin-color) 12%); }
.nav-ok { color: var(--joplin-color-correct); }
.nav-bad { color: var(--joplin-color-error); }

/* The top: search (as Joplin's), sync and the ☰ menu (as Joplin's menus) */
.nav-top { display: flex; align-items: center; padding: 3px 1px; }
.nav-search {
	box-sizing: border-box; flex: 1; min-width: 0; height: 26px; margin-right: 2px; padding: 0 22px 0 8px; border-radius: 3px; outline: none;
	border: 1px solid color-mix(in srgb, var(--joplin-color3) 60%, transparent); background: none; color: inherit; font: inherit; font-size: var(--joplin-font-size);
}
.nav-search:focus { border-color: var(--joplin-color3); }
.nav-search::placeholder { color: var(--faded); }
[data-action=clearSearch] { width: 16px; margin: 0 4px 0 -20px; color: var(--faded); } /* the × inside the search box, once there is text */
[data-action=clearSearch]:hover { color: var(--icon); }
.nav-search:placeholder-shown + [data-action=clearSearch] { display: none; }
.nav-menu {
	position: fixed; top: 30px; right: 4px; z-index: 5; display: flex; flex-direction: column; max-width: calc(100vw - 8px); padding: 3px; overflow: hidden;
	border: 1px solid var(--line); border-radius: 4px; background: var(--joplin-background-color); box-shadow: 0 2px 8px rgba(0, 0, 0, .25);
}
.nav-menu button {
	display: flex; align-items: center; gap: 6px; padding: 4px 8px; white-space: nowrap; text-align: left;
	color: var(--joplin-color); font-size: var(--joplin-font-size) !important;
}
.nav-menu .nav-on { margin-left: auto; padding-left: 6px; }
.nav-log { max-height: 40%; overflow: auto; margin: 0 6px 4px; padding: 4px; border: 1px solid var(--joplin-color-error); border-radius: 3px; font-size: .83em; }
.nav-log > button { float: right; }
.nav-log pre { margin: 0; font-family: inherit; white-space: pre-wrap; user-select: text; }

/* The outline, then notes and tags, which scroll on their own. Folded, NOTES sits on TAGS, at the bottom, and the outline takes the rest */
.nav-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 1px; }
.nav-outline { min-height: 3em; max-height: 40vh; overflow-y: scroll; resize: vertical; } /* scroll, even when short: or else the resize grip is larger */
.nav-outline:active { max-height: none; } /* while dragging its corner */
.nav-head, .nav-lower > * { flex: none; }
.nav-lower { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
.nav-section[data-id=tags], .nav-closed[data-id=notes] { margin-top: auto; }
.nav-closed[data-id=notes] + .nav-section { margin-top: 0; }
.nav-wide-outline .nav-outline { flex: 1 1 0; height: auto !important; max-height: none !important; resize: none; }
.nav-wide-outline .nav-lower { flex: 0 1 auto; }

.nav-row {
	display: flex; align-items: center; gap: 2px; padding: 1px 2px 1px calc(2px + var(--depth, 0) * 9px); border-radius: 3px; cursor: pointer; white-space: nowrap;
}
.nav-drop { outline: 1px dashed var(--accent) !important; outline-offset: -1px; }
.nav-current { background: var(--joplin-selected-color); }
.nav-current, .nav-strong { font-weight: 600; }
.nav-twisty { flex: none; width: 7px; margin-right: 1px; font-size: .85em; color: var(--faded); }
.nav-icon { flex: none; width: 14px; text-align: center; font-size: .9em; color: var(--icon); }
span.nav-icon { overflow: hidden; } /* an emoji */
img.nav-icon { height: 1.1em; object-fit: contain; }
.nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; } /* full width, so right-to-left text sits on the right */
.nav-label small { display: block; font-size: var(--joplin-font-size); }
.nav-label small, .nav-empty, .nav-num { color: var(--faded); }
.nav-section {
	position: relative; overflow: hidden; gap: 0; margin-top: 6px; padding: 6px 0 2px 2px; border-top: 1px solid var(--line); border-radius: 0;
	font-size: 1.015em; font-weight: bold; text-transform: uppercase; color: var(--faded);
}
.nav-section[data-id=outline], .nav-lower > .nav-row:first-child:not(.nav-section) { margin: 0; padding-top: 2px; border: 0; }
.nav-section > .nav-twisty { font-size: .9em; margin-right: 4px; }
.nav-buttons { position: absolute; right: 0; display: flex; background: var(--joplin-background-color); } /* at the edge, over the name if narrow */
.nav-section:hover .nav-buttons { background: var(--hover); }
/* Android: the pop-up has its own close button; the others are not commands there */
.nav-mobile :is([data-action="jlide.toggle"], [data-action=newFolder], [data-action=emptyTrash], [data-action=menu]) { display: none; }

/* The pickers, as Joplin's Goto Anything */
#nav-pick-form { position: static; width: 360px; }
#nav-pick-form .nav-top { padding: 0; }
#nav-pick-form .nav-search { height: 24px; padding: 0 5px; border-color: var(--line); border-radius: 0; }
#nav-pick-form button { padding: 1px 3px; }
#nav-pick { max-height: 480px; overflow-y: auto; margin-top: 4px; }
#nav-pick .nav-row { padding: 4px 10px 4px calc(10px + var(--depth) * 4px); border-bottom: 1px solid var(--line); border-radius: 0; }
.nav-num { margin-right: .4em; }

/* The tab bar, like an editor's: the current tab takes the note's background and an accent line; tabs fill the bar's height */
#nav-tabs { flex-direction: row; overflow-x: auto; background: var(--joplin-background-color3); }
.nav-tab {
	display: flex; align-items: center; gap: 6px; max-width: 200px; padding: 0 10px; cursor: pointer; white-space: nowrap;
	border-top: 2px solid transparent; border-right: 1px solid var(--line); color: var(--faded);
}
.nav-tab:hover { background: var(--hover); }
.nav-tab.nav-current { border-top-color: var(--accent); background: var(--joplin-background-color); color: var(--joplin-color); }
.nav-tab.nav-before { box-shadow: inset 2px 0 var(--accent); } /* where a dragged tab lands */
.nav-tab.nav-after { box-shadow: inset -2px 0 var(--accent); }
.nav-tab span { overflow: hidden; text-overflow: ellipsis; }
.nav-tab i { font-size: 12px; visibility: hidden; }
.nav-tab:hover i, .nav-tab.nav-current i { visibility: visible; }
`;

// Joplin's own window. Each :has() starts from a layout item and looks at its children only: a bare or body-wide :has() makes the browser
// recheck styles on every keystroke in the editor
const VIEW = '[class~="rli-plugin-view-com.github.avivyaish.jlide-jlide"]', SHOWN = ':not([style*="display: none"])';
const ITEM = `:is(${VIEW}, .resizableLayoutItem:has(> ${VIEW}))`; // the panel, or the container that holds it (moving it can put it in a column of its own)
const edge = (direction: string, along: string, after: string, before: string, size: string) => `
[style*="flex-direction: ${direction}"] > ${ITEM}:has(~ ${SHOWN})::after { content: ""; ${along}: 0; ${after}: 0; ${size}: 1px; }
[style*="flex-direction: ${direction}"] > ${SHOWN} ~ ${ITEM}::before { content: ""; ${along}: 0; ${before}: 0; ${size}: 1px; }`;

/**
 * A line on each side of the panel that touches another visible part of the window, wherever the panel is (overlays: its content would
 * hide a border). Hides the OK/Cancel bar under JLIDE's pickers, which have their own ✓ and ✕, and, while the panel is shown (it has a
 * tags button), the bar under the note with "Click to add tags...", but not while that bar shows Joplin's "Tab moves focus" notice
 */
export const JOPLIN_CSS = `
${ITEM}::before, ${ITEM}::after { position: absolute; z-index: 10; pointer-events: none; background: var(--joplin-divider-color, #ddd); }
${edge('row', 'inset-block', 'right', 'left', 'width')}
${edge('column', 'inset-inline', 'bottom', 'top', 'height')}
.user-webview-dialog:has(iframe[id="plugin-view-com.github.avivyaish.jlide-headingPicker"]) .user-dialog-button-bar,
.rli-root:has(> ${VIEW}${SHOWN}, > .resizableLayoutItem > ${VIEW}${SHOWN}) .editor-status-bar:not(:has(.editor-status-indicator.-show)) { display: none; }
`;

/** Hides the note's title, details and toolbar, in every editor. The title still shows while focused: F2 and Enter on a note type in it */
export const HIDE_BARS = `
.note-title-wrapper:not(:focus-within, .-conflict) { height: 0; overflow: hidden; }
.editor-toolbar, .tox-editor-header { display: none !important; }
`;
