// The notes the tests start from
module.exports = w => {
	const s = {};
	s.projects = w.folder('Projects'); s.sub = w.folder('Sub', s.projects); s.archive = w.folder('Archive');
	s.alpha = w.note('Alpha', s.projects, { body: '# One\ntext\n## One A\n\n### Deep\n\n## One B\n# Two\n```\n# not a heading\n```\n# One\nSetext\n======\n# With `code` and *em* ![img](x.png)\n' });
	s.beta = w.note('Beta', s.projects, { is_todo: 1 });
	s.gamma = w.note('Gamma', s.projects, { is_todo: 1, todo_completed: 5 });
	s.delta = w.note('Delta', s.sub, { body: 'no headings' });
	s.eps = w.note('Epsilon', s.archive, { body: '# E1\n# E2\n' });
	s.zeta = w.note('Zeta', s.archive);
	s.old = w.note('Old', s.projects, { deleted_time: 1000 });
	s.dead = w.folder('Dead', '', { deleted_time: 2000 });
	s.ghost = w.note('Ghost', s.dead, { deleted_time: 2000 });
	s.work = w.tag('work', [s.alpha, s.delta]); s.none = w.tag('unused', []); s.gone = w.tag('trashed', [s.old]);
	w.s = s;
};
