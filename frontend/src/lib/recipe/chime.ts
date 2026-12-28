/** A ringing timer gives up after this long; the dock still shows it. */
export const CHIME_LIMIT_MS = 120_000;
const REPEAT_MS = 2000;

let ctx: AudioContext | null = null;
let repeat: ReturnType<typeof setInterval> | null = null;
let stopAt: ReturnType<typeof setTimeout> | null = null;

function context(): AudioContext | null {
	if (!ctx && typeof AudioContext !== 'undefined') {
		try {
			ctx = new AudioContext();
		} catch {
			return null;
		}
	}
	return ctx;
}

/** Whether a timer runs or rings: only then is the audio output kept open. */
let needed = false;
let preparing = false;

/**
 * Builds the shared context in a quiet moment, ahead of the tap that needs
 * it: building opens the audio output, which held the first timer's tap for
 * 160 to 730 ms. Any browser allows that outside a gesture, where the context
 * comes up suspended; only waking it takes the gesture (`unlockAudio`).
 */
export function prepareAudio(): void {
	if (ctx || preparing) {
		return;
	}
	preparing = true;
	const build = () => {
		// A page that was tapped before gets one that starts by itself.
		if (context() && !needed) {
			needAudio(false);
		}
	};
	if (typeof requestIdleCallback === 'function') {
		requestIdleCallback(build, { timeout: 2000 });
	} else {
		setTimeout(build, 300);
	}
}

/** Wakes the shared context, or builds it; browsers only allow that inside a gesture. */
export function unlockAudio(): void {
	const c = context();
	// Suspended, or interrupted by iOS while the page was away.
	if (c && c.state !== 'running' && c.state !== 'closed') {
		void c.resume().catch(() => {});
	}
}

/**
 * With no timer running or ringing the output is closed, and the next one
 * opens it again: also one resumed in another tab, whose tap this tab never
 * sees. Where the browser wants a gesture first, `unlockAudio` brings it.
 */
export function needAudio(on: boolean): void {
	needed = on;
	// Whatever its state says: a new context may be about to start, and one
	// just suspended may still say it runs.
	if (ctx && ctx.state !== 'closed') {
		void (on ? ctx.resume() : ctx.suspend()).catch(() => {});
	}
}

function tone(c: AudioContext, freq: number, at: number): void {
	const osc = c.createOscillator();
	const gain = c.createGain();
	osc.type = 'sine';
	osc.frequency.value = freq;
	gain.gain.setValueAtTime(0.0001, at);
	gain.gain.linearRampToValueAtTime(0.25, at + 0.02);
	gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
	osc.connect(gain);
	gain.connect(c.destination);
	osc.start(at);
	osc.stop(at + 0.45);
}

function ring(): void {
	const c = context();
	// A suspended context's clock stands still, so tones queued now would all
	// play at once on the first tap. Skip them; the vibration still goes out.
	if (c?.state === 'running') {
		try {
			tone(c, 880, c.currentTime);
			tone(c, 660, c.currentTime + 0.25);
		} catch {
			// A context the browser refuses to play stays silent; the dock still rings.
		}
	}
	navigator.vibrate?.([200, 100, 200]);
}

/** Idempotent: two short tones every 2 s until stopChime or CHIME_LIMIT_MS. */
export function startChime(): void {
	if (repeat !== null) {
		return;
	}
	ring();
	repeat = setInterval(ring, REPEAT_MS);
	stopAt = setTimeout(stopChime, CHIME_LIMIT_MS);
}

export function stopChime(): void {
	if (repeat !== null) {
		clearInterval(repeat);
		repeat = null;
	}
	if (stopAt !== null) {
		clearTimeout(stopAt);
		stopAt = null;
	}
}
