# Synctronome

Precision mobile-first metronome PWA built with zero-build vanilla HTML, CSS, and Web Audio API ES Modules. Ready for direct deployment on GitHub Pages.

## Features

- **Drift-Free Web Audio Engine**: Lookahead scheduler driven by a Web Worker clock for sample-accurate timing on iOS and Android.
- **12 Rhythm & Groove Patterns**: Quarter, Eighth, Triplet, Sixteenth, Quintuplet, Sextuplet, Swing, Dotted 8+16, 16+Dotted 8, Gallop, Reverse Gallop, and Offbeat—plus 1–12 beats per bar and meter presets (`2/4` through `12/8`).
- **4-Level Beat Stress & Accent Power**: Tap any beat bar to cycle `Strong → Accent → Normal → Mute`, and dial in dynamic punch with the **Accent Power** slider.
- **8 Synthesized Studio Voices**: Woodblock, Crisp, Mechanical, Rimshot, Cowbell, Hi-Hat, Clave, and Low Thump (zero external audio files).
- **Local & Shareable Setlists**: Save songs locally in `localStorage`, reorder and navigate live with `Prev / Next`, export/import JSON, or share an entire setlist via a single `#setlist=...` URL.
- **Cross-Device Band Sync (iOS ↔ Android)**: Serverless WebRTC P2P rooms with NTP-style lowest-RTT clock calibration, transferable **Band Leader** role, live setlist pushing, and per-device `-80ms..+80ms` latency offset fine-tuning.
- **Visuals & Stage Tools**: Screen Flash (`Off` / `Accent` / `All Beats`), 5 Color Themes (`Amber`, `Cyan`, `Crimson`, `Mint`, `Light`), **Stage Lock** mode, and Screen Wake Lock.

## Deploy to GitHub Pages

1. Create a new public repository on GitHub (e.g. `synctronome`).
2. Push your code:
   ```bash
   git remote add origin https://github.com/<your-username>/synctronome.git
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
