import { render } from 'svelte/server';
import { expect, it, vi } from 'vitest';
import { operationCount } from '#lib/api/limits.gen.js';
import ApiAccessCard from './ApiAccessCard.svelte';

it('shows how many endpoints the API has without asking the instance', () => {
	const fetched = vi.fn();
	vi.stubGlobal('fetch', fetched);
	const { body } = render(ApiAccessCard, { props: { isAdmin: false } });
	vi.unstubAllGlobals();
	expect(body).toContain(`${operationCount} endpoints`);
	expect(fetched).not.toHaveBeenCalled();
});
