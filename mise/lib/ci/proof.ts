// Whether GitHub has already checked a commit in full, so that main and the
// version tag of a release need not check it again. The commit's SHA is the
// key: it fixes the tree and the workflow files alike. Anything unclear is a
// no, and a no means the full check runs. release:finish asks the same
// question before it tags. See
// docs/memory/content/conventions/github-actions.mdx#a-commit-is-checked-once.
import { env } from '../release/git';

export type Run = {
	id: number;
	run_number: number;
	run_attempt: number;
	path: string;
	event: string;
	head_branch: string;
	head_sha: string;
	status: string;
	conclusion: string | null;
	html_url: string;
	repository: { full_name: string };
	head_repository: { full_name: string } | null;
};
export type Job = { name: string; conclusion: string | null };
export type Proof = { green: boolean; why: string };
// Reads one path below repos/<this repository>/; throws when GitHub does not answer.
export type Get = (path: string) => unknown;

const WORKFLOW = '.github/workflows/ci.yml';

export function proof(sha: string, get: Get): Proof {
	const no = (why: string): Proof => ({ green: false, why });
	try {
		const list = get(`actions/workflows/ci.yml/runs?branch=develop&head_sha=${sha}&per_page=100`) as { total_count: number; workflow_runs: Run[] };
		if (list.total_count !== list.workflow_runs.length) return no('GitHub did not list every run');
		// The filters are repeated here: a fork's pull request can come from a
		// branch named develop too. Only these runs never reuse a check themselves.
		const runs = list.workflow_runs.filter(
			(r) =>
				r.head_sha === sha &&
				r.head_branch === 'develop' &&
				r.path === WORKFLOW &&
				(r.event === 'push' || r.event === 'workflow_dispatch') &&
				r.head_repository?.full_name === r.repository.full_name
		);
		// The newest run decides, so a full check forced by hand overrules an older green one.
		const run = runs.sort((a, b) => b.run_number - a.run_number)[0];
		if (!run) return no('CI has not run on develop for this commit');
		if (run.status !== 'completed') return no(`CI is still running on develop: ${run.html_url}`);
		if (run.conclusion !== 'success') return no(`CI on develop ended with ${run.conclusion}: ${run.html_url}`);
		// A re-run of the failed jobs is green without having checked everything again.
		if (run.run_attempt !== 1) return no(`CI on develop is green only after a re-run: ${run.html_url}`);

		const answer = get(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`) as { total_count: number; jobs: Job[] };
		if (answer.total_count !== answer.jobs.length) return no('GitHub did not list every job');
		const checks = answer.jobs.filter((j) => j.name.startsWith('check / '));
		if (!checks.some((j) => j.name === 'check / verdict')) return no(`that run has no verdict: ${run.html_url}`);
		const open = checks.find((j) => j.conclusion !== 'success');
		if (open) return no(`${open.name} ended with ${open.conclusion}: ${run.html_url}`);
		return { green: true, why: `all ${checks.length} check jobs passed on develop: ${run.html_url}` };
	} catch (e) {
		return no(`GitHub gave no usable answer (${(e as Error).message})`);
	}
}

// gh fills {owner}/{repo} from the checkout's origin.
export const ghGet =
	(cwd: string): Get =>
	(path) => {
		const r = Bun.spawnSync(['gh', 'api', `repos/{owner}/{repo}/${path}`], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
		if (r.exitCode !== 0) throw new Error(r.stderr.toString().trim() || `gh exited with ${r.exitCode}`);
		return JSON.parse(r.stdout.toString());
	};
