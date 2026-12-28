#!/usr/bin/env bash
#MISE description="Run the e2e suite, or the specs named, in CI's Playwright image at full machine speed"
#USAGE arg "[args]..." var=#true help="Passed to Playwright; separate several runs with --next. A first --stress runs on 1 CPU with 2 workers"
#
# The tree is copied into the CI image, not mounted: the host's node_modules
# and binary belong to another platform. Each --next set rebuilds and starts
# a fresh instance (mise run e2e), all in one container with one tool install.
# CI stays unset, so the mail and OIDC specs skip here: they need Mailpit and
# Dex, which run on the host (see the e2e how-to) and on GitHub.
#
# The container gets every CPU, and Playwright picks its workers from them as
# it does on GitHub. --stress is for looking at one test on a starved machine;
# no change needs it.
set -euo pipefail

limits=() workers=0
if [ "${1:-}" = --stress ]; then
	shift
	limits=(--cpus=1) workers=2
fi

image="$(yq '.jobs.e2e.container.image' .github/workflows/check.yml)"
# The container's mise is the host's, the one that writes mise.lock: the
# cache volume kept whatever version it first got, and an older one cannot
# read a newer lockfile and installs unlocked tools.
mise_version="$(mise version --json | yq -p json '.version' | cut -d' ' -f1)"
# A run at full speed has the machine to itself: the next one waits. Stress runs
# get one slot per two Docker CPUs, so they never share a core,
# and per SLOT_MEMORY of the Docker VM's memory: too many containers at once
# crashed Chromium for lack of it. On a Mac only the performance cores count:
# seven slots on ten of them and four efficiency cores timed tests out.
SLOT_MEMORY=$((2 * 1024 * 1024 * 1024))
cpus=$(docker info --format '{{.NCPU}}')
fast=$(sysctl -n hw.perflevel0.physicalcpu 2>/dev/null || echo "$cpus")
[ "$fast" -ge "$cpus" ] || cpus=$fast
slots=$((cpus / 2))
by_memory=$(($(docker info --format '{{.MemTotal}}') / SLOT_MEMORY))
[ "$by_memory" -ge "$slots" ] || slots=$by_memory
[ "$slots" -ge 1 ] || slots=1
[ ${#limits[@]} -gt 0 ] && names=$(seq 1 "$slots") || names=full
# A slot is a flock on fd 9, which the kernel drops when the last process
# holding it ends, however it ends: no pid file, no stale lock to reap. fd 9
# stays open in the container's docker client, so the slot lasts as long as it.
lock=
for _ in $(seq 720); do
	for s in $names; do
		exec 9>"/tmp/rezepte-e2e-ci-$s.lock"
		if perl -MFcntl=:flock -e 'open(my $f, ">&=", 9) or die "$!"; flock($f, LOCK_EX | LOCK_NB) or exit 1'; then
			lock=$s
			break 2
		fi
	done
	sleep 5 # a host-side queue for a free slot, not a test wait
done
[ -n "$lock" ] || { echo "e2e-ci: no free slot for an hour" >&2; exit 1; }
trap 'docker rm -f "rezepte-e2e-ci-$lock" >/dev/null 2>&1 || true' EXIT
docker rm -f "rezepte-e2e-ci-$lock" >/dev/null 2>&1 || true
mkdir -p frontend/test-results

# Tracked and untracked-unignored files, minus tracked files deleted in the
# working tree; COPYFILE_DISABLE keeps macOS tar from adding ._ files.
git ls-files -co --exclude-standard -z |
	while IFS= read -r -d '' f; do if [ -e "$f" ] || [ -L "$f" ]; then printf '%s\0' "$f"; fi; done |
	COPYFILE_DISABLE=1 tar --null -T - -cf - |
	docker run --rm -i ${limits[@]+"${limits[@]}"} --ipc=host --name "rezepte-e2e-ci-$lock" \
		-v "rezepte-e2e-ci-cache-$lock:/root" \
		-v "$PWD/frontend/test-results:/work/frontend/test-results" \
		"$image" bash -c '
			set -euo pipefail
			mkdir -p /work && cd /work && tar -xf -
			export PATH="$HOME/.local/bin:$PATH" MISE_YES=1
			[ "$(mise version 2>/dev/null | cut -d" " -f1)" = "$1" ] ||
				curl -fsS https://mise.run | MISE_VERSION="v$1" sh
			shift
			mise trust -a && mise install && mise run //frontend:install:deps
			echo "e2e-ci: the mail and oidc specs skip here; run them with mise run mail:up / oidc:up and mise run e2e"
			workers=()
			[ "$1" = 0 ] || workers=(--workers "$1")
			shift
			run=() rc=0
			for a in "$@" --next; do
				if [ "$a" = --next ]; then
					mise run e2e ${workers[@]+"${workers[@]}"} "${run[@]}" || rc=1
					run=()
				else run+=("$a"); fi
			done
			exit $rc
		' -- "$mise_version" "$workers" "$@"
