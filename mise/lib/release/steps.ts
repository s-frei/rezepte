// The command-line arguments of the release tasks, and the git steps
// release:finish takes once every check has passed. Kept as data so that
// --dry-run prints exactly the list the real run executes.

export type Args = { dryRun: boolean; version: string | undefined };

export function parseArgs(argv: string[]): Args {
	const args: Args = { dryRun: false, version: undefined };
	for (const a of argv) {
		if (a === '--dry-run') args.dryRun = true;
		else if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
		else args.version = a;
	}
	return args;
}

// What release:finish does next. `release` is the release branch's commit; the
// other two are where develop points here and on GitHub, `green` whether CI
// checked that commit there. Only a commit GitHub has checked gets a tag.
export type Stage = 'land' | 'push develop' | 'wait' | 'tag';

export function stage(at: { release: string; develop: string; originDevelop: string; green: () => boolean }): Stage {
	if (at.originDevelop !== at.release) return at.develop === at.release ? 'push develop' : 'land';
	return at.green() ? 'tag' : 'wait';
}

export type Step = { args: string[]; cwd: string };

export function finishSteps(r: { root: string; here: string; branch: string; release: string; version: string; description: string }): Step[] {
	return [
		// develop, then main, both fast-forward only. Landing on develop is a
		// stage of its own, done long before the rest; fetch updates main without
		// checking it out and refuses anything but a fast-forward. All three name
		// the release commit, the one that was checked: develop can move on
		// meanwhile, and these commands may be pasted much later.
		{ args: ['merge', '--ff-only', '--quiet', r.release], cwd: r.root },
		{ args: ['fetch', '.', `${r.release}:refs/heads/main`], cwd: r.root },
		{ args: ['tag', '-s', r.version, '-m', r.description, r.release], cwd: r.root },
		{ args: ['worktree', 'remove', r.here], cwd: r.root },
		{ args: ['branch', '-d', r.branch], cwd: r.root }
	];
}

// Single quotes keep $, backticks and spaces literal; a single quote itself
// closes, escapes and reopens.
const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

export function formatStep(step: Step): string {
	return ['git', ...step.args].map(quote).join(' ');
}
