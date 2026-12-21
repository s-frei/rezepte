// mockups.json: what an author writes for one issue's mockup artifact.
// The folder lives in the main checkout under docs/superpowers/mockups/<issue>/,
// ignored by git, so a helper worktree going away never takes the sources along.
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { mainCheckout } from '../release/git';

export type Themed = { light?: string; dark?: string };
export type Screen = { title?: string; phone?: Themed; desktop?: Themed; html?: string };
export type Variant = { letter: string; name: string; state?: 'open' | 'chosen' | 'dropped'; reason?: string; round?: number; screens: Screen[] };
export type Mockup = { title: string; text?: string; decide?: string[]; variants: Variant[] };
export type Round = { date: string; changes: string[] };
export type Manifest = { issue: number; title: string; url?: string; rounds?: Round[]; mockups: Mockup[] };

export function mockupsDir(cwd: string, issue: string): string {
	if (!/^\d+$/.test(issue ?? '')) throw new Error('give the issue number, as in: mise run mockups:dev 12');
	return path.join(mainCheckout(cwd), 'docs/superpowers/mockups', issue);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const isTexts = (v: unknown) => Array.isArray(v) && v.every(isText);

// Every problem at once, each naming where it is, so one run fixes the file.
// The shell renders whatever passes here without a second look, so every type
// it relies on is checked.
export function problems(m: unknown): string[] {
	const out: string[] = [];
	const text = (v: unknown, at: string, required: boolean) => {
		if (v === undefined ? required : !isText(v)) out.push(`${at}: ${required ? 'missing or not text' : 'must be text'}`);
	};
	const themed = (v: unknown, at: string) => {
		if (v === undefined) return;
		if (!isObject(v)) return void out.push(`${at}: must be { "light": "file", "dark": "file" }`);
		text(v.light, `${at}.light`, false);
		text(v.dark, `${at}.dark`, false);
	};
	if (!isObject(m)) return ['the file must hold one object'];
	if (!Number.isInteger(m.issue)) out.push('issue: must be the issue number');
	text(m.title, 'title', true);
	text(m.url, 'url', false);
	if (m.rounds !== undefined) {
		if (!Array.isArray(m.rounds)) out.push('rounds: must be a list');
		else
			m.rounds.forEach((r, i) => {
				if (!isObject(r)) return void out.push(`rounds[${i}]: must be { "date": "...", "changes": ["..."] }`);
				text(r.date, `rounds[${i}].date`, true);
				if (!isTexts(r.changes)) out.push(`rounds[${i}].changes: a list of sentences`);
			});
	}
	if (!Array.isArray(m.mockups) || !m.mockups.length) return [...out, 'mockups: needs at least one mockup'];
	m.mockups.forEach((mock, i) => {
		const at = `mockups[${i}]`;
		if (!isObject(mock)) return void out.push(`${at}: must be an object`);
		text(mock.title, `${at}.title`, true);
		text(mock.text, `${at}.text`, false);
		if (mock.decide !== undefined && !isTexts(mock.decide)) out.push(`${at}.decide: a list of sentences`);
		if (!Array.isArray(mock.variants) || !mock.variants.length) return void out.push(`${at}.variants: needs at least one variant`);
		const seen = new Set<unknown>();
		let live = 0;
		let chosen = 0;
		mock.variants.forEach((v, j) => {
			const vat = `${at}.variants[${j}]`;
			if (!isObject(v)) return void out.push(`${vat}: must be an object`);
			if (typeof v.letter !== 'string' || !/^[A-Z]$/.test(v.letter)) out.push(`${vat}.letter: one capital letter, got ${JSON.stringify(v.letter)}`);
			else if (seen.has(v.letter)) out.push(`${vat}.letter: ${v.letter} is used twice; a letter is never given out again`);
			seen.add(v.letter);
			text(v.name, `${vat}.name`, true);
			if (v.state !== undefined && !['open', 'chosen', 'dropped'].includes(v.state as string)) out.push(`${vat}.state: open, chosen or dropped, got ${JSON.stringify(v.state)}`);
			if (v.state === 'dropped') text(v.reason, `${vat}.reason (a dropped variant says why in one sentence)`, true);
			else {
				live++;
				text(v.reason, `${vat}.reason`, false);
			}
			const rounds = Array.isArray(m.rounds) ? m.rounds.length : 0;
			if (v.round !== undefined && !(Number.isInteger(v.round) && (v.round as number) >= 1 && (v.round as number) <= rounds)) out.push(`${vat}.round: the number of the round that last changed it, 1 to ${rounds}`);
			if (v.state === 'chosen') chosen++;
			if (!Array.isArray(v.screens) || !v.screens.length) return void out.push(`${vat}.screens: needs at least one screen`);
			v.screens.forEach((s, k) => {
				const sat = `${vat}.screens[${k}]`;
				if (!isObject(s)) return void out.push(`${sat}: must be an object`);
				text(s.title, `${sat}.title`, false);
				text(s.html, `${sat}.html`, false);
				themed(s.phone, `${sat}.phone`);
				themed(s.desktop, `${sat}.desktop`);
				if (s.html !== undefined && (s.phone !== undefined || s.desktop !== undefined)) out.push(`${sat}: either html or pictures, not both`);
			});
		});
		if (!live) out.push(`${at}: every variant is dropped; a mockup keeps at least one`);
		if (chosen > 1) out.push(`${at}: only one variant can be chosen`);
	});
	return out;
}

export async function load(dir: string): Promise<Manifest> {
	const file = path.join(dir, 'mockups.json');
	if (!existsSync(file)) throw new Error(`${file} is missing; create it with: mise run mockups:new ${path.basename(dir)}`);
	let m: unknown;
	try {
		m = JSON.parse(await Bun.file(file).text());
	} catch (e) {
		throw new Error(`${file}: ${(e as Error).message}`);
	}
	const found = problems(m);
	if (found.length) throw new Error(`${file}:\n  ${found.join('\n  ')}`);
	return m as Manifest;
}

// A file named in the manifest, or null when it is not there (yet), is a
// folder, or points outside the mockup folder. A missing picture is a
// placeholder, not an error: a new folder builds at once and shows what is
// still owed.
export function sourceFile(dir: string, name: string | undefined): string | null {
	if (!name) return null;
	const file = path.resolve(dir, name);
	return file.startsWith(dir + path.sep) && existsSync(file) && statSync(file).isFile() ? file : null;
}
