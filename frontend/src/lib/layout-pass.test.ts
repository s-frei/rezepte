import { describe, expect, it } from 'vitest';
import { createPass, runPass, type Measure } from './layout-pass';

// A ResizeObserver the test delivers to by hand.
class FakeObserver {
	static last: FakeObserver;
	observed = new Set<Element>();
	constructor(readonly callback: ResizeObserverCallback) {
		FakeObserver.last = this;
	}
	observe(target: Element) {
		this.observed.add(target);
	}
	unobserve(target: Element) {
		this.observed.delete(target);
	}
	disconnect() {}
	deliver(...targets: Element[]) {
		this.callback(
			targets.map((target) => ({ target }) as ResizeObserverEntry),
			this as unknown as ResizeObserver
		);
	}
}
const Observer = FakeObserver as unknown as typeof ResizeObserver;
const element = () => ({}) as Element;
const settled = () => new Promise<void>((done) => queueMicrotask(done));

describe('runPass', () => {
	it('reads every measure, then probes, then writes', () => {
		const log: string[] = [];
		const measure =
			(name: string): Measure =>
			() => {
				log.push(`read ${name}`);
				return {
					probe: () => void log.push(`probe ${name}`),
					write: () => log.push(`write ${name}`)
				};
			};
		runPass([measure('a'), () => void log.push('read b'), measure('c')]);
		expect(log).toEqual(['read a', 'read b', 'read c', 'probe a', 'probe c', 'write a', 'write c']);
	});

	it('stages every copy before a probe reads, and leaves the rest for after the probes', () => {
		const log: string[] = [];
		const measure =
			(name: string, rest: boolean): Measure =>
			() => ({
				stage: () => log.push(`stage ${name}`),
				probe: () => {
					log.push(`probe ${name}`);
					if (rest) return () => void log.push(`rest ${name}`);
				},
				write: () => log.push(`write ${name}`)
			});
		runPass([measure('a', true), measure('b', false)]);
		expect(log).toEqual([
			'stage a',
			'stage b',
			'probe a',
			'probe b',
			'rest a',
			'write a',
			'write b'
		]);
	});

	it('reports a measure that throws and runs the others', () => {
		const reported: unknown[] = [];
		const report = globalThis.reportError;
		globalThis.reportError = (error) => reported.push(error);
		let written = false;
		try {
			runPass([
				() => {
					throw new Error('broken card');
				},
				() => ({ write: () => (written = true) })
			]);
		} finally {
			globalThis.reportError = report;
		}
		expect(written).toBe(true);
		expect(reported).toHaveLength(1);
	});
});

describe('createPass', () => {
	// Before the frame paints: a frame later, a card that grew lay over the next.
	it('places the cards after a pass, before any task or frame, until told not to', async () => {
		const { watch, afterPass } = createPass(Observer);
		const log: string[] = [];
		const card = element();
		watch(() => ({ write: () => void log.push('write') }), card);
		const stop = afterPass(() => void log.push('place'));
		setTimeout(() => log.push('task'));
		FakeObserver.last.deliver(card);
		await new Promise((done) => setTimeout(done));
		expect(log).toEqual(['write', 'place', 'task']);
		log.length = 0;
		stop();
		FakeObserver.last.deliver(card);
		await new Promise((done) => setTimeout(done));
		expect(log).toEqual(['write']);
	});

	it('observes once and runs a measure once per delivery, whichever of its elements changed', () => {
		const { watch } = createPass(Observer);
		const [a, b] = [element(), element()];
		let runs = 0;
		watch(() => void runs++, a, b);
		watch(() => {}, a);
		FakeObserver.last.deliver(a, b);
		expect(runs).toBe(1);
		expect(FakeObserver.last.observed.size).toBe(2);
	});

	it('runs a measure attached again to observed elements after the update, not before', async () => {
		const { watch } = createPass(Observer);
		const a = element();
		let runs = 0;
		const stop = watch(() => void runs++, a);
		FakeObserver.last.deliver(a);
		stop();
		watch(() => void runs++, a);
		expect(runs).toBe(1);
		await settled();
		expect(runs).toBe(2);
		expect(FakeObserver.last.observed.has(a)).toBe(true);
	});

	it('leaves a new element to its first delivery and unobserves what nothing watches', async () => {
		const { watch } = createPass(Observer);
		const a = element();
		let runs = 0;
		const stop = watch(() => void runs++, a);
		await settled();
		expect(runs).toBe(0);
		stop();
		await settled();
		expect(FakeObserver.last.observed.has(a)).toBe(false);
	});

	it('runs a measure whose elements are only partly new right away', async () => {
		const { watch } = createPass(Observer);
		const [a, b] = [element(), element()];
		watch(() => {}, a);
		FakeObserver.last.deliver(a);
		let runs = 0;
		watch(() => void runs++, a, b);
		await settled();
		expect(runs).toBe(1);
	});

	it('runs every measure in one pass whenever fonts finish loading', () => {
		let loadingdone = () => {};
		const fonts = {
			addEventListener: (type: string, listener: () => void) => {
				if (type === 'loadingdone') loadingdone = listener;
			}
		} as unknown as FontFaceSet;
		const { watch } = createPass(Observer, fonts);
		const log: string[] = [];
		for (const name of ['a', 'b']) {
			watch(() => {
				log.push(`read ${name}`);
				return { write: () => log.push(`write ${name}`) };
			}, element());
		}
		loadingdone();
		loadingdone();
		expect(log).toEqual([
			'read a',
			'read b',
			'write a',
			'write b',
			'read a',
			'read b',
			'write a',
			'write b'
		]);
	});

	it('leaves a measure out that had all its fonts, until it is unsure again', () => {
		let loadingdone = () => {};
		const fonts = {
			addEventListener: (_type: string, listener: () => void) => (loadingdone = listener)
		} as unknown as FontFaceSet;
		const { watch } = createPass(Observer, fonts);
		const [a, b] = [element(), element()];
		let loaded = true;
		const runs = { sure: 0, open: 0 };
		watch(() => (runs.sure++, { settled: loaded }), a);
		watch(() => void runs.open++, b);
		FakeObserver.last.deliver(a, b);
		loadingdone();
		expect(runs).toEqual({ sure: 1, open: 2 });
		// Its box resized into a text that needs a face still to come.
		loaded = false;
		FakeObserver.last.deliver(a);
		loadingdone();
		expect(runs).toEqual({ sure: 3, open: 3 });
	});

	// Chromium and Gecko fire `loadingdone` and then resolve `ready`.
	it('runs once for fonts that say so twice', async () => {
		let loadingdone = () => {};
		let arrive = () => {};
		const fonts = {
			addEventListener: (_type: string, listener: () => void) => (loadingdone = listener),
			status: 'loading',
			ready: new Promise<void>((done) => (arrive = done))
		};
		const { watch } = createPass(Observer, fonts as unknown as FontFaceSet);
		const a = element();
		let runs = 0;
		watch(() => void runs++, a);
		FakeObserver.last.deliver(a);
		fonts.status = 'loaded';
		loadingdone();
		arrive();
		await settled();
		expect(runs).toBe(2);
	});

	// WebKit fires no `loadingdone`.
	it('runs every measure once more when the fonts a pass ran without are ready', async () => {
		let arrive = () => {};
		const fonts = {
			addEventListener: () => {},
			status: 'loading',
			ready: new Promise<void>((done) => (arrive = done))
		};
		const { watch } = createPass(Observer, fonts as unknown as FontFaceSet);
		const [a, b] = [element(), element()];
		let runs = 0;
		watch(() => void runs++, a);
		watch(() => void runs++, b);
		FakeObserver.last.deliver(a);
		FakeObserver.last.deliver(b);
		expect(runs).toBe(2);
		fonts.status = 'loaded';
		arrive();
		await settled();
		expect(runs).toBe(4);
		FakeObserver.last.deliver(a);
		await settled();
		expect(runs).toBe(5);
	});
});
