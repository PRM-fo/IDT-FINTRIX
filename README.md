# FINTRIX — Spatial Expense Tracker & Live Markets AR

An interactive WebGL/Three.js AR expense-tracking & live stock-trading simulation with a real-time Three.js-styled cross-device companion app.

## Features
- **Dual 3D Environments (`index.html`)**: Switch between **Luxury Mall Atrium** (16+ boutiques across ground & explorable 1st floor mezzanine including `FINTRIX LOUNGE`, `APEX GALLERY`, `FINTRIX SPA`, Roma Bar, Aether Studio, Sonic Lab, Maison Lumière, Chrono Genève, fluted travertine walls, Italian terrazzo PBR floor, brass orb chandeliers, dust motes) and **Night Street Market** (twilight skyline dome, wet reflective cobblestone puddles, brick facades, glowing Edison festoons, Kala Drop, ByteBazaar, spoked Chai & Momos cart with rising steam).
- **Minimal Floating Bottom Bar & Free 1st-Floor Exploration**: Bottom bar holds only **AR ON** and **+ Expense**. Move freely across the entire ground floor, ride the central escalator up automatically, or press **E / Space** (up) and **Q / Shift** (down) to explore the 1st floor galleries and placeholder stores.
- **Stocks & Trades Menu + Fullscreen AR Chart**: Toggle the **Stocks** drawer to watch maintained equities tick live every 2 seconds, inspect recent trades, buy/sell shares, or launch **Fullscreen AR** for a glowing real-time rising/falling market hologram.
- **Floating 3D Sky Budget Map**: Mid-air holographic 5-category spending projection with floating labels, non-clipping savings ring, and a 30-day weekend-weighted cycle scrubber.
- **2-Step Double-Confirmation Guard**: Any purchase crossing your allowance or category cap triggers a warning breakdown followed by a second confirmation with checkbox and 2-second cooldown.
- **24h Impulse Cool-Off Hold & Periodic Bank Sync**: Full wishlist drawer plus configurable **1 hr / 3 hrs / 5 hrs / Manual** simulated bank feed refresh with countdown timer and pending vs. synced balance.
- **FINTRIX Live Companion (`mobile.html`) + SSE Server (`server.py`)**: Three.js-powered mobile-first dashboard showing **all transactions** in one unified real-time stream (no mode filters), live ticking **Stocks & Fullscreen AR chart**, **Log**, **Bank**, and **Hold** tabs.

## Quick Start

```bash
python3 server.py --host 0.0.0.0 --port 8000
```

- **3D AR Simulation:** `http://127.0.0.1:8000/`
- **Live Companion Tracker:** `http://127.0.0.1:8000/mobile.html` (or scan the QR code from the top-right **Live** button)

> **Note:** The bank account feed in `aura-store.js` and `server.py` is a simulated demo feed. Connecting live banking data requires an authorized backend integration (e.g., RBI Account Aggregator / Setu / Plaid).
