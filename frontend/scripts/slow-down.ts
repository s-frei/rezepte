// Slows one thing of every page a test opens (`mise run e2e:slow`), so a test
// that leans on the app being quick fails each time, not once in a thousand
// runs. Inside the page, so a stubbed answer is slow too and no route, request
// count or HTTP cache changes.
// See docs/memory/content/howtos/find-e2e-race.mdx.
import type { Browser } from '@playwright/test';

const KINDS = ['reads', 'writes', 'frames'] as const;
type Kind = (typeof KINDS)[number];

const asked = process.env.E2E_SLOW;
if (asked && !KINDS.includes(asked as Kind))
	throw new Error(`E2E_SLOW is one of ${KINDS.join(', ')}, not ${asked}`);

/** What this run slows, if anything. */
export const SLOW = asked as Kind | undefined;

/** Makes every page of every context opened from now on slow. */
export function slowDown(browser: Browser, kind: Kind) {
	const open = browser.newContext.bind(browser);
	browser.newContext = async (options) => {
		const context = await open(options);
		await context.addInitScript(kind === 'frames' ? lateFrames : lateRequests, kind);
		return context;
	};
}

/** Each API read, or each API write, leaves 600 ms late. */
function lateRequests(kind: Kind) {
	// Taken before a test's page.clock replaces it: a stopped clock stops no network.
	const later = window.setTimeout.bind(window);
	const send = window.fetch.bind(window);
	window.fetch = async (input, init) => {
		const request = input instanceof Request ? input : null;
		const { pathname } = new URL(request?.url ?? String(input), location.href);
		const read = (init?.method ?? request?.method ?? 'GET').toUpperCase() === 'GET';
		// The browser itself sends a keepalive write whose page is gone.
		const held = !(init?.keepalive ?? request?.keepalive) && read === (kind === 'reads');
		if (held && pathname.startsWith('/api/')) {
			const signal = init?.signal ?? request?.signal;
			await new Promise<void>((resolve) => {
				later(resolve, 600);
				signal?.addEventListener('abort', () => resolve(), { once: true });
			});
		}
		return send(input, init);
	};
}

/** Each animation frame callback comes ten frames late. */
function lateFrames() {
	// Once the document stands, so on top of a page.clock the test installed.
	addEventListener('DOMContentLoaded', () => {
		const ask = window.requestAnimationFrame.bind(window);
		const drop = window.cancelAnimationFrame.bind(window);
		/** The frame each pending callback waits for now, by the id its caller got. */
		const waiting = new Map<number, number>();
		window.requestAnimationFrame = (callback) => {
			let left = 10;
			const step = (time: number) => {
				if (left--) return void waiting.set(id, ask(step));
				waiting.delete(id);
				callback(time);
			};
			const id = ask(step);
			waiting.set(id, id);
			return id;
		};
		window.cancelAnimationFrame = (id) => {
			drop(waiting.get(id) ?? id);
			waiting.delete(id);
		};
	});
}
