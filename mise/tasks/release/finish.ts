#!/usr/bin/env bun
//MISE description="Finish a release, run twice: land it on develop, then, once CI is green there, fast-forward main and tag - locally, nothing is pushed"
//USAGE flag "--dry-run" help="Run every check except mise run check, list the git commands and the push; change nothing"
// Runs inside the release worktree that release:start opened. See
// docs/memory/content/howtos/release.mdx.
import { ghGet, proof } from '../../lib/ci/proof';
import { CHANGELOG_DIR, checkPage, parseFrontmatter } from '../../lib/release/changelog';
import { env, fail, git, gitOk, lastTag, mainBlocker, mainCheckout, remoteBlocker, subjectsSince, tagBlocker } from '../../lib/release/git';
import { checkMigrationTable, checkPatchMigrations, latestMigration, MIGRATIONS_DIR, UPDATES_PATH } from '../../lib/release/migrations';
import { checkSpec, OPENAPI_PATH } from '../../lib/release/openapi';
import { finishSteps, formatStep, parseArgs, stage, type Step } from '../../lib/release/steps';
import { classificationBase, classify, parseVersion } from '../../lib/release/version';

let dryRun = false;
try {
	const args = parseArgs(Bun.argv.slice(2));
	if (args.version) fail('release:finish takes no version - it reads it from the release branch');
	dryRun = args.dryRun;
} catch (e) {
	fail((e as Error).message);
}

// mise runs a root file task from the root of the worktree it was called in.
const here = process.cwd();
const branch = git(['branch', '--show-current'], here);
const version = branch.startsWith('release/') ? branch.slice('release/'.length) : '';
if (!parseVersion(version)) fail(`run this in a release worktree; ${here} is on ${branch || 'a detached HEAD'}`);
if (git(['status', '--porcelain'], here) !== '') fail('the release worktree has uncommitted changes');

const root = mainCheckout(here);
if (root === here) fail('run this in the release worktree, not the main checkout');
if (git(['branch', '--show-current'], root) !== 'develop') fail(`${root} is not on develop`);
if (git(['status', '--porcelain'], root) !== '') fail(`${root} has uncommitted changes`);

// 1. The page is finished.
const pagePath = `${CHANGELOG_DIR}/${version}.mdx`;
const page = Bun.file(pagePath);
if (!(await page.exists())) fail(`${pagePath} does not exist`);
const src = await page.text();
// Counted from the last release, so a breaking change that shipped in a
// release candidate still demands the final release's upgrade notice.
const base = classificationBase(version, lastTag(here), lastTag(here, 'HEAD', true));
const hasBreaking = classify(subjectsSince(base, 'HEAD', here)).breaking.length > 0;
const problems = checkPage(src, hasBreaking);
if (problems.length) fail(`${pagePath} is not ready:\n  - ${problems.join('\n  - ')}`);
const fm = parseFrontmatter(src);
if ('error' in fm) fail(fm.error); // checkPage already reported it; narrows the type
const description = fm.data.description ?? '';

// The OpenAPI document the docs publish names this release.
const specProblem = checkSpec(await Bun.file(OPENAPI_PATH).text(), version);
if (specProblem) fail(specProblem);

// The updates page names the migration this release can be taken back to.
const migrations = [...new Bun.Glob('*.{sql,go}').scanSync(MIGRATIONS_DIR)];
const tableProblem = checkMigrationTable(await Bun.file(UPDATES_PATH).text(), latestMigration(migrations), version);
if (tableProblem) fail(tableProblem);
const previous = lastTag(here, 'HEAD', true);
const added = previous ? git(['diff', '--name-only', '--diff-filter=A', previous, 'HEAD', '--', MIGRATIONS_DIR], here) : '';
const patchProblem = checkPatchMigrations(version, added ? added.split('\n') : []);
if (patchProblem) fail(patchProblem);

// 2. Everything that would stop the git steps, checked before them, so a
//    doomed release fails before develop has moved. Run again right before the
//    steps: the gate and GitHub's answer leave time for develop, main or
//    origin to move.
function blocker(): string | null {
	if (!gitOk(['merge-base', '--is-ancestor', 'develop', branch], root)) {
		return `develop has moved on since ${branch} started. In the release worktree:
  git rebase develop && mise run release:finish`;
	}
	// A stale origin/develop would misjudge the stage below.
	if (!gitOk(['fetch', '--quiet', 'origin'], root)) return 'cannot fetch from origin';
	return tagBlocker(root, version) ?? mainBlocker(root, branch) ?? remoteBlocker(root, branch);
}
const before = blocker();
if (before) fail(before);

// 3. How far the release is. The release commit itself has to be green on
//    develop: main and the tag then reuse that check instead of repeating it.
const release = git(['rev-parse', 'HEAD'], here);
let why = '';
const now = stage({
	release,
	develop: git(['rev-parse', 'develop'], root),
	originDevelop: git(['rev-parse', 'refs/remotes/origin/develop'], root),
	green: () => {
		const p = proof(release, ghGet(root));
		why = p.why;
		return p.green;
	}
});
if (now === 'wait') {
	fail(`${version} cannot be tagged yet, ${release.slice(0, 9)} has no full green check: ${why}
  still running           wait, then run this again
  code or test at fault   commit the fix here and run this again; it lands on develop first
  a runner or a service   gh workflow run ci.yml --ref develop   # a full check from scratch, as
                          a re-run does not count; run this again once it is green`);
}

const steps = finishSteps({ root, here, branch, release, version, description });
const landing = now !== 'tag';
const todo = now === 'land' ? steps.slice(0, 1) : now === 'tag' ? steps : [];
// --atomic: both refs or none. A rejected main would still let the tag
// through, and the tag starts the release workflow.
const push = landing ? 'git push origin develop' : `git push --atomic origin main ${version}`;
const next = landing ? '\nOnce CI is green on develop, run mise run release:finish here again; it tags the release.\n' : '';

if (dryRun) {
	console.log(`
${pagePath} and ${OPENAPI_PATH} are ready and nothing blocks ${version}.
${now === 'land' ? 'Skipped in a dry run: mise run check, and the same checks again after it.\n' : ''}${why ? `CI: ${why}\n` : ''}
release:finish would run, in ${root}:
${todo.map((st) => `  ${formatStep(st)}`).join('\n') || '  nothing, develop already carries the release'}

and then leave the publishing to you:
  ${push}
${next}`);
	process.exit(0);
}

// 4. The gate, before the commit lands. The tag needs none: CI ran it on this
//    commit. Then the blockers once more.
if (now === 'land') {
	const check = Bun.spawnSync(['mise', 'run', 'check'], { cwd: here, env, stdio: ['inherit', 'inherit', 'inherit'] });
	if (check.exitCode !== 0) fail('mise run check failed');
}
const after = blocker();
if (after) fail(after);

// 5. The git steps. One that fails stops the rest; the message says what
//    already happened and what is left.
const list = (some: Step[]) => some.map((st) => `  ${formatStep(st)}`).join('\n');
for (const [i, st] of todo.entries()) {
	try {
		git(st.args, st.cwd);
	} catch (e) {
		fail(`${(e as Error).message}
${i ? `Already done:\n${list(todo.slice(0, i))}\n` : 'Nothing has changed yet.\n'}Left to do, in ${root}, once the cause is fixed:
${list(todo.slice(i))}`);
	}
}

console.log(`
${landing ? `${version} is on develop, locally, and not tagged yet. Have it checked with:` : `${version} is tagged on main, locally. Publish it with:`}

  ${push}
${next}`);
