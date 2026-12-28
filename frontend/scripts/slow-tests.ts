// A Playwright reporter (playwright.config.ts) that names the tests which used
// more than 40 % of their budget, after the run and in GitHub's job summary, so
// a slow test is seen before it times out. A report, never a gate: load can
// make any test slow, so it never changes how the run ends.
import { appendFileSync } from 'node:fs';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

const SHARE = 0.4;

type Timed = { title: string; ms: number; budget: number };

/** Those over the share, the nearest to their budget first. */
export const slow = (tests: Timed[]) =>
	tests
		.filter((t) => t.budget > 0 && t.ms > SHARE * t.budget)
		.sort((a, b) => b.ms / b.budget - a.ms / a.budget)
		.map((t) => `${(t.ms / 1000).toFixed(1)}s of ${t.budget / 1000}s  ${t.title}`);

export default class SlowTests implements Reporter {
	private tests: Timed[] = [];

	onTestEnd(test: TestCase, result: TestResult) {
		const [, project, ...title] = test.titlePath();
		this.tests.push({
			title: `[${project}] ${title.join(' › ')}`,
			ms: result.duration,
			budget: test.timeout
		});
	}

	onEnd() {
		const found = slow(this.tests);
		if (!found.length) return;
		const head = `${found.length} test(s) used more than ${SHARE * 100} % of their budget`;
		console.log(`\n${head}:\n${found.map((f) => `  ${f}`).join('\n')}`);
		const summary = process.env.GITHUB_STEP_SUMMARY;
		if (!summary) return;
		try {
			appendFileSync(summary, `### ${head}\n\n${found.map((f) => `- \`${f}\``).join('\n')}\n`);
		} catch (error) {
			console.log(`slow-tests: no job summary: ${error}`);
		}
	}

	// The list or github reporter owns the output; this only adds to its end.
	printsToStdio() {
		return false;
	}
}
