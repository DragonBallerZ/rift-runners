# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Pause overlay with blur/dim and audio ducking.
- Settings menu with master/music/SFX volume, audio toggles, shadows toggle, and fullscreen toggle.
- Revive feedback: red down-light, red revivee tint, world-space green progress bar, and completion stinger.
- Co-op status/error toasts replacing native `alert()` calls.
- `__gametest` API for automated playtesting and headless verification.

### Changed

- Improved combat feedback: muzzle flash, enemy hit-flash, impact/kill particles, screen shake, knockback, and dash-shaped bullets.
- Locked camera helper (`Game.cameraLocked`) for deterministic screenshot framing.

### Fixed

- Revive render now correctly syncs between `game.state.players` and `game.players` for automated probes.
- GitHub Pages favicon path made relative to the `/rift-runners/` subpath.

### Deployment

- Live GitHub Pages URL: https://dragonballerz.github.io/rift-runners/.
