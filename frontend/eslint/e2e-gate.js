// Local ESLint rules for the e2e suite: no test may depend on how fast the
// machine is, on what another test made, or pass on a name the app never shows.
// They read the sources alone, inside `lint`, so load cannot turn them red. No
// hit is tolerated in a suppressions list; scripts/e2e-gate.test.ts guards that
// and the disable comments. See docs/memory/content/conventions/e2e-tests.mdx.
import { readFileSync } from 'node:fs';

/** The slow things the app does, each named once in e2e/helpers.ts. */
const BUDGETS = new Set(['OCR', 'MAIL', 'TOAST', 'DRAW', 'SIGN_IN_BUDGET']);

/** The helpers in e2e/helpers.ts that may hold what every test is refused. */
const HOMES = {
	'no-frames': ['frames', 'installUntil'],
	'no-stopwatch': ['installUntil'],
	'no-skip': ['requireService']
};

const SLEEP =
	'Never sleep: wait web-first for the state, hold a stub on a promise the test releases, or drive page.clock.';
const FRAMES =
	'Never wait on or count frames: assert the settled state web-first, or drive getAnimations().';
const STOPWATCH =
	'Never measure or poll real time, it measures the machine: drive page.clock instead.';
const BUDGET = `A budget is the config's, or one the gate knows (${[...BUDGETS].join(', ')}): split a test that needs more.`;
const SKIP =
	'A test runs or is rebuilt: pick projects by tag; never skip, expect a failure or retry.';
const TO_PASS =
	'toPass hides a race unless what it asks only ever goes from false to true: use a web-first assertion, or say in a disable comment why it is one-way.';

const OWN_TEST =
	"Import test and expect from './helpers': its test signs each page in as an account of its own.";
const OWN_ACCOUNT =
	"The page is signed in as `me`, the test's own account. More people: `signedInAs` or `signInAs` with a `createUser(owner)`. Only a test of what the owner alone may do says test.use({ account: 'owner' }).";
const EXACT =
	"Matches inside any name another test made ('Done' finds 'Undone ...'): add exact: true, or start the RegExp with ^.";

const WHOLE_NAME =
	'Nothing here shows this is a whole name, and an exact part of one is never found: write the whole message, look the same name up where it shows, or use an anchored RegExp.';

const LOOKUP = /^getBy(?:Role|Text|Label|Placeholder|Title|AltText)$/;
/** Roles the app names itself. Every other one can carry a recipe, a person or a list. */
const APP_NAMED = new Set(
	'alertdialog banner combobox dialog listbox main menu menuitem navigation progressbar radio radiogroup search slider switch tab textbox'.split(
		' '
	)
);
/** The whole page or its main, where other tests' cards stand; a dialog or a card holds the test's own. */
const isWide = (n) =>
	/page$/i.test(nameOf(n)) ||
	(nameOf(n.callee) === 'getByRole' && n.arguments[0]?.value === 'main');
/** Every alternative of the RegExp starts with ^. */
const anchored = (pattern) => {
	let flat = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
	while (flat !== (flat = flat.replace(/\([^()]*\)/g, 'x')));
	return flat.split('|').every((one) => one.startsWith('^'));
};
/** Written out in the test. A name put together from a variable carries that test's token. */
const loose = (n) => {
	if (n.type === 'ConditionalExpression') return loose(n.consequent) || loose(n.alternate);
	if (n.regex) return !anchored(n.regex.pattern);
	return (
		typeof n.value === 'string' || (n.type === 'TemplateLiteral' && n.expressions.length === 0)
	);
};

/**
 * Every message of both catalogs as a RegExp, a placeholder standing for anything.
 * ponytail: ESLint's cache does not see a catalog change, so a reworded message
 * shows with the spec's next edit or on GitHub, which lints without a cache.
 */
const MESSAGES = ['en', 'de']
	.flatMap((lang) =>
		Object.values(
			JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), 'utf8'))
		)
	)
	.filter((message) => /\p{L}/u.test(message.replace(/\{\w+\}/g, '')))
	.map((message) => {
		const parts = message
			.split(/\{\w+\}/)
			.map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'));
		return new RegExp(`^${parts.join('.+')}$`, 's');
	});

const FUNCTION = /Function/;
const CLOCK = /^(?:Date\.now\(\)|performance\.now\(\)|new Date\(\)(?:\.getTime\(\))?)$/;
// What a variable that holds an instant starts from: a read here or in the page.
const INSTANT =
	/^(?:await\s+[\w.]+\.evaluate\(\s*\(\)\s*=>\s*)?(?:Date\.now\(\)|performance\.now\(\)|new Date\(\))/;

function* ancestors(of) {
	for (let n = of.parent; n; n = n.parent) yield n;
}
const nameOf = (n) => n?.property?.name ?? n?.name;
/** `setTimeout` and `window.setTimeout`, not `test.setTimeout`. */
const isGlobal = (n, what) =>
	nameOf(n) === what &&
	(n.type === 'Identifier' || /^(?:window|globalThis|self)$/.test(n.object?.name ?? ''));
/** Absent, by `toHaveCount(0)`, `toBeHidden()` or the `not` of a check that it shows. */
const deniedBy = (sc, expectCall) => {
	const not = nameOf(expectCall.parent) === 'not';
	const matcher = not ? expectCall.parent.parent : expectCall.parent;
	const what = nameOf(matcher);
	return not
		? /^toBe(?:Visible|Attached|InViewport)$/.test(what)
		: what === 'toBeHidden' ||
				(what === 'toHaveCount' && sc.getText(matcher.parent.arguments?.[0]) === '0');
};
/** Every way from this lookup, also through a variable or a helper, ends in "is absent". */
const onlyDenied = (sc, n, seen = new Set()) => {
	for (const a of ancestors(n)) {
		if (a.type === 'CallExpression' && nameOf(a.callee) === 'expect') return deniedBy(sc, a);
		if (a.type === 'VariableDeclarator') {
			if (seen.has(a)) return true;
			seen.add(a);
			const [variable] = sc.getDeclaredVariables(a);
			const uses = variable?.references.filter((r) => r.identifier !== a.id) ?? [];
			return uses.length > 0 && uses.every((r) => onlyDenied(sc, r.identifier, seen));
		}
		if (/Statement$/.test(a.type) && a.type !== 'ReturnStatement' && a.type !== 'BlockStatement')
			return false;
	}
	return false;
};
const functionName = (fn) => fn.id?.name ?? fn.parent?.id?.name;
/** The function around it replaces `what` itself: a stub, not a wait. */
const stubs = (sc, n, what) => {
	const fn = [...ancestors(n)].find((a) => FUNCTION.test(a.type));
	return !!fn && new RegExp(`\\.${what}\\s*=[^=>]`).test(sc.getText(fn));
};

const rules = {
	'no-sleep': ({ sc, report }) => ({
		CallExpression(n) {
			const { callee } = n;
			if (nameOf(callee) === 'waitForTimeout') return report(n, SLEEP);
			if (/^(?:Bun\.sleep|scheduler\.wait)/.test(sc.getText(callee))) return report(n, SLEEP);
			if (isGlobal(callee, 'setInterval')) return report(n, SLEEP);
			if (!isGlobal(callee, 'setTimeout')) return;
			// Without a delay it only queues a task, unless a promise waits for it.
			const delay = n.arguments[1];
			const waits = [...ancestors(n)].some(
				(a) => a.type === 'NewExpression' && a.callee.name === 'Promise'
			);
			if (waits || (delay && delay.value !== 0)) report(n, SLEEP);
		},
		// Passed on or renamed: promisify(setTimeout), const later = setTimeout.
		':matches(CallExpression > .arguments, VariableDeclarator > .init)[name=/^set(Timeout|Interval)$/]'(
			n
		) {
			report(n, SLEEP);
		},
		'ImportDeclaration[source.value=/timers/]'(n) {
			report(n, SLEEP);
		}
	}),
	'no-frames': ({ sc, report }) => {
		const look = (n) => {
			const { parent } = n;
			// The member expression around a name reports for it.
			if (parent.type === 'MemberExpression' && parent.property === n) return;
			if (parent.type === 'AssignmentExpression' && parent.left === n) return;
			const used = parent.callee === n || parent.arguments?.includes(n);
			if (used || !stubs(sc, n, nameOf(n))) report(n, FRAMES);
		};
		return {
			'Identifier[name=/^request(AnimationFrame|IdleCallback)$/]': look,
			'MemberExpression[property.name=/^request(AnimationFrame|IdleCallback)$/]': look
		};
	},
	'no-stopwatch': ({ sc, report }) => {
		const clock = (n) => CLOCK.test(sc.getText(n));
		const instant = (n) => {
			if (clock(n)) return true;
			if (n.type !== 'Identifier') return false;
			for (let scope = sc.getScope(n); scope; scope = scope.upper) {
				const def = scope.set.get(n.name)?.defs[0]?.node;
				if (def) return !!def.init && INSTANT.test(sc.getText(def.init));
			}
			return false;
		};
		/** A read of now, also with a span added to it. */
		const reads = (n) =>
			clock(n) || (n.type === 'BinaryExpression' && (reads(n.left) || reads(n.right)));
		return {
			"MemberExpression[object.name='performance'][property.name='now']"(n) {
				if (n.parent.type === 'AssignmentExpression' && n.parent.left === n) return;
				if (!stubs(sc, n, 'now')) report(n, STOPWATCH);
			},
			// A date built for a fixture passes; an elapsed span or a deadline does not.
			BinaryExpression(n) {
				const span = n.operator === '-' && instant(n.left) && instant(n.right);
				const deadline = /^[<>]=?$/.test(n.operator) && (reads(n.left) || reads(n.right));
				if (span || deadline) report(n, STOPWATCH);
			}
		};
	},
	budgets: ({ sc, report }) => ({
		"Property[key.name='timeout']"(n) {
			// `3 * OCR` says what is slow as well as `OCR` does.
			const names = sc.getText(n.value).match(/[A-Za-z_$][\w$.]*/g) ?? [];
			if (!names.length || !names.every((name) => BUDGETS.has(name))) report(n, BUDGET);
		},
		'CallExpression[callee.type="MemberExpression"]'(n) {
			const what = nameOf(n.callee);
			if (
				/^setDefault(?:Navigation)?Timeout$/.test(what) ||
				(what === 'setTimeout' && !isGlobal(n.callee, what)) ||
				(what === 'slow' && /^test(?:Info)?$/.test(n.callee.object.name))
			)
				report(n, BUDGET);
		}
	}),
	'no-skip': ({ sc, report }) => ({
		'MemberExpression[property.name=/^(skip|fixme|fail|only)$/]'(n) {
			if (!/^test(?:Info)?(?:\.\w+)*$/.test(sc.getText(n.object))) return;
			const args = (n.parent.callee === n && n.parent.arguments) || [];
			// test.skip(condition, why) is the one form that says when.
			const conditional =
				nameOf(n) === 'skip' &&
				args.length === 2 &&
				!/Literal/.test(args[0].type) &&
				!FUNCTION.test(args[1].type);
			if (!conditional) report(n, SKIP);
		},
		"Property[key.name='retries']"(n) {
			report(n, SKIP);
		}
	}),
	'to-pass': ({ report }) => ({
		"MemberExpression[property.name='toPass']"(n) {
			report(n.property, TO_PASS);
		}
	}),
	'own-test': ({ report }) => ({
		"ImportDeclaration[source.value='@playwright/test'] > ImportSpecifier[imported.name=/^(test|expect)$/]"(
			n
		) {
			report(n, OWN_TEST);
		}
	}),
	'own-account': ({ report }) => ({
		// The shared accounts by name, wherever they are passed or typed.
		'CallExpression > Literal[value=/^(admin|demo)(1234)?$/]'(n) {
			report(n, OWN_ACCOUNT);
		},
		'Property[key.name=/^(username|password)$/] > Literal[value=/^(admin|demo)(1234)?$/]'(n) {
			report(n, OWN_ACCOUNT);
		}
	}),
	'exact-name': ({ sc, report }) => ({
		'CallExpression[callee.type="MemberExpression"]'(n) {
			const what = nameOf(n.callee);
			if (!LOOKUP.test(what) || !isWide(n.callee.object)) return;
			const [first, options] = n.arguments;
			const role = what === 'getByRole';
			if (role && APP_NAMED.has(first?.value)) return;
			const option = (key) => options?.properties?.find((p) => p.key?.name === key);
			const name = role ? option('name')?.value : first;
			if (!name || option('exact')?.value.value === true || !loose(name)) return;
			// --fix adds the flag; whether the name was whole, the test then says.
			const fix = (fixer) => {
				if (name.regex || option('exact')) return null;
				if (role) return fixer.insertTextAfter(option('name'), ', exact: true');
				if (options) return fixer.insertTextBefore(options.properties[0], 'exact: true, ');
				return fixer.insertTextAfter(sc.getLastToken(n, 1), ', { exact: true }');
			};
			report(name, EXACT, fix);
		}
	}),
	'whole-name': ({ sc, report }) => {
		const shown = new Set();
		const denied = [];
		return {
			':matches(Literal, TemplateLiteral[expressions.length=0])'(n) {
				const text = n.type === 'Literal' ? n.value : n.quasis[0].value.cooked;
				if (typeof text !== 'string') return;
				const property = n.parent.type === 'Property' ? n.parent : undefined;
				const call = property ? property.parent.parent : n.parent;
				const options = call.arguments?.[1]?.properties ?? [];
				const exact = options.some((p) => p.key?.name === 'exact' && p.value.value === true);
				if (!(exact && LOOKUP.test(nameOf(call.callee)) && onlyDenied(sc, call))) shown.add(text);
				else if (!(nameOf(call.callee) === 'getByRole' && call.arguments[0] === n))
					denied.push([n, text]);
			},
			'Program:exit'() {
				for (const [n, text] of denied)
					if (!shown.has(text) && !MESSAGES.some((message) => message.test(text)))
						report(n, WHOLE_NAME);
			}
		};
	}
};

export default {
	rules: Object.fromEntries(
		Object.entries(rules).map(([id, visitors]) => [
			id,
			{
				meta: { type: 'problem', fixable: 'code', schema: [], messages: { m: '{{ msg }}' } },
				create(context) {
					const helpers = /(?:^|[\\/])e2e[\\/]helpers\.ts$/.test(context.filename);
					const home = (n) =>
						helpers &&
						[...ancestors(n)].some(
							(a) => FUNCTION.test(a.type) && HOMES[id]?.includes(functionName(a))
						);
					return visitors({
						sc: context.sourceCode,
						report: (n, msg, fix) => {
							if (!home(n)) context.report({ node: n, messageId: 'm', data: { msg }, fix });
						}
					});
				}
			}
		])
	)
};
