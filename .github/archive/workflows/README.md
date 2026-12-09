# Archived workflows

These workflows belonged to the earlier Pi release pipeline and no longer match
this repository. GitHub Actions only runs files directly under
`.github/workflows`, so keeping them here documents what was removed without
re-activating broken jobs.

Removed because they reference scripts, packages or infrastructure that no
longer exist here:

- `build-binaries.yml` — Pi standalone binary release (Bun builds, `scripts/build-binaries.sh`, `packages/coding-agent/binaries`).
- `env.yml` / `env-daemons.yml` — pi-env daemon builds (`npm run build:daemon`, `packages/env/bin`).
- `nix.yml` — flake release flow (`flake.nix`, `nix/model-catalog.json`).
- `publish-model-catalog.yml` — model catalog upload to the pi.dev R2 bucket.
- `issue-analysis.yml` — ran `packages/coding-agent/src/cli.ts`.

The current gate is `.github/workflows/ci.yml`; the sequence it must reproduce is
documented in `docs/build/fix-plan-2026-11-07.md` section 6.
