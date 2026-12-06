# T01 compatibility fixtures
These are disposable probes, not deployable apps or production infrastructure.

Requirements: Node 24.22.3 and Bun 1.4.5 (or compatible versions verified later).
- Mobile: in `mobile/`, run `bun install --frozen-lockfile`, `bun run check` and `bun run export:smoke`. The outputs are JS/Hermes bundles, not signed native binaries.
- Worker: in `worker/`, run `bun install --frozen-lockfile`, `bun test`, and `bunx --no-install wrangler deploy --dry-run --outdir dist`. The last command builds without publishing.
- Optional loopback check on a machine that allows local Workers: `bun run dev --port 8789 --ip 127.0.0.1`. GET `/health` and `/compat`. The latter checks a local D1 SELECT and username plugin initialization, not login or financial transactions. Do not use this Wrangler config without `--dry-run` for deployment, provision its placeholder database ID, or store real credentials in this fixture.

To exercise the isolated Worker runtime and local database/reconnect probes, run these commands in `worker/`:

```sh
bun install --frozen-lockfile
bunx --no-install wrangler deploy --dry-run --outdir dist
node probes/runtime.mjs
node probes/t03.mjs
node probes/t04.mjs
```

They use the local Miniflare runtime only. Their outputs are not proof of hosted D1, real staff logins, network coverage, native push delivery, or financial readiness.

The test-only auth probe additionally exercises a disposable user in local D1. Do not expose this fixture as an auth endpoint:

```sh
bunx --no-install wrangler deploy --dry-run --config probes/auth/wrangler.jsonc --outdir "$PWD/dist/auth"
node probes/auth.mjs
```
