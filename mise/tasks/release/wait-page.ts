#!/usr/bin/env bun
//MISE description="Wait until a version's changelog page is live; fail as soon as no run is left that could publish it"
//USAGE arg "<version>" help="The released version, like v1.2.0"
// release:publish calls this before it creates the GitHub release: every
// instance reads that release and links its owner to this page. See
// docs/memory/content/architecture/releases.mdx.
import { pageUrl } from '../../lib/release/changelog';
import { env, fail, git } from '../../lib/release/git';
import { type Run, waitForPage } from '../../lib/release/page';
import { parseVersion } from '../../lib/release/version';

const version = Bun.argv[2];
if (!version || !parseVersion(version)) fail('usage: mise run release:wait-page vX.Y.Z');
const url = pageUrl(version);
const sha = git(['rev-parse', 'HEAD'], process.cwd());

function runs(): Run[] | string {
	const r = Bun.spawnSync(['gh', 'run', 'list', '--commit', sha, '--limit', '100', '--json', 'workflowName,status'], { env, stdout: 'pipe', stderr: 'pipe' });
	if (r.exitCode !== 0) return r.stderr.toString().trim() || `gh exited with ${r.exitCode}`;
	return JSON.parse(r.stdout.toString()) as Run[];
}

console.log(`release:wait-page: waiting for ${url}`);
const why = await waitForPage({
	live: () => fetch(url, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false),
	runs,
	now: Date.now,
	sleep: Bun.sleep
});
if (why) {
	fail(`${url} is not live: ${why}. No GitHub release was created; the image is already public, as latest too unless this is a prerelease. Publish the page, then run this job again:
  gh workflow run pages.yml --ref main
  gh run rerun ${process.env.GITHUB_RUN_ID ?? '<run id>'} --failed   # once Pages is green`);
}
console.log(`release:wait-page: ${url} is live`);
