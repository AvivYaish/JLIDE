// Writes dist/THIRD-PARTY-NOTICES.txt, which goes into the .jpl: the licence of every library that webpack bundles into index.js.
// Run by "npm run dist" after the bundles are built and before the archive is made. It fails if a licence file is missing.
const fs = require('fs'), path = require('path');

const BUNDLED = ['@joplin/fork-uslug', 'markdown-it']; // what src/ requires (CodeMirror is Joplin's own copy: not bundled)
const NOT_BUNDLED = ['argparse']; // only markdown-it's command-line tool uses it

const found = new Map();
const dirOf = (name, from) => { // as Node resolves it: the nearest node_modules going up
	for (let dir = from; dir.startsWith(__dirname); dir = path.dirname(dir)) {
		const at = path.join(dir, 'node_modules', name);
		if (fs.existsSync(path.join(at, 'package.json'))) return at;
	}
	throw new Error(`${name} is not installed: run npm install`);
};
const add = (name, from) => {
	if (NOT_BUNDLED.includes(name)) return;
	const dir = dirOf(name, from), pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
	if (found.has(`${pkg.name}@${pkg.version}`)) return;
	const file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)/i.test(f));
	if (!file) throw new Error(`${name} has no licence file in ${dir}`);
	const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n?/g, '\n').trim();
	const repo = pkg.repository && (pkg.repository.url || pkg.repository), home = pkg.homepage || (typeof repo === 'string' ? repo.replace(/^git\+|\.git$/g, '') : '');
	found.set(`${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, license: pkg.license || 'see below', home, text });
	for (const dep of Object.keys(pkg.dependencies || {})) add(dep, dir);
};
for (const name of BUNDLED) add(name, __dirname);

const line = '-'.repeat(80), all = [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
const out = `JLIDE includes the following third-party software in index.js. Each is under its own licence, given below.\n\n${
	all.map(p => `  ${p.name} ${p.version} (${p.license})`).join('\n')}\n\n${
	all.map(p => `${line}\n${p.name} ${p.version}${p.home ? `\n${p.home}` : ''}\n${line}\n\n${p.text}\n`).join('\n')}`;
fs.writeFileSync(path.join(__dirname, 'dist', 'THIRD-PARTY-NOTICES.txt'), out);
console.info(`Third-party notices: ${all.length} libraries`);
