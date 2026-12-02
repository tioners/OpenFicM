# Android CLI build inputs

These are project-owned build helpers and a portability patch, not downloaded CLI binaries.

## Separate experimental edition

This is the CLI-spliced experiment on `cli-harness-beta`, version `0.18.0-cli-beta.4`, not the normal release. It is not recommended unless special API requirements need CLI integration. All app IDs are separate from the normal edition.

## App-local optional runtime bundles

The host retains the default original assistant and adapters, but excludes Codex / AGY binaries. Optional bundles are downloaded, validated and activated in app-private data, without PackageInstaller, component APKs or installation permission. Android 10+ loads them using the system linker; the host keeps its small process-group launcher and scoped runtime compatibility library. No target SDK downgrade, UID change or remote execution is involved. See `docs/CLI_ON_DEMAND_INSTALLATION.md` at the repository root. This is implemented but not phone-verified, particularly for AGY's self-contained executable and OEM-specific restrictions. AGY remains an official direct download, not a project release asset.

## Codex

`../../scripts/build-codex-android.ps1` expects official Codex `rust-v0.172.0` source at commit `3d86e43b075adeba2193ec5c22ac92f55afd82e6`. It validates the patch before applying it, uses a local Rust 1.99.1 Windows GNU toolchain and Android NDK 27.1.12297006, and builds the actual `codex-cli` binary for API 28 / ARM64 Bionic.

`codex-android.patch`:

- Excludes independent V8 host/PoC workspace crates unused by the CLI dependency graph. They are not replaced by a fake agent.
- Uses rustls for Android HTTP; keeps charset, HTTP2 and proxy support. Desktop native TLS remains target-specific.
- Restricts Microsoft's Windows-only MXC SDK to Windows compilation while retaining it for the original portable development tests.
- Preserves pinned external package versions; the trimmed lockfile does not upgrade external dependencies.

`rustc-wrapper.rs` is a native Cargo compiler wrapper. Only Windows host invocations receive the NDK import-library tool and self-contained LLD linker options. Android compiler arguments remain untouched. Native argv forwarding avoids cmd.exe's 8191-character limit; process exit codes, including full Windows exception codes, are preserved.

Build outputs, local toolchains, source clones, staged executables and generated model-catalog assets are ignored by Git. Read `docs/HARNESS_INTEGRATION_PROPOSAL.md` at the repository root for the current validation and release status. A successful compile is not Android execution or real-provider validation.

The official Codex LICENSE and NOTICE are preserved under `licenses/` and included in `app/src/main/assets/licenses/` for local APK builds.

## AGY

The legacy staging script is retained for personal local inspection only; staged AGY files are excluded from host packaging. The on-demand installer accepts only the official Android ARM64 manifest/archive and validates SHA-512, ELF interpreter and 16 KiB LOAD alignment. Public repository visibility is not a redistribution license: do not publish downloaded AGY binaries without explicit applicable authorization.

## Launcher

`launcher.c` is OpenFicM's small local process-group launcher. It does not implement any model protocol, agent engine, privilege escalation or remote host. Build it with `../../scripts/build-harness-launcher.mjs`.
