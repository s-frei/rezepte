#!/usr/bin/env bash
#MISE description="Run the specs named 10 times over in a random order: the step after editing a spec"
#USAGE arg "<args>..." var=#true help="Spec files, e2e/<file>.test.ts, and any Playwright flags"
#
# Ten copies of every test run beside each other on one instance, so a test that
# leans on another one's data, or on a list being short, fails here.
set -euo pipefail
exec mise run e2e --shuffle "$RANDOM" --repeat-each 10 "$@"
