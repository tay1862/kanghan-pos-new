# T01 compatibility fixtures
These are disposable probes, not deployable apps or production infrastructure.

Use Node 24.22.3 and Bun 1.4.5 to reproduce the checks.

- Mobile: in `mobile/`, run `bun install --frozen-lockfile`, `bun run check` and `bun run export:smoke`. The fixture pins Expo 58.1.2, Expo Dev Client 58.0.22, React 19.3.0 and React Native 0.88.1. Metro exports Hermes bundles for iOS and Android.
- Native project generation: in a disposable copy of `mobile/`, run `bunx --no-install expo prebuild --platform android --no-install --skip-dependency-update react,react-native` or use `--platform ios`. Android compilation requires the Android SDK and toolchain. iOS compilation and signing require macOS and Xcode or a configured macOS build runner.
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

The T03 probe measures a zero-row UPDATE directly and checks the same CHECK precondition pattern used by the API. Its synthetic ledger exercises competing changes to a production unit, partial payment, replay of the original receipt after settlement, and rollback after a late batch error. Run `bun run --cwd apps/api check:local-api` from the repository root to verify the existing API command path separately.

The T04 probe uses OpenSSL to create a temporary certificate trusted by the Node process and measures HTTPS publication to WSS receipt on loopback. A local Durable Object holds synthetic events and subscriptions across requests. The probe reports p50, p95 and max for 40 connected deliveries and 10 forced reconnects. Assertions cover the gap between snapshot and subscription, cursor replay, duplicate event IDs and filtering another location from snapshot and replay. Timing starts immediately before the HTTPS publish or reconnect request and ends when the WSS frame arrives.

The test-only auth probe additionally exercises a disposable user in local D1. Do not expose this fixture as an auth endpoint:

```sh
bunx --no-install wrangler deploy --dry-run --config probes/auth/wrangler.jsonc --outdir "$PWD/dist/auth"
node probes/auth.mjs
```
