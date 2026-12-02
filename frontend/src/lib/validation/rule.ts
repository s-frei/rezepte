/**
 * One field's constraints, read from the API schema (see `#lib/api/limits.gen.ts`).
 * `required` means "may not be empty": the generator sets it only where the
 * server refuses an empty value, not for every property huma lists as present.
 */
export type Rule = Readonly<{
	required?: boolean;
	integer?: boolean;
	minLength?: number;
	maxLength?: number;
	minimum?: number;
	maximum?: number;
	exclusiveMinimum?: number;
	minItems?: number;
	maxItems?: number;
	uniqueItems?: boolean;
	pattern?: string;
	format?: 'email' | 'uri' | 'date';
	enum?: readonly (string | number)[];
	/**
	 * False for a field sent as typed (a password): its length counts every
	 * character, surrounding spaces included. Every other field is sent
	 * trimmed and counted trimmed (`sentLength`).
	 */
	trim?: false;
}>;

/**
 * `format` is an email address that is not one; a URI or date that does not
 * parse reads as `pattern`, whose copy the field overrides.
 */
export type ProblemKind =
	| 'tooLong'
	| 'tooShort'
	| 'required'
	| 'blank'
	| 'notNumber'
	| 'belowMin'
	| 'aboveMax'
	| 'pattern'
	| 'format'
	| 'tooMany'
	| 'notUnique'
	| 'taken'
	| 'app';

export type Fix = { label: string; apply: () => void };

export type Problem = {
	kind: ProblemKind;
	severity: 'error' | 'info';
	limit?: number;
	actual?: number;
	/** The bound itself is not allowed: `> limit` or `< limit`. */
	exclusive?: true;
	why?: string;
	how?: string;
	fix?: Fix;
	/**
	 * Which rule this is, for code that acts on one: an app rule's name
	 * (`referenceDeleted`), or the server's code for a refusal it sent.
	 */
	code?: string;
};
