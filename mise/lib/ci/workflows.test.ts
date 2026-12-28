// The wiring around a reused check, which only GitHub executes. Each line that
// makes a skip fail closed is held word for word: a gate the verdict does not
// wait for, or a publishing job that trusts skipped jobs, would let a release
// out unchecked.
import { expect, test } from 'bun:test';
import { YAML } from 'bun';

type Step = { id?: string; if?: string; run?: string; env?: Record<string, string> };
type Job = {
	needs?: string | string[];
	if?: string;
	uses?: string;
	with?: { reuse?: string };
	permissions?: Record<string, string>;
	outputs?: Record<string, string>;
	steps?: Step[];
};
type Workflow = { on: { workflow_call: { inputs: { reuse: { default: boolean } }; outputs: { passed: { value: string } } } }; jobs: Record<string, Job> };
const text = (name: string) => Bun.file(`${import.meta.dir}/../../../.github/workflows/${name}.yml`).text();
const load = async (name: string) => YAML.parse(await text(name)) as Workflow;

test('every gate of check.yml is skipped only for a reused check, and the verdict waits for all of them', async () => {
	const { plan, verdict, ...gates } = (await load('check')).jobs;
	expect(plan.if).toBeUndefined();
	for (const [name, job] of Object.entries(gates)) {
		expect([name, job.needs, job.if]).toEqual([name, 'plan', "needs.plan.outputs.reuse != 'true'"]);
	}
	expect(verdict.needs).toEqual(['plan', ...Object.keys(gates)]);
	expect(verdict.if).toBe('${{ always() }}');
});

test('only a yes of ci:proof, asked for by the caller, makes check.yml reuse a check', async () => {
	const { on, jobs } = await load('check');
	expect(on.workflow_call.inputs.reuse.default).toBe(false);
	expect(jobs.plan.outputs?.reuse).toBe('${{ steps.proof.outputs.reuse }}');
	const proof = jobs.plan.steps?.find((s) => s.id === 'proof');
	expect([proof?.if, proof?.run]).toEqual(['inputs.reuse', 'mise run ci:proof']);
});

test('passed is the verdict, and the verdict is true only for a green or a reused check', async () => {
	const { on, jobs } = await load('check');
	expect(on.workflow_call.outputs.passed.value).toBe('${{ jobs.verdict.outputs.passed }}');
	expect(jobs.verdict.outputs).toEqual({ passed: '${{ steps.verdict.outputs.passed }}' });
	expect(jobs.verdict.steps).toHaveLength(1);
	const [step] = jobs.verdict.steps!;
	expect(step.id).toBe('verdict');
	expect(step.if).toBeUndefined();
	expect(step.env).toEqual({
		PASSED:
			"${{ !contains(needs.*.result, 'failure') && !contains(needs.*.result, 'cancelled') && (needs.plan.outputs.reuse == 'true' || !contains(needs.*.result, 'skipped')) }}" // spelling:allow: GitHub's own word
	});
	expect(step.run).toBe('echo "passed=$PASSED" >> "$GITHUB_OUTPUT"\ntest "$PASSED" = true\n');
});

test('no job or step of check.yml may fail and still count as a success', async () => {
	expect(await text('check')).not.toContain('continue-on-error');
});

test('only main and a tag may reuse a check, never develop, a pull request or a manual run', async () => {
	const ci = (await load('ci')).jobs.check;
	const release = (await load('release')).jobs.check;
	expect(ci.with?.reuse).toBe("${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && vars.FULL_CHECK != 'true' }}");
	expect(release.with?.reuse).toBe("${{ github.event_name == 'push' && vars.FULL_CHECK != 'true' }}");
	for (const job of [ci, release]) {
		expect(job.uses).toBe('./.github/workflows/check.yml');
		// A called workflow that asks for more than its caller allows does not start.
		expect(job.permissions).toEqual({ contents: 'read', actions: 'read' });
	}
});

test('what publishes asks for the verdict', async () => {
	const { pages } = (await load('ci')).jobs;
	const { image, release } = (await load('release')).jobs;
	expect([pages.needs, image.needs, release.needs]).toEqual(['check', ['check', 'image-build'], ['image', 'binaries']]);
	expect([pages.if, image.if, release.if]).toEqual([
		"${{ !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.check.outputs.passed == 'true' }}", // spelling:allow: GitHub's own word
		"${{ !cancelled() && needs.check.outputs.passed == 'true' && needs.image-build.result == 'success' }}", // spelling:allow: GitHub's own word
		"${{ !cancelled() && github.event_name == 'push' && needs.image.result == 'success' && needs.binaries.result == 'success' }}" // spelling:allow: GitHub's own word
	]);
});
