// GitHub's e2e jobs name their projects, so a project no job names, or a shard
// left out, would silently never run there. This holds the jobs in check.yml
// against playwright.config.ts; Playwright itself splits a set into its shards.
import { expect, test } from 'bun:test';
import { YAML } from 'bun';
import config from '../playwright.config';

type Job = { job: string; args: string };

/** The shards each set of projects runs in, `1/1` for a set that is not split. */
function shardsBySet(jobs: Job[]) {
	const sets = new Map<string, string[]>();
	for (const { args } of jobs) {
		const words = args.split(' ');
		const values = (flag: string) =>
			words.filter((w) => w.startsWith(flag)).map((w) => w.slice(flag.length));
		const projects = values('--project=');
		const shards = values('--shard=');
		// Any other argument could narrow the run.
		expect(projects.length + shards.length).toBe(words.length);
		expect(shards.length).toBeLessThan(2);
		const set = projects.join(' ');
		sets.set(set, [...(sets.get(set) ?? []), shards[0] ?? '1/1']);
	}
	return sets;
}

test('the e2e jobs of check.yml run every project once, in all its shards', async () => {
	const file = Bun.file(`${import.meta.dir}/../../.github/workflows/check.yml`);
	const workflow = YAML.parse(await file.text()) as {
		jobs: { e2e: { strategy: { matrix: { include: Job[] } } } };
	};
	const sets = shardsBySet(workflow.jobs.e2e.strategy.matrix.include);

	const run = [...sets.keys()].flatMap((set) => set.split(' '));
	expect(run.sort()).toEqual(config.projects!.map((p) => p.name!).sort());
	for (const shards of sets.values())
		expect(shards.sort()).toEqual(shards.map((_, i) => `${i + 1}/${shards.length}`).sort());
});
