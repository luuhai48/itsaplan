#!/usr/bin/env bash
set -euo pipefail

# Builds the four service images of the edition and pushes them to the Harbor registry as
# <project>/itsaplan-<service>:<tag>. The tag defaults to <version>-pro, the version being
# the release this fork is based on.
#
#   docker login harbor.npay.vn            # once, with a robot account that may push to the project
#   scripts/push-images.sh                 # builds and pushes HEAD
#   TAG=1.15.2-pro scripts/push-images.sh  # with a tag of its own
#   scripts/push-images.sh --no-push       # builds only
#
# REGISTRY, PROJECT and TAG override the defaults. The images are built for linux/amd64, the
# architecture of the production servers.

REGISTRY="${REGISTRY:-harbor.npay.vn}"
PROJECT="${PROJECT:-devhub}"
SERVICES=(api worker bot web)

push=1
if [ "${1:-}" = "--no-push" ]; then push=0; fi

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

# An image built from uncommitted files matches no commit, so it cannot be traced back.
if [ -n "$(git status --porcelain)" ]; then
  echo "The working tree has uncommitted changes. Commit or stash them first." >&2
  exit 1
fi

version="$(sed -n 's/.*"\.": *"\([^"]*\)".*/\1/p' .release-please-manifest.json)"
if [ -z "$version" ]; then
  echo "No version in .release-please-manifest.json" >&2
  exit 1
fi
tag="${TAG:-${version}-pro}"
commit="$(git rev-parse --short HEAD)"

for service in "${SERVICES[@]}"; do
  image="${REGISTRY}/${PROJECT}/itsaplan-${service}:${tag}"
  echo "==> ${image} (${commit})"
  docker build \
    --platform linux/amd64 \
    --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
    --label "org.opencontainers.image.version=${tag}" \
    -f "apps/${service}/Dockerfile" \
    -t "$image" \
    .
  if [ "$push" = 1 ]; then docker push "$image"; fi
done

if [ "$push" = 1 ]; then
  echo
  echo "Pushed ${tag} from ${commit}:"
  for service in "${SERVICES[@]}"; do
    image="${REGISTRY}/${PROJECT}/itsaplan-${service}:${tag}"
    docker image inspect --format '{{index .RepoDigests 0}}' "$image"
  done
fi
