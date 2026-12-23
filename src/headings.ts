import { remember } from './shared';
// Joplin's slugger and Markdown parser (version 15: 13 is slow on some HTML)
const uslug = require('@joplin/fork-uslug'), md = new (require('markdown-it'))({ html: true });

/** depth: its level below the note's top one, which is not always 1 */
export interface Heading { depth: number; text: string; slug: string; line: number; num: string }

/**
 * Headings as Joplin sees them, with their line, outline number (1, 1.1, 2...) and the anchor Joplin gives them: like its anchor
 * plugin, the slug of their text and inline code (no images, HTML or markup), of 1,000 characters at most (long ones are slow);
 * repeats get -2, -3...
 */
function parse(body: string) {
	const headings: Heading[] = [], used = new Set<string>(), next = new Map<string, number>(), parents = [{ level: 0, num: '', kids: 0 }];
	const env = {}, tokens: any[] = [];
	let top = 6;
	md.block.parse(body.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD'), md, env, tokens); // the blocks; then only headings' text: fast on long notes
	tokens.forEach((token, i) => {
		if (token.type !== 'heading_open') return;
		const level = +token.tag[1], text = md.parseInline(tokens[i + 1].content, env)[0].children
			.filter((c: any) => c.type === 'text' || c.type === 'code_inline').map((c: any) => c.content).join('');
		const base = uslug(text.slice(0, 1000));
		let slug = base, n = next.get(base) || 2;
		while (used.has(slug)) slug = `${base}-${n++}`;
		next.set(base, n);
		used.add(slug);
		while (parents[parents.length - 1].level >= level) parents.pop();
		const parent = parents[parents.length - 1], num = `${parent.num}${++parent.kids}`;
		parents.push({ level, num: `${num}.`, kids: 0 });
		top = Math.min(top, level);
		headings.push({ depth: level, text, slug, line: token.map[0], num });
	});
	for (const h of headings) h.depth -= top;
	return headings;
}

const parsed = new Map<string, { at: string, headings: Heading[] }>();

/** A note's headings: parsed again only if it changed, for the last 20 notes opened */
export function headingsOf(note: any) {
	const at = `${note.updated_time}:${note.body.length}`, hit = parsed.get(note.id);
	return remember(parsed, note.id, note.updated_time && hit?.at === at ? hit : { at, headings: parse(note.body) }, 20).headings;
}
