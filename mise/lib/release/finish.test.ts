// The real release:finish in throwaway repositories: only a commit GitHub has
// checked in full may move main and get the tag, and exactly that commit. gh,
// mise and gpg are stand-ins on the PATH; `hub` plays GitHub's repository.
import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHANGELOG_DIR } from './changelog';
import { MIGRATIONS_DIR, UPDATES_PATH } from './migrations';
import { OPENAPI_PATH } from './openapi';

// Dozens of processes per test and nothing timed: bun's five seconds would only
// measure how busy the machine is.
setDefaultTimeout(120_000);

const FINISH = path.resolve(import.meta.dir, '../../tasks/release/finish.ts');
let dir: string;
let main: string;
let rel: string;
let env: Record<string, string | undefined>;

function sh(cwd: string, ...args: string[]): string {
	const r = Bun.spawnSync(['git', ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
	if (r.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
	return r.stdout.toString().trim();
}
const at = (ref: string) => sh(main, 'rev-parse', `${ref}^{commit}`);
const tags = () => sh(main, 'tag', '--list');

function finish(ci: 'green' | 'red' | 'none', during = ''): { ok: boolean; out: string } {
	const run = {
		id: 1,
		run_number: 1,
		run_attempt: 1,
		path: '.github/workflows/ci.yml',
		event: 'push',
		head_branch: 'develop',
		head_sha: at('release/v1.0.0'),
		status: 'completed',
		conclusion: ci === 'green' ? 'success' : 'failure',
		html_url: 'URL',
		repository: { full_name: 'a/b' },
		head_repository: { full_name: 'a/b' }
	};
	const runs = ci === 'none' ? [] : [run];
	const jobs = [{ name: 'check / verdict', conclusion: 'success' }];
	stub('gh', `case "$2" in\n*jobs*) ${during || ':'}\necho '${JSON.stringify({ total_count: 1, jobs })}' ;;\n*) echo '${JSON.stringify({ total_count: runs.length, workflow_runs: runs })}' ;;\nesac`);
	const r = Bun.spawnSync([process.execPath, FINISH], { cwd: rel, env, stdout: 'pipe', stderr: 'pipe' });
	return { ok: r.exitCode === 0, out: r.stdout.toString() + r.stderr.toString() };
}
const stub = (name: string, body: string) => writeFileSync(path.join(dir, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
const SIGN = `cat >/dev/null; printf '\\n[GNUPG:] SIG_CREATED \\n' >&2; printf -- '-----BEGIN PGP SIGNATURE-----\\n-----END PGP SIGNATURE-----\\n'`;

// The release branch carries a finished release on top of develop.
beforeEach(() => {
	dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'release-finish-')));
	main = path.join(dir, 'main');
	rel = path.join(dir, 'rel');
	mkdirSync(path.join(dir, 'bin'));
	writeFileSync(
		path.join(dir, 'gitconfig'),
		`[user]\nname = t\nemail = t@t\nsigningkey = t\n[commit]\ngpgsign = false\n[gpg]\nformat = openpgp\nprogram = ${path.join(dir, 'bin', 'sign')}\n[core]\nhooksPath = /dev/null\n`
	);
	env = {
		...process.env,
		PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
		GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig'),
		GIT_DIR: undefined,
		GIT_INDEX_FILE: undefined,
		GIT_WORK_TREE: undefined
	};
	stub('mise', 'exit 0');
	stub('sign', SIGN);

	sh(dir, 'init', '-q', '-b', 'develop', main);
	sh(main, 'commit', '-q', '--allow-empty', '-m', 'one');
	sh(main, 'branch', 'main');
	sh(dir, 'clone', '-q', '--bare', main, path.join(dir, 'hub'));
	sh(main, 'remote', 'add', 'origin', path.join(dir, 'hub'));
	sh(main, 'worktree', 'add', '-q', '-b', 'release/v1.0.0', rel);
	const files = {
		[`${CHANGELOG_DIR}/v1.0.0.mdx`]: '---\ntitle: "v1.0.0 — First"\ndescription: "The first one."\ndate: 2026-12-27\n---\n\n## First\n\nIt cooks.\n',
		[UPDATES_PATH]: '| 1.0 | 1 |\n',
		[`${MIGRATIONS_DIR}/0001_init.sql`]: '',
		[OPENAPI_PATH]: '{"info":{"version":"1.0.0"}}'
	};
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(rel, name)), { recursive: true });
		writeFileSync(path.join(rel, name), text);
	}
	sh(rel, 'add', '-A');
	sh(rel, 'commit', '-q', '-m', 'notes');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

// The first run, and develop arriving on GitHub.
function land(): string {
	const r = finish('none');
	expect(r.out).toContain('is on develop, locally, and not tagged yet');
	sh(path.join(dir, 'hub'), 'fetch', '-q', main, 'develop:develop');
	return at('release/v1.0.0');
}

test('the first run lands the release on develop and tags nothing, whatever CI says', () => {
	const old = at('main');
	expect(finish('green').ok).toBe(true);
	expect([at('develop'), at('main'), tags()]).toEqual([at('release/v1.0.0'), old, '']);
	// Until develop is on GitHub another run changes nothing either.
	expect(finish('green').ok).toBe(true);
	expect([at('main'), tags()]).toEqual([old, '']);
});

test('a release commit GitHub has not checked moves nothing', () => {
	const old = at('main');
	land();
	for (const ci of ['none', 'red'] as const) {
		const r = finish(ci);
		expect(r.ok).toBe(false);
		expect(r.out).toContain('cannot be tagged yet');
		expect([at('main'), tags()]).toEqual([old, '']);
	}
});

test('a checked release commit gets main, the tag and the cleanup', () => {
	const release = land();
	const r = finish('green');
	expect(r.out).toContain('v1.0.0 is tagged on main');
	expect([at('main'), at('v1.0.0'), sh(main, 'branch', '--list', 'release/*')]).toEqual([release, release, '']);
});

test('develop moving on while GitHub is asked stops the release', () => {
	const old = at('main');
	land();
	const r = finish('green', `git -C '${main}' commit -q --allow-empty -m 'landed meanwhile'`);
	expect(r.ok).toBe(false);
	expect(r.out).toContain('develop has moved on');
	expect([at('main'), tags()]).toEqual([old, '']);
});

test('the commands left after a failed signature name the checked commit', () => {
	const release = land();
	stub('sign', 'exit 1');
	const r = finish('green');
	expect(r.ok).toBe(false);
	expect(r.out.slice(r.out.indexOf('Left to do'))).toContain(`git tag -s v1.0.0 -m 'The first one.' ${release}`);
	expect(at('main')).toBe(release);
});
