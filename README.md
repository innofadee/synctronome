# Synctronome

Precision mobile-first metronome PWA built with zero-build vanilla HTML, CSS, and Web Audio API ES Modules. Ready for direct deployment on GitHub Pages.

## Features

- **Drift-Free Web Audio Engine**: Lookahead scheduler driven by a Web Worker clock for sample-accurate timing on iOS and Android, with a deterministic `AudioContext` clock anchor.
- **12 Rhythm & Groove Patterns**: Quarter (`1`), Eighth (`2`), Triplet (`3`), Sixteenth (`4`), Quintuplet, Sextuplet, Swing, Dotted 8+16, 16+Dotted 8, Gallop, Reverse Gallop, and Offbeat—plus 1–12 beats per bar and meter presets (`2/4` through `12/8`).
- **4-Level Beat Stress & Accent Power**: Tap any beat bar to cycle `Strong → Accent → Normal → Mute`, and dial in dynamic punch with the **Accent Power** slider.
- **8 Synthesized Studio Voices**: Woodblock, Crisp, Mechanical, Rimshot, Cowbell, Hi-Hat, Clave, and Low Thump (zero external audio files).
- **Fullscreen Stage Mode**:
  - Tap the topbar lock icon to enter Stage Mode with oversized, dynamic-sizing squircle song pads (automatically enlarges pads for 1–6 songs; swipeable 8-song pages for larger setlists).
  - **Tap-to-Play / Tap-to-Stop**: Tap a non-playing song pad to switch directly and start from Beat 1; tap the currently playing song pad to stop.
  - **Long-Press Count-In**: Hold any song pad (~450ms) for a 1-bar visual flash countdown before Beat 1 starts.
  - **Stage Controls**: Tap the BPM readout to restart from Beat 1, toggle **Screen Flash** directly from the Stage Bar, and switch songs with `PREV / NEXT`.
- **Setlists with Drag-and-Drop & Sharing**: Auto-loads your last-used setlist on launch, supports pointer/touch drag-and-drop song reordering, JSON export/import, and compact `#setlist=...` URL sharing.
- **Hybrid Cross-Device Band Sync (iOS ↔ Android)**:
  - Zero-dependency **WSS MQTT Cloud Relay** with automatic **WebRTC P2P DataChannel** direct upgrade on local networks, lowest-RTT NTP clock filtering, live Leader `AudioContext` heartbeat anchoring, and a one-tap **Re-Sync** button.
  - **TweetSync Calibration & Device Profiles**: Guided friend-assisted Bluetooth calibration (with `#help=` helper view & QR invite), BandRoom group BT calibration, `±450ms` latency offset with `-20 / -5 / -1 / +1 / +5 / +20 ms` nudge buttons, and fully customizable/deletable Bluetooth device profiles (`0 ms` baseline when none selected).
- **Visuals & Themes**: Screen Flash (`Off` / `Accent` / `All Beats`), **9 Color Themes** (`Amber`, `Cyan`, `Crimson`, `Mint`, `Light`, plus `Catppuccin Latte`, `Frappé`, `Macchiato`, and `Mocha`), and Screen Wake Lock.

## Deploy to GitHub Pages

1. Create a public repository on GitHub (e.g. `synctronome`).
2. Push your code:
   ```bash
   git remote add origin git@github.com:<your-username>/synctronome.git
   git branch -M main
   git push -u origin main
   ```
3. In your repo's **Settings → Pages**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)` → **Save**
4. Open `https://<your-username>.github.io/synctronome/` on iPhone Safari (**Share → Add to Home Screen**) or Android Chrome (**Install App**).

## Local Testing (NixOS / Linux)

```bash
nix-shell -p python3 --run "python3 -m http.server 8080"
```

Then open `http://localhost:8080` in your browser.
