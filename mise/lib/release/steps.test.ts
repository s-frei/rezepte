import { describe, expect, test } from 'bun:test';
import { finishSteps, formatStep, parseArgs, stage } from './steps';

describe('parseArgs', () => {
	test('reads the flag and the version in any order', () => {
		expect(parseArgs(['--dry-run', 'v1.2.0'])).toEqual({ dryRun: true, version: 'v1.2.0' });
		expect(parseArgs(['v1.2.0', '--dry-run'])).toEqual({ dryRun: true, version: 'v1.2.0' });
	});

	test('both are optional', () => {
		expect(parseArgs([])).toEqual({ dryRun: false, version: undefined });
	});

	test('an unknown flag is an error, not a version', () => {
		expect(() => parseArgs(['--dryrun'])).toThrow('unknown option --dryrun');
	});
});

describe('finishSteps', () => {
	const steps = finishSteps({
		root: '/repo',
		here: '/repo/.worktrees/release-v2.0.0',
		branch: 'release/v2.0.0',
		release: 'abc123',
		version: 'v2.0.0',
		description: 'The old API is gone.'
	});

	// Never develop or main by name: develop may have moved on since GitHub
	// checked the release commit, also between a failed step and its paste.
	test('moves develop, main and the tag to the checked commit, then cleans up - all in the main checkout', () => {
		expect(steps.map((s) => s.args)).toEqual([
			['merge', '--ff-only', '--quiet', 'abc123'],
			['fetch', '.', 'abc123:refs/heads/main'],
			['tag', '-s', 'v2.0.0', '-m', 'The old API is gone.', 'abc123'],
			['worktree', 'remove', '/repo/.worktrees/release-v2.0.0'],
			['branch', '-d', 'release/v2.0.0']
		]);
		expect(new Set(steps.map((s) => s.cwd))).toEqual(new Set(['/repo']));
	});

	test('prints as a git command a person could run', () => {
		expect(formatStep(steps[2])).toBe("git tag -s v2.0.0 -m 'The old API is gone.' abc123");
		expect(formatStep(steps[0])).toBe('git merge --ff-only --quiet abc123');
	});

	test('quotes what a shell would otherwise expand', () => {
		const [, , tag] = finishSteps({ root: '/r', here: '/r/w', branch: 'release/v1.0.0', release: 'abc123', version: 'v1.0.0', description: "It's $HOME `x`" });
		expect(formatStep(tag)).toBe(`git tag -s v1.0.0 -m 'It'\\''s $HOME \`x\`' abc123`);
	});
});

describe('stage', () => {
	const at = (develop: string, originDevelop: string, green = false) => stage({ release: 'new', develop, originDevelop, green: () => green });

	test('lands the release commit on develop first', () => {
		expect(at('old', 'old')).toBe('land');
	});

	test('a green older commit on develop does not stand in for the release commit', () => {
		expect(at('old', 'old', true)).toBe('land');
		expect(at('new', 'old', true)).toBe('push develop');
	});

	test('waits until GitHub has checked the pushed release commit', () => {
		expect(at('new', 'new')).toBe('wait');
	});

	test('tags only a release commit that is on origin and green', () => {
		expect(at('new', 'new', true)).toBe('tag');
	});

	test('a fix committed after a red run lands again', () => {
		expect(at('red', 'red')).toBe('land');
	});
});
