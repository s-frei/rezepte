#!/usr/bin/env bash
#MISE description="Run specs with every page's API reads, API writes or animation frames late, to find races"
#USAGE arg "<kind>" help="What is late" { choices "reads" "writes" "frames" }
#USAGE arg "<args>..." var=#true help="Spec files, e2e/<file>.test.ts, and any Playwright flags"
set -euo pipefail
kind=$1
shift
E2E_SLOW="$kind" exec mise run e2e "$@"
