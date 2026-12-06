# Kanghan POS

A mobile-first restaurant POS under development. This repository currently contains a React Native/Expo role and language preview, a Hono health API, pure restaurant domain rules, and local Cloudflare probes. It does not yet accept real restaurant orders or payments.

## Development

Use Node 24 and Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run check
bun run --cwd apps/api check:bundle
bun run --cwd apps/mobile check:deps
bun run --cwd apps/mobile export:smoke
```

`check:bundle` is a dry run, and mobile export produces JavaScript bundles, not APK/IPA files. Local proofs for D1 and reconnect live in [spikes/t01](spikes/t01/README.md). See [task status](TASKS.md) for verified scope and dependencies. Do not deploy the probe configuration.
