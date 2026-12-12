#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

state_dir=$(mktemp -d)
trap 'rm -rf -- "$state_dir"' EXIT

wrangler() {
  bunx --no-install wrangler "$@"
}

expect_receipt_table() {
  local environment=$1 expected=$2
  wrangler d1 execute DB --env "$environment" --local --persist-to "$state_dir" --json \
    --command "SELECT count(*) AS present FROM sqlite_schema WHERE type = 'table' AND name = 'command_receipts'" |
    node --input-type=module -e '
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      const [expected, environment] = process.argv.slice(1);
      const [query] = JSON.parse(readFileSync(0, "utf8"));
      assert.equal(query.success, true);
      assert.deepEqual(query.results, [{ present: Number(expected) }], environment);
    ' "$expected" "$environment"
}

for environment in development staging; do
  wrangler deploy --dry-run --env "$environment" --outdir "dist/$environment"
done

# Share the emulator state directory to detect an accidental DB identity collision.
wrangler d1 migrations apply DB --env development --local --persist-to "$state_dir"
expect_receipt_table development 1
expect_receipt_table staging 0
wrangler d1 migrations apply DB --env staging --local --persist-to "$state_dir"
expect_receipt_table staging 1
printf 'PASS: development and staging bundle and migrate with separate local DB bindings\n'
