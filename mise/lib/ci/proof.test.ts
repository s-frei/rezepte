import { describe, expect, test } from 'bun:test';
import { type Job, proof, type Run } from './proof';

const sha = '29fff40ff6cf556a6a0210835000e47ad8857cd5';
const repo = { full_name: 's-frei/rezepte' };
const green: Run = {
	id: 7,
	run_number: 73,
	run_attempt: 1,
	path: '.github/workflows/ci.yml',
	event: 'push',
	head_branch: 'develop',
	head_sha: sha,
	status: 'completed',
	conclusion: 'success',
	html_url: 'https://github.com/run/7',
	repository: repo,
	head_repository: repo
};
const passed: Job[] = ['docker', 'check / plan', 'check / //service:check', 'check / generated', 'check / e2e (webkit-motion)', 'check / verdict'].map(
	(name) => ({ name, conclusion: 'success' })
);
// pages belongs to main and is skipped on develop.
const jobs: Job[] = [...passed, { name: 'pages', conclusion: 'skipped' }];
const withJob = (name: string, conclusion: string | null) => jobs.map((j) => (j.name === name ? { name, conclusion } : j));

const ask = (runs: Run[], list = jobs, totals: { runs?: number; jobs?: number } = {}) =>
	proof(sha, (path) =>
		path.includes('/jobs?')
			? { total_count: totals.jobs ?? list.length, jobs: list }
			: { total_count: totals.runs ?? runs.length, workflow_runs: [...runs] }
	);

describe('the one way to skip', () => {
	test('a first attempt on develop with every check job green', () => {
		expect(ask([green])).toEqual({ green: true, why: 'all 5 check jobs passed on develop: https://github.com/run/7' });
	});

	test('a full check started by hand on develop counts the same', () => {
		expect(ask([{ ...green, event: 'workflow_dispatch' }]).green).toBe(true);
	});

	test('reads the jobs of the run it judged', () => {
		const paths: string[] = [];
		proof(sha, (path) => {
			paths.push(path);
			return path.includes('/jobs?') ? { total_count: jobs.length, jobs } : { total_count: 1, workflow_runs: [green] };
		});
		expect(paths).toEqual([
			`actions/workflows/ci.yml/runs?branch=develop&head_sha=${sha}&per_page=100`,
			'actions/runs/7/attempts/1/jobs?per_page=100'
		]);
	});
});

describe('everything else runs the check', () => {
	const refused: [string, Run[], string][] = [
		['no run at all', [], 'has not run'],
		['another commit', [{ ...green, head_sha: 'f'.repeat(40) }], 'has not run'],
		['a run on main', [{ ...green, head_branch: 'main' }], 'has not run'],
		['another workflow', [{ ...green, path: '.github/workflows/pages.yml' }], 'has not run'],
		['a pull request', [{ ...green, event: 'pull_request' }], 'has not run'],
		['a fork whose branch is named develop', [{ ...green, head_repository: { full_name: 'x/rezepte' } }], 'has not run'],
		['a deleted fork', [{ ...green, head_repository: null }], 'has not run'],
		['a queued run', [{ ...green, status: 'queued', conclusion: null }], 'still running'],
		['a run in progress', [{ ...green, status: 'in_progress', conclusion: null }], 'still running'],
		...['failure', 'cancelled', 'timed_out', 'skipped', 'neutral', 'action_required', 'stale', 'startup_failure'].map( // spelling:allow: GitHub's own word
			(conclusion): [string, Run[], string] => [`a run that ended with ${conclusion}`, [{ ...green, conclusion }], `ended with ${conclusion}`]
		),
		['a re-run that passed after a failure', [{ ...green, run_attempt: 2 }], 'only after a re-run'],
		['a newer red run beside the green one', [green, { ...green, id: 8, run_number: 74, conclusion: 'failure' }], 'ended with failure'],
		['a newer run still going beside the green one', [{ ...green, id: 8, run_number: 74, status: 'in_progress' }, green], 'still running']
	];
	test.each(refused)('%s', (_, runs, why) => {
		const p = ask(runs);
		expect(p.green).toBe(false);
		expect(p.why).toContain(why);
	});

	test.each(['skipped', 'cancelled', 'failure', null])('a check job that ended with %p', (conclusion) => { // spelling:allow: GitHub's own word
		expect(ask([green], withJob('check / //service:check', conclusion))).toMatchObject({ green: false, why: expect.stringContaining('//service:check') });
	});

	test('a run from before the verdict job existed', () => {
		expect(ask([green], jobs.filter((j) => j.name !== 'check / verdict')).why).toContain('no verdict');
	});

	test('a list of runs or jobs cut off by paging', () => {
		expect(ask([green], jobs, { runs: 101 }).green).toBe(false);
		expect(ask([green], jobs, { jobs: 101 }).green).toBe(false);
	});

	test('GitHub answering with an error, or with something else', () => {
		const down = proof(sha, () => {
			throw new Error('HTTP 503');
		});
		expect(down).toEqual({ green: false, why: 'GitHub gave no usable answer (HTTP 503)' });
		for (const body of [null, {}, [], { message: 'Not Found' }]) expect(proof(sha, () => body).green).toBe(false);
		// The runs arrive, the jobs do not.
		expect(proof(sha, (p) => (p.includes('/jobs?') ? {} : { total_count: 1, workflow_runs: [green] })).green).toBe(false);
	});
});
