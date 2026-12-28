/**
 * As long as later reads wait for one on its way: a connection that died
 * silently can leave it open for minutes.
 */
export const READ_LIMIT_MS = 10_000;

/**
 * Settles like `read`, or after `READ_LIMIT_MS` without it. The read runs on:
 * an answer that is only slow still counts.
 */
export function withinLimit(read: Promise<void>): Promise<void> {
	let limit: ReturnType<typeof setTimeout>;
	return Promise.race([
		read,
		new Promise<void>((done) => (limit = setTimeout(done, READ_LIMIT_MS)))
	]).finally(() => clearTimeout(limit));
}

/** Settles like p, or rejects with the abort reason once signal aborts. */
export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		if (signal.aborted) return onAbort();
		signal.addEventListener('abort', onAbort, { once: true });
		p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
}
