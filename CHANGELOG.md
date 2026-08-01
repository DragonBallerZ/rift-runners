# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- `QUALITY.md` acceptance ledger mapping each `PASS-BAR.md` row to artifact evidence and CRITIC DEBT.
- `playtest/audio-probe.mjs` headless audio fidelity probe (decode + RMS/crest checks) producing `playtest/audio-probe.json`.
- `playtest/campaign-probe.mjs` 3-level campaign + save/continue verification producing `playtest/campaign-probe.json` and per-level screenshots.
- `.gitignore` exceptions for required evidence files: `assets/fetch.log`, `playtest/critic-fresh/report.json`, geometry/co-op/campaign PNGs.
- Pause overlay with blur/dim and audio ducking.
- Settings menu with master/music/SFX volume, audio toggles, shadows toggle, and fullscreen toggle.
- Revive feedback: red down-light, red revivee tint, world-space green progress bar, and completion stinger.
- Co-op status/error toasts replacing native `alert()` calls.
- `__gametest` API for automated playtesting and headless verification.
- `playtest/final-verification.json` artifact audit summarizing PASS-BAR evidence status.

### Changed

- Improved combat feedback: muzzle flash, enemy hit-flash, impact/kill particles, screen shake, knockback, and dash-shaped bullets.
- Locked camera helper (`Game.cameraLocked`) for deterministic screenshot framing.
- Updated `QUALITY.md` row 7 with the clean `gh-pages` deploy SHA (`986179a`) and refreshed `playtest/verify-live-report.json`.

### Fixed

- Revive render now correctly syncs between `game.state.players` and `game.players` for automated probes.
- GitHub Pages favicon path made relative to the `/rift-runners/` subpath.

### Deployment

- Live GitHub Pages URL: https://dragonballerz.github.io/rift-runners/.
