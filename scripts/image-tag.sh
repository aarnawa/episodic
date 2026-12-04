#!/bin/sh
# Prints a short content hash of everything that goes into the container images. A change
# gets a new image tag, so `make deploy` rolls it out; an unchanged tree keeps its tag.
# Tests and testkit are left out: the Dockerfile deletes them from the final image.
set -eu
cd "$(dirname "$0")/.."
find package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json .dockerignore \
  deploy/docker packages services apps \
  \( -name node_modules -o -name .turbo -o -name .next -o -name coverage -o -name dist \
     -o -name test -o -name .impeccable -o -path packages/testkit \) -prune \
  -o -type f ! -name .DS_Store ! -name '*.log' ! -name '*.tsbuildinfo' ! -name next-env.d.ts -print0 2>/dev/null |
  LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-12
