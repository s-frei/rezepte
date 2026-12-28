import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const api = vi.fn();
vi.mock('./client', () => ({ api: (...args: unknown[]) => api(...args) }));

describe('recentSettings', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		api.mockReset().mockImplementation(() => Promise.resolve({ publicShares: true }));
	});
	afterEach(() => vi.useRealTimers());

	test('twenty recipes loaded in a row ask for the settings once', async () => {
		const { recentSettings } = await import('./settings');
		const answers = await Promise.all(Array.from({ length: 20 }, () => recentSettings()));
		expect(api).toHaveBeenCalledTimes(1);
		expect(answers.every((answer) => answer === answers[0])).toBe(true);
	});

	test('asks again after a minute', async () => {
		const { recentSettings } = await import('./settings');
		await recentSettings();
		vi.advanceTimersByTime(60_001);
		await recentSettings();
		expect(api).toHaveBeenCalledTimes(2);
	});

	test('asks again after a save', async () => {
		const { recentSettings, updateSettings } = await import('./settings');
		await recentSettings();
		await updateSettings({ publicShares: false });
		await recentSettings();
		expect(api).toHaveBeenCalledTimes(3);
	});

	test('does not keep an answer read while a save was on its way', async () => {
		const { recentSettings, updateSettings } = await import('./settings');
		let saved!: (settings: unknown) => void;
		api.mockImplementationOnce(() => new Promise((resolve) => (saved = resolve)));
		const save = updateSettings({ publicShares: false });
		await expect(recentSettings()).resolves.toEqual({ publicShares: true });
		api.mockImplementation(() => Promise.resolve({ publicShares: false }));
		saved({ publicShares: false });
		await save;
		await expect(recentSettings()).resolves.toEqual({ publicShares: false });
	});

	test('does not keep an answer that failed', async () => {
		const { recentSettings } = await import('./settings');
		api.mockImplementationOnce(() => Promise.reject(new Error('offline')));
		await expect(recentSettings()).rejects.toThrow('offline');
		await expect(recentSettings()).resolves.toEqual({ publicShares: true });
	});

	test('getSettings always asks', async () => {
		const { getSettings } = await import('./settings');
		await getSettings();
		await getSettings();
		expect(api).toHaveBeenCalledTimes(2);
	});
});
