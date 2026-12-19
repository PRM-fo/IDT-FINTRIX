# AURA AR — Multi-Mode Spatial Expense Tracker

An interactive WebGL/Three.js AR expense-tracking simulation with a real-time cross-device companion dashboard.

## Features
- **Dual 3D Environments (`index.html`)**: Switch between **Luxury Mall Atrium** (14+ boutiques across ground & mezzanine levels, Roma Bar espresso kiosk, Aether Studio, Sonic Lab, Maison Lumière, Chrono Genève, fluted travertine walls, Italian terrazzo PBR floor, brass orb chandeliers, dust motes) and **Night Street Market** (twilight skyline dome, wet reflective cobblestone puddles, brick facades, glowing Edison festoons, Kala Drop, ByteBazaar, spoked Chai & Momos cart with rising steam).
- **Floating 3D Sky Budget Map**: Mid-air holographic 5-category spending projection with floating labels, non-clipping savings ring, and a 30-day weekend-weighted cycle scrubber.
- **2-Step Double-Confirmation Guard**: Any purchase crossing your allowance or category cap triggers a warning breakdown (overage, work-time friction, 3-month EMI, 24h Hold option) followed by a second confirmation with checkbox and 2-second cooldown.
- **24h Impulse Cool-Off Hold**: Full wishlist drawer to pause, review, remove, or check out held items.
- **Periodic Bank Account Sync**: Configurable **1 hr / 3 hrs / 5 hrs / Manual** simulated bank feed refresh with countdown timer, pending vs. synced balance, and an adapter hook ready for real Open Banking / Account Aggregator backends.
- **Real-Time Companion Site (`mobile.html`) + SSE Server (`server.py`)**: Zero-dependency Python Server-Sent Events backend that broadcasts every transaction, hold, bank sync, and mode switch live to phones or second screens on the same Wi-Fi.

## Quick Start

```bash
python3 server.py --host 0.0.0.0 --port 8000
```

- **3D AR Simulation:** `http://127.0.0.1:8000/`
- **Live Companion Tracker:** `http://127.0.0.1:8000/mobile.html` (or scan the QR code from the top-right **Live** button)

> **Note:** The bank account feed in `aura-store.js` and `server.py` is a simulated demo feed. Connecting live banking data requires an authorized backend integration (e.g., RBI Account Aggregator / Setu / Plaid).
