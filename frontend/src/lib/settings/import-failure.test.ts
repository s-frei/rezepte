import { expect, test } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import { overwriteGetLocale } from '#lib/paraglide/runtime.js';
import { importFailure } from './import-failure';

overwriteGetLocale(() => 'en');

const refused = (status: number, code: string, limit?: number) =>
	new ApiError(status, { errors: [{ location: 'body', code, limit }] });

test('says what the code of the refusal says', () => {
	expect(importFailure(refused(403, 'role_required'))).toBe(
		m.settings_transfer_import_error_forbidden()
	);
	expect(importFailure(refused(413, 'file_too_large', 2 ** 30))).toBe(
		m.settings_transfer_import_error_too_large()
	);
	expect(importFailure(refused(400, 'unreadable_file'))).toBe(
		m.settings_transfer_import_error_invalid()
	);
	// A recipe in the file the schema refuses, whatever the rule.
	expect(importFailure(refused(422, 'too_long', 200))).toBe(
		m.settings_transfer_import_error_invalid()
	);
});

test('a reverse proxy’s 413 has no body and still reads too large', () => {
	expect(importFailure(new ApiError(413, {}))).toBe(m.settings_transfer_import_error_too_large());
});

test('another refusal is never "the file is invalid"', () => {
	// No words of its own: the general failure.
	expect(importFailure(refused(403, 'origin_not_allowed'))).toBe(
		m.settings_transfer_import_error_failed()
	);
	expect(importFailure(refused(429, 'from_the_future'))).toBe(
		m.settings_transfer_import_error_failed()
	);
	expect(importFailure(new ApiError(500, {}))).toBe(m.settings_transfer_import_error_failed());
	expect(importFailure(new ApiError(0, {}))).toBe(m.settings_transfer_import_error_network());
	expect(importFailure(new TypeError('boom'))).toBe(m.settings_transfer_import_error_failed());
});
