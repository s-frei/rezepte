import { describe, expect, test } from 'bun:test';
import { publishing, type Run, waitForPage } from './page';

const ci = (status: string): Run => ({ workflowName: 'CI', status });
const pages = (status: string): Run => ({ workflowName: 'Pages', status });
const release: Run = { workflowName: 'Release', status: 'in_progress' };

// A clock that only sleep moves; `at` gives the state at a minute.
async function run(at: (minute: number) => { live?: boolean; runs: Run[] | string }) {
	let ms = 0;
	const state = () => at(ms / 60_000);
	const why = await waitForPage({
		live: async () => state().live ?? false,
		runs: () => state().runs,
		now: () => ms,
		sleep: async (d) => (ms += d)
	});
	return { why, minutes: ms / 60_000 };
}

describe('publishing', () => {
	test('is over when every run that deploys is done; the release itself does not count', () => {
		expect(publishing([ci('completed'), pages('completed'), release])).toBe(false);
		expect(publishing([ci('in_progress'), release])).toBe(true);
		expect(publishing([ci('completed'), pages('queued')])).toBe(true);
	});

	test('is not over when GitHub cannot say', () => {
		expect(publishing('HTTP 503')).toBe(true);
	});
});

describe('waitForPage', () => {
	test('returns at once when the page is there', async () => {
		expect(await run(() => ({ live: true, runs: [] }))).toEqual({ why: null, minutes: 0 });
	});

	test('waits while CI on main still runs', async () => {
		expect(await run((m) => ({ live: m >= 9, runs: [m < 8 ? ci('in_progress') : ci('completed'), release] }))).toEqual({ why: null, minutes: 9 });
	});

	test('gives up three minutes after the deploy failed, not after twenty', async () => {
		const r = await run((m) => ({ runs: [m < 2 ? ci('in_progress') : ci('completed'), release] }));
		expect(r.why).toContain('no CI or Pages run');
		expect(r.minutes).toBeLessThanOrEqual(5);
	});

	test('a Pages run started by hand keeps it waiting', async () => {
		const r = await run((m) => ({ live: m >= 6, runs: [ci('completed'), ...(m < 2 ? [] : [pages(m < 6 ? 'in_progress' : 'completed')])] }));
		expect(r).toEqual({ why: null, minutes: 6 });
	});

	test('stops after twenty minutes while GitHub gives no answer', async () => {
		expect(await run(() => ({ runs: 'HTTP 503' }))).toEqual({ why: 'it is still not there after 20 minutes', minutes: 20 });
	});
});
