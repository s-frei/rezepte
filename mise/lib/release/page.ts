// The wait of release:publish for the release's changelog page. The page goes
// live through another run (CI on main, or Pages by hand), so the wait lasts
// only as long as such a run could still publish it.
export type Run = { workflowName: string; status: string };

// `runs` is what GitHub answered for the commit, or why it could not be asked;
// then nothing says that publishing is over.
export const publishing = (runs: Run[] | string): boolean =>
	typeof runs === 'string' || runs.some((r) => (r.workflowName === 'CI' || r.workflowName === 'Pages') && r.status !== 'completed');

const MINUTE = 60_000;
// GitHub starts the runs of a push, and serves a finished deploy, with a delay.
const GRACE = 3 * MINUTE;
const LIMIT = 20 * MINUTE;
const PAUSE = 15_000;

export type World = {
	live: () => Promise<boolean>;
	runs: () => Run[] | string;
	now: () => number;
	sleep: (ms: number) => Promise<unknown>;
};

// Null once the page is live, else why it will not be.
export async function waitForPage(w: World): Promise<string | null> {
	const start = w.now();
	let lastPublishing = start;
	for (;;) {
		if (await w.live()) return null;
		if (publishing(w.runs())) lastPublishing = w.now();
		if (w.now() - lastPublishing >= GRACE) return 'no CI or Pages run of this commit is left that could publish it';
		if (w.now() - start >= LIMIT) return 'it is still not there after 20 minutes';
		await w.sleep(PAUSE);
	}
}
