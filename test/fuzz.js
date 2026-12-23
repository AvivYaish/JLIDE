// Differential check: the same random user session on two builds must show the same panel, tabs and notes. node fuzz.js <distA> <distB> [sessions] [steps]
// (Steps that 1.0.1 fixed on purpose are left out: reopening a trashed notebook, Space in search results, reopening a tab that is open again.)
const { boot, tick } = require('./fake'), seed = require('./seed'), { execFileSync } = require('child_process');
const rand = s => () => (s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0, ((s ^ (s >>> 13)) >>> 0) / 2 ** 32);
async function session(dist, n, steps) {
	const r = rand(n * 7919 + 1), pickOf = a => a[Math.floor(r() * a.length)], trace = [];
	const w = await boot(dist, { seed, settings: { sections: '[]', tabLimit: 3 } });
	const notes = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta'];
	for (let i = 0; i < steps; i++) {
		const kind = Math.floor(r() * 12); let what = '';
		const rows = w.$$('.nav-body .nav-row');
		try {
			if (kind <= 2) { const row = pickOf(rows.filter(x => !/^trash\//.test(x.dataset.id))); what = `click ${row.dataset.action} ${row.querySelector('.nav-label').firstChild?.textContent}`; await w.click(row, r() < 0.2 ? { ctrlKey: true } : r() < 0.2 ? { shiftKey: true } : {}); }
			else if (kind === 3) { const row = pickOf(rows), key = pickOf(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', 'Delete', 'Escape', 'a', 'F2']); if (/^trash\//.test(row.dataset.id) && key !== 'ArrowDown') continue; what = `key ${key} on ${row.querySelector('.nav-label').firstChild?.textContent}`; if (key === 'Delete' && r() < 0.5) w.answer('delete'); row.focus(); await w.key(row, key, key === 'a' ? { ctrlKey: true } : r() < 0.2 ? { shiftKey: true } : {}); w.answers.length = 0; }
			else if (kind === 4) { const c = pickOf(['nextNote', 'previousNote', 'nextHeading', 'previousHeading', 'nextTab', 'previousTab', 'closeTab', 'foldHeadings', 'foldNotebooks', 'toggleOutline', 'toggleNotes', 'tabBar']); what = `run ${c}`; await w.run(`jlide.${c}`); await tick(50); }
			else if (kind === 5) { const id = w.s[pickOf(notes)]; if (!w.db.notes.has(id)) continue; what = `edit ${w.db.notes.get(id).title}`; await w.edit(id, r() < 0.5 ? { title: `T${Math.floor(r() * 50)}` } : { body: `# H${Math.floor(r() * 9)}\n## S\ntext\n# Z\n` }); }
			else if (kind === 6) { const id = w.s[pickOf(notes)]; if (!w.db.notes.has(id) || w.db.notes.get(id).deleted_time) continue; what = `open ${w.db.notes.get(id).title}`; await w.open(id); }
			else if (kind === 7) { what = 'sync'; await w.sync(r() < 0.2); await tick(100); }
			else if (kind === 8) { const tabs = w.$$('.nav-tab', 'tabs'); if (!tabs.length) continue; const t = pickOf(tabs); what = `tab ${t.textContent}`; await w.click(r() < 0.3 ? t.querySelector('i') : t); }
			else if (kind === 9) { const from = pickOf(rows.filter(x => x.draggable)), to = pickOf(rows.filter(x => /^folders\//.test(x.dataset.id) || x.dataset.id === 'notes')); if (!from || !to) continue; what = `drag ${from.querySelector('.nav-label').firstChild?.textContent} to ${to.querySelector('.nav-label').firstChild?.textContent}`; const W = w.win, ev = t => new W.Event(t, { bubbles: true, cancelable: true }); from.dispatchEvent(ev('dragstart')); to.dispatchEvent(ev('dragover')); to.dispatchEvent(ev('drop')); from.dispatchEvent(ev('dragend')); await tick(80); }
			else if (kind === 10) { const q = pickOf(['ta', 'e', '', 'zz', 'T1']); what = `search "${q}"`; await w.type(w.$('.nav-search'), q); if (q && r() < 0.5) { await w.key(w.$('.nav-search'), 'Enter'); } await w.type(w.$('.nav-search'), ''); }
			else { w.editorSays({ line: Math.floor(r() * 6) }); what = 'cursor'; await tick(10); }
		} catch (e) { what += ` THREW ${e.message}`; }
		await tick(30);
		const notesNow = [...w.db.notes.values()].map(x => `${x.title}@${w.db.folders.get(x.parent_id)?.title}${x.deleted_time ? '(trash)' : ''}`).sort().join(',');
		trace.push(JSON.stringify([what, w.rows(), w.tabs(), notesNow, [...w.db.folders.values()].map(f => `${f.title}<${w.db.folders.get(f.parent_id)?.title || ''}${f.deleted_time ? '(trash)' : ''}`).sort().join(','), w.stats.errors.length]));
	}
	return trace;
}
(async () => {
	const [a, b, sessions = 30, steps = 60] = process.argv.slice(2);
	if (process.argv[5] === 'one') { console.log(JSON.stringify(await session(a, +b, +process.argv[4]))); process.exit(0); }
	let same = 0, total = 0, firstDiff = null; const diffs = [];
	for (let n = 1; n <= +sessions; n++) {
		const [ta, tb] = [a, b].map(d => JSON.parse(execFileSync('node', [__filename, d, n, steps, 'one'], { maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore'] })));
		for (let i = 0; i < Math.max(ta.length, tb.length); i++) { total++; if (ta[i] === tb[i]) same++; else { firstDiff ||= { session: n, step: i, a: ta[i], b: tb[i], before: ta[i - 1] }; diffs.push([n, i, JSON.parse(ta[i])[0], JSON.parse(ta[i])[2], JSON.parse(tb[i])[2], JSON.parse(ta[i])[1].join('|') === JSON.parse(tb[i])[1].join('|')]); break; } }
	}
	console.log(JSON.stringify({ sessions: +sessions, stepsCompared: total, identical: same, diffs, firstDiff }, null, 1).slice(0, 6000));
})();
