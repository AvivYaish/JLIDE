// Measures a built JLIDE on a large library: node bench.js <dist>. Prints JSON.
const { boot, tick } = require('./fake'), { performance } = require('perf_hooks');
const dist = process.argv[2], N_FOLDERS = 20, PER = 250, TABS = 10; // 5,000 listed notes
const big = w => { w.f = []; w.n = []; for (let i = 0; i < N_FOLDERS; i++) { const f = w.folder(`Notebook ${i}`); w.f.push(f); for (let j = 0; j < PER; j++) w.n.push(w.note(`Note ${i}-${j} with a title of usual length`, f, { body: j ? '' : '# A\n\ntext\n\n## B\n'.repeat(200) })); } for (let i = 0; i < 30; i++) w.tag(`tag ${i}`, [w.n[i]]); };
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
(async () => {
	const out = {};
	let t = performance.now();
	const w = await boot(dist, { seed: big, views: false });
	out.startMs = +(performance.now() - t).toFixed(1); out.startApiCalls = w.stats.api;
	await w.run('jlide.foldNotebooks'); await tick(300); // all notebooks open
	for (let i = 0; i < TABS; i++) await w.open(w.n[i * PER]);
	await w.open(w.n[0]); await tick(100);
	// A save while typing: Joplin's onNoteChange
	const mark = () => ({ api: w.stats.api, set: w.stats.setValue, posts: w.stats.posts, bytes: w.stats.postBytes });
	let m = mark(); const times = [];
	for (let i = 0; i < 30; i++) { const t0 = performance.now(); await w.edit(w.n[0], { body: `# A\n\ntext ${i}\n\n## B\n`.repeat(200) }); times.push(performance.now() - t0 - 10 * 1.1); }
	let d = mark();
	out.save = { apiCalls: (d.api - m.api) / 30, settingsWrites: (d.set - m.set) / 30, messages: (d.posts - m.posts) / 30, bytesToViews: Math.round((d.bytes - m.bytes) / 30) };
	// The plugin's own work per save, without the fake's waits
	const cpu = []; for (let i = 0; i < 30; i++) { Object.assign(w.db.notes.get(w.n[0]), { body: `# A\n\ntext ${i}!\n\n## B\n`.repeat(200), updated_time: Date.now() + i, user_updated_time: Date.now() + i }); const c0 = process.cpuUsage(); await w.handlers.change[0]({}); const c = process.cpuUsage(c0); cpu.push((c.user + c.system) / 1000); }
	out.save.cpuMs = +median(cpu).toFixed(2);
	// A rename of the open note (typing in its title)
	m = mark(); for (let i = 0; i < 20; i++) await w.edit(w.n[0], { title: `Renamed ${i}` }); d = mark();
	out.rename = { bytesToViews: Math.round((d.bytes - m.bytes) / 20) };
	// A note switch
	m = mark(); const sw = [];
	for (let i = 0; i < 20; i++) { const c0 = process.cpuUsage(); await w.open(w.n[(i % TABS) * PER]); const c = process.cpuUsage(c0); sw.push((c.user + c.system) / 1000); }
	d = mark();
	out.switch = { apiCalls: (d.api - m.api) / 20, settingsWrites: (d.set - m.set) / 20, bytesToViews: Math.round((d.bytes - m.bytes) / 20), cpuMs: +median(sw).toFixed(2) };
	// A switch after an edit elsewhere (the change log says notes changed)
	m = mark();
	for (let i = 0; i < 10; i++) { w.db.events.push(w.n[7]); await w.open(w.n[(i % TABS) * PER]); }
	d = mark(); await tick(600); // (then, for what is read once the switching has stopped)
	out.switchAfterChange = { apiCallsEach: (d.api - m.api) / 10, apiCallsForTen: mark().api - m.api };
	// Cursor moves in the editor
	m = mark(); for (let i = 0; i < 100; i++) w.editorSays({ line: i * 7 % 900 }); d = mark();
	out.cursor = { bytesToViews: Math.round((d.bytes - m.bytes) / 100) };
	console.log(JSON.stringify(out));
	process.exit(0);
})();
