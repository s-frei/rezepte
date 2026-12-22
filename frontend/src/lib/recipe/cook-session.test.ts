import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CookSession } from './cook-session.svelte';

/** `sessionStorage` as far as the session reads it: entries are its own keys. */
function storage(): Storage {
	const at = Object.create({
		getItem: (key: string) => at[key] ?? null,
		setItem: (key: string, value: string) => void (at[key] = value),
		removeItem: (key: string) => void delete at[key]
	});
	return at;
}

beforeEach(() => vi.stubGlobal('sessionStorage', storage()));
afterEach(() => vi.unstubAllGlobals());

describe('CookSession', () => {
	it('writes nothing for a value it already holds, or a key it does not', () => {
		const session = new CookSession();
		const setItem = vi.spyOn(Object.getPrototypeOf(sessionStorage), 'setItem');
		const removeItem = vi.spyOn(Object.getPrototypeOf(sessionStorage), 'removeItem');
		session.restart('dough', 'tart');
		session.dropLapsed('dough', 'tart', 1);
		session.setFinished('tart', false);
		expect(removeItem).not.toHaveBeenCalled();
		session.setStep('dough', 2);
		session.setStep('dough', 2);
		expect(setItem).toHaveBeenCalledTimes(1);
		session.setStep('dough', 3);
		expect(setItem).toHaveBeenCalledTimes(2);
		expect(new CookSession().step('dough')).toBe(3);
	});

	it('keeps each value over a reload, under the cook prefix', () => {
		const before = new CookSession();
		expect(before.step('dough')).toBeNull();
		before.setStep('dough', 3);
		before.setStep('tart', -1);
		before.setDone('custard', 'tart');
		before.setAmount('dough', 'tart', 2.5, 1);

		const after = new CookSession();
		expect(after.step('dough')).toBe(3);
		expect(after.step('tart')).toBe(-1);
		expect([after.done('custard', 'tart'), after.done('dough', 'tart')]).toEqual([true, false]);
		expect(after.amount('dough', 'tart', 1)).toBe(2.5);
		expect(after.amount('dough', 'pie', 1)).toBeNull();
		expect(Object.keys(sessionStorage).every((key) => key.startsWith('rezepte:cook-'))).toBe(true);
	});

	it('goes back to the need by dropping the amount', () => {
		const session = new CookSession();
		session.setAmount('dough', 'tart', 2, 1);
		session.setAmount('dough', 'tart', null, 1);
		expect(session.amount('dough', 'tart', 1)).toBeNull();
		expect(Object.keys(sessionStorage)).toEqual([]);
	});

	it('starts over in one holder, and puts back what went', () => {
		const session = new CookSession();
		session.setStep('dough', 1, 'tart');
		session.setDone('dough', 'tart');
		session.setAmount('custard', 'tart', 2, 1);
		session.setStep('dough', 3, 'pizza');
		const undo = session.startOver(['dough', 'custard'], 'tart');
		expect([
			session.step('dough', 'tart'),
			session.done('dough', 'tart'),
			session.amount('custard', 'tart', 1),
			session.step('dough', 'pizza')
		]).toEqual([null, false, null, 3]);
		undo();
		expect([
			session.step('dough', 'tart'),
			session.done('dough', 'tart'),
			session.amount('custard', 'tart', 1),
			session.done('custard', 'tart')
		]).toEqual([1, true, 2, false]);
	});

	it('keeps progress made since the start over', () => {
		const session = new CookSession();
		session.setStep('dough', 1, 'tart');
		session.setDone('dough', 'tart');
		const undo = session.startOver(['dough'], 'tart');
		session.setStep('dough', 2, 'tart');
		undo();
		expect([session.step('dough', 'tart'), session.done('dough', 'tart')]).toEqual([2, true]);
	});

	it('forgets one recipe and no other', () => {
		const session = new CookSession();
		session.setStep('dough', 1);
		session.setDone('dough', 'tart');
		session.setDone('yeast', 'dough');
		session.setAmount('dough', 'tart', 2, 1);
		session.setStep('dough2', 4);
		session.clear('dough');
		expect(session.step('dough2')).toBe(4);
		expect(Object.keys(sessionStorage)).toHaveLength(1);
	});

	it('forgets everything on sign-out', () => {
		const session = new CookSession();
		session.setStep('dough', 1);
		session.setAmount('dough', 'tart', 2, 1);
		session.clearAll();
		expect([session.step('dough'), session.amount('dough', 'tart', 1)]).toEqual([null, null]);
		expect(Object.keys(sessionStorage)).toEqual([]);
	});

	it('starts a recipe over but keeps its changed amount', () => {
		const session = new CookSession();
		for (const holder of ['tart', 'pizza']) {
			session.setStep('dough', 1, holder);
			session.setDone('dough', holder);
		}
		session.setAmount('dough', 'tart', 2, 1);
		session.restart('dough', 'tart');
		expect([session.step('dough', 'tart'), session.done('dough', 'tart')]).toEqual([null, false]);
		expect([session.step('dough', 'pizza'), session.done('dough', 'pizza')]).toEqual([1, true]);
		expect(session.amount('dough', 'tart', 1)).toBe(2);
	});

	it('keeps an amount only for the need it was set against', () => {
		const session = new CookSession();
		session.setAmount('dough', 'tart', 2, 1);
		expect(session.amount('dough', 'tart', 4)).toBeNull();
		session.dropLapsed('dough', 'tart', 1);
		expect(session.amount('dough', 'tart', 1)).toBe(2);
		session.dropLapsed('dough', 'tart', 4);
		expect(session.amount('dough', 'tart', 1)).toBeNull();
	});

	it('keeps a recipe apart per holder and on its own', () => {
		const session = new CookSession();
		session.setStep('dough', 3, 'tart');
		session.setStep('dough', 1);
		expect(['tart', 'pizza', ''].map((holder) => session.step('dough', holder))).toEqual([
			3,
			null,
			1
		]);
	});

	it('works without storage', () => {
		vi.stubGlobal('sessionStorage', undefined);
		const session = new CookSession();
		session.setStep('dough', 2);
		expect(session.step('dough')).toBe(2);
	});
});
