import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import {
	collectionPolicyCopy,
	failureHint,
	lockNotice,
	policyHint,
	recipePolicyCopy,
	refusalOr
} from './access';

// Pinned to English, the same mock shape form.test.ts uses, so the expected
// sentences do not depend on the locale the test run happens to resolve.
vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => 'en',
	experimentalStaticLocale: undefined
}));

const base = {
	locked: true,
	createdBy: {
		id: 'a',
		username: 'anna',
		displayName: 'Anna',
		color: 'amber' as const,
		avatarId: null
	}
};

describe('lockNotice', () => {
	it('is null for an open recipe', () => {
		expect(lockNotice({ ...base, locked: false }, 'b', recipePolicyCopy())).toBeNull();
	});
	it('names the author for everyone else', () => {
		expect(lockNotice(base, 'b', recipePolicyCopy())).toBe(
			'Only Anna and admins can edit this recipe.'
		);
	});
	it('addresses the author directly', () => {
		expect(lockNotice(base, 'a', recipePolicyCopy())).toBe(
			'Only you and admins can edit this recipe.'
		);
	});
});

describe('collectionPolicyCopy', () => {
	it('words the lock sentence for a collection', () => {
		const copy = collectionPolicyCopy();
		expect(lockNotice(base, 'a', copy)).toBe('Only you and admins can edit this collection.');
		expect(lockNotice(base, 'b', copy)).toBe('Only Anna and admins can edit this collection.');
	});
});

describe('policyHint', () => {
	const author = { isAuthor: true, name: 'Anna' };
	const other = { isAuthor: false, name: 'Anna' };

	it('reads the instance-wide state for Default', () => {
		expect(policyHint('default', false, other)).toBe(
			'Follows the general setting: right now everyone may edit.'
		);
		expect(policyHint('default', true, author)).toBe(
			'Follows the general setting: right now only you and admins may edit.'
		);
		expect(policyHint('default', true, other)).toBe(
			'Follows the general setting: right now only Anna and admins may edit.'
		);
	});
	it('says only that Default follows the general setting while its state is unknown', () => {
		expect(policyHint('default', null, other)).toBe('Follows the general setting.');
	});
	it('addresses the author and names them to everyone else', () => {
		expect(policyHint('open', false, author)).toBe(
			'Everyone may edit. Only you and admins can delete.'
		);
		expect(policyHint('open', false, other)).toBe(
			'Everyone may edit. Only Anna and admins can delete.'
		);
		expect(policyHint('locked', false, author)).toBe('Only you and admins may edit and delete.');
		expect(policyHint('locked', false, other)).toBe('Only Anna and admins may edit and delete.');
	});
});

describe('refusalOr', () => {
	it('names the lost right for a locked recipe, and only for that', () => {
		const refused = (code: string) => new ApiError(403, { errors: [{ location: '', code }] });
		expect(refusalOr(refused('locked'), 'The recipe could not be saved.')).toBe(
			'You can no longer edit this recipe.'
		);
		expect(refusalOr(refused('role_required'), 'The recipe could not be saved.')).toBe(
			'The recipe could not be saved.'
		);
	});
	it('falls back for any other failure', () => {
		expect(refusalOr(new ApiError(500, { title: 'Oops' }), 'The recipe could not be saved.')).toBe(
			'The recipe could not be saved.'
		);
		expect(refusalOr(new TypeError('offline'), 'Cover could not be set.')).toBe(
			'Cover could not be set.'
		);
	});
});

it('failureHint tells a lost network from a server failure and a refusal', () => {
	const network = 'Check your connection, then try again.';
	expect(failureHint(new TypeError('Failed to fetch'))).toBe(network);
	// How an upload tells it.
	expect(failureHint(new ApiError(0, {}))).toBe(network);
	expect(failureHint(new ApiError(502, {}))).toBe('The server had a problem. Try again later.');
	expect(failureHint(new ApiError(403, {}))).toBeUndefined();
});
