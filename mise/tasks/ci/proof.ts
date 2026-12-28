#!/usr/bin/env bun
//MISE description="Say whether CI on develop already checked HEAD in full; on GitHub, tell check.yml to reuse that"
// The answer is the output `reuse`, written only for a yes, so a crash runs
// the check. See docs/memory/content/conventions/github-actions.mdx#a-commit-is-checked-once.
import { appendFileSync } from 'node:fs';
import { ghGet, proof } from '../../lib/ci/proof';
import { git } from '../../lib/release/git';

const cwd = process.cwd();
const sha = git(['rev-parse', 'HEAD'], cwd);
const { green, why } = proof(sha, ghGet(cwd));
const line = green ? `ci:proof: SKIP the check of ${sha} - ${why}` : `ci:proof: RUN the full check of ${sha} - ${why}`;
const output = process.env.GITHUB_OUTPUT;
// ::notice puts the line on the run's summary page too.
console.log(output ? `::notice title=Check once::${line}` : line);
if (output && green) appendFileSync(output, 'reuse=true\n');
