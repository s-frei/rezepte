import type { Problem } from './rule';

/**
 * When a form's problems show. A field over its length shows at once; a
 * format, range or app problem once the field is left with it; a missing
 * value only after a save attempt. From then on a field follows every
 * keystroke, so its bubble leaves exactly when the value passes. A server
 * refusal shows until its field changes.
 */
export class FormValidation<K extends string> {
	#checks: Record<K, () => Problem | null>;
	#left = $state<Partial<Record<K, true>>>({});
	#server = $state<Partial<Record<K, Problem>>>({});
	#submitted = $state(false);

	constructor(checks: Record<K, () => Problem | null>) {
		this.#checks = checks;
	}

	get #keys(): K[] {
		return Object.keys(this.#checks) as K[];
	}

	/** The field changed: a server refusal on it is stale. */
	input(k: K): void {
		delete this.#server[k];
	}

	/** The field was left: a format or range problem in it shows from now on. */
	blur(k: K): void {
		const p = this.#checks[k]();
		if (p && p.kind !== 'required' && p.kind !== 'blank') this.#left[k] = true;
	}

	/** A save attempt: every problem shows; returns the fields that have one, in check order. */
	submit(): K[] {
		this.#submitted = true;
		return this.#keys.filter((k) => this.problem(k)?.severity === 'error');
	}

	/** What the field shows now. */
	problem(k: K): Problem | null {
		const server = this.#server[k];
		if (server) return server;
		const p = this.#checks[k]();
		if (!p || p.kind === 'tooLong' || this.#submitted) return p;
		if (p.kind === 'required' || p.kind === 'blank') return null;
		return this.#left[k] ? p : null;
	}

	/**
	 * Back to a fresh form: nothing left, submitted or refused. A dialog that
	 * keeps one instance calls it each time it opens.
	 */
	reset(): void {
		this.#left = {};
		this.#server = {};
		this.#submitted = false;
	}

	server(problems: Partial<Record<K, Problem>>): void {
		this.#server = problems;
	}

	/** How many errors are on show: the jump bar's count. */
	get open(): number {
		return this.#keys.filter((k) => this.problem(k)?.severity === 'error').length;
	}

	get submitted(): boolean {
		return this.#submitted;
	}
}
