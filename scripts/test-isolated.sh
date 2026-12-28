#!/usr/bin/env bash
# Run the API lint and tests in a sealed container: no host folders, no Docker socket, no network,
# and a read-only disk except for /tmp in memory. A bad test cannot reach files on this computer.
#
#   scripts/test-isolated.sh                    all API tests
#   scripts/test-isolated.sh tests/<file> ...   some tests (paths from api/, or pytest options)
#
# Uncommitted changes are tested too. Files that Git ignores are left out.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

image=stowge-test-isolated
if [ "$#" -eq 0 ]; then set -- tests; fi

echo "Building the test image..."
git ls-files -z --cached --others --exclude-standard \
  | tar --create --null --files-from=- \
  | docker build --quiet --tag "$image" --file scripts/test-isolated.Dockerfile - > /dev/null

container=$(docker create \
  --network none --read-only --tmpfs /tmp --user 1000 --cap-drop ALL \
  --security-opt no-new-privileges --memory 3g --pids-limit 512 \
  --env STOWGE_ISOLATED_TESTS=1 \
  "$image" sh -c 'ruff check --no-cache --config ruff.toml . && exec python -m pytest -p no:cacheprovider -q -W ignore "$@"' sh "$@")
trap 'docker rm --force "$container" > /dev/null' EXIT

# Ask Docker what it really made, and stop before the tests start if anything is not sealed.
sealed='[] null null null [] none true false'
actual=$(docker inspect "$container" --format '{{json .Mounts}} {{json .HostConfig.Binds}} {{json .HostConfig.Mounts}} {{json .HostConfig.VolumesFrom}} {{json .HostConfig.Devices}} {{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Privileged}}')
if [ "$actual" != "$sealed" ]; then
  echo "STOPPED: the container is not sealed. No test was run." >&2
  echo "Expected: $sealed" >&2
  echo "Actual:   $actual" >&2
  exit 1
fi

echo "The container is sealed. Running the tests..."
docker start --attach "$container"
