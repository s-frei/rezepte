import { ApiError } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import { check } from '#lib/validation/check.js';
import { rules } from '#lib/validation/fields.js';
import {
	isGeneric,
	hasCode,
	refusalSentence,
	serverProblems
} from '#lib/validation/server-errors.js';
import type { ErrorCode } from '#lib/api/limits.gen.js';
import type { Problem } from '#lib/validation/rule.js';

/**
 * The mail settings' own words for a refusal, by the field the API names
 * and the code it gives; any other code at a field says what that code says.
 */
const FIELD_PROBLEMS: Record<string, Partial<Record<ErrorCode, () => string>>> = {
	to: { not_email: () => m.settings_profile_email_invalid() },
	host: { required: () => m.settings_mail_host_invalid() },
	port: {
		below_min: () => m.settings_mail_field_port_invalid(),
		above_max: () => m.settings_mail_field_port_invalid(),
		not_number: () => m.settings_mail_field_port_invalid()
	},
	security: { needs_tls: () => m.settings_mail_security_invalid() },
	from: {
		required: () => m.settings_mail_from_invalid(),
		not_email: () => m.settings_mail_from_invalid()
	},
	password: { required: () => m.settings_mail_password_required() }
};

/**
 * What the owner reads under the test row when a test or a save fails: the
 * mail server's own reply for a refused delivery (502), since that is what
 * there is to fix, and catalog copy by the refusal's code for everything
 * else. A 422 names its field as `body.<field>` on a save and
 * `body.config.<field>` on a test; a bad recipient comes before the settings.
 */
export function mailProblem(error: unknown, fallback: string): string {
	if (!(error instanceof ApiError)) return fallback;
	if (error.status === 502) return error.message;
	if (error.status !== 422) return fallback;
	const errors = error.errors.toSorted(
		(a, b) => Number(b.location === 'body.to') - Number(a.location === 'body.to')
	);
	for (const e of errors) {
		const field = e.location.split('.').at(-1) ?? '';
		if (!(field in FIELD_PROBLEMS)) continue;
		const own = FIELD_PROBLEMS[field][e.code as ErrorCode]?.();
		// A code with no meaning of its own leaves it to the summary below.
		const text = own ?? (isGeneric(e.code) ? null : refusalSentence(e));
		if (text) return text;
	}
	return m.settings_mail_config_invalid();
}

export type MailField = 'from' | 'host' | 'port' | 'password';

/** The from address: an email address, the server's own example as the fix. */
export function fromProblem(value: string): Problem | null {
	const p = check(value.trim(), rules.mail.from);
	return p && { ...p, how: m.settings_mail_from_invalid() };
}

export function hostProblem(value: string): Problem | null {
	const p = check(value.trim(), rules.mail.host);
	return p && { ...p, how: m.settings_mail_host_invalid() };
}

/** A port is a whole number in its range; the bounds read better unformatted. */
export function portProblem(value: string): Problem | null {
	const p = check(value.trim(), rules.mail.port);
	return (
		p && {
			...p,
			why: p.kind === 'required' ? undefined : m.settings_mail_field_port_invalid(),
			how: m.settings_mail_field_port_how()
		}
	);
}

/**
 * The settings a refused save names, each on its field (`body.<field>` on a
 * save), by the code the refusal carries; what names no field (security,
 * or nothing) stays for the box under the test row, through `mailProblem`.
 * `values` are what was sent.
 */
export function mailFieldProblems(
	error: unknown,
	values: { from: string; host: string; port: string }
): Partial<Record<MailField, Problem>> {
	if (!(error instanceof ApiError) || error.status !== 422) return {};
	const out = serverProblems<MailField>(
		error.errors,
		(path) => (['from', 'host', 'port', 'password'].includes(path) ? (path as MailField) : null),
		rules.mail,
		{ from: values.from.trim(), host: values.host.trim(), port: values.port.trim() }
	);
	if (out.from) {
		// An address that looks like one here was refused all the same.
		out.from =
			check(values.from.trim(), rules.mail.from) === null
				? {
						...out.from,
						kind: 'app',
						why: m.settings_mail_from_refused(),
						how: m.settings_mail_from_refused_how()
					}
				: { ...out.from, how: m.settings_mail_from_invalid() };
	}
	// Each field's own words go with the refusals they describe; any other
	// code keeps what it says itself.
	if (out.host?.kind === 'required')
		out.host = { ...out.host, how: m.settings_mail_host_invalid() };
	if (out.port && ['belowMin', 'aboveMax', 'notNumber', 'required'].includes(out.port.kind)) {
		out.port = {
			...out.port,
			why: m.settings_mail_field_port_invalid(),
			how: m.settings_mail_field_port_how()
		};
	}
	if (hasCode(out.password, 'required')) {
		out.password = {
			kind: 'required',
			severity: 'error',
			why: m.settings_mail_password_required(),
			how: m.settings_mail_password_required_how()
		};
	}
	return out;
}
