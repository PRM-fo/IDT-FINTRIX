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

## Cloud Architecture (Vercel + Supabase)

FINTRIX runs **100% statically on Vercel** backed by **Supabase** (`Auth`, `PostgreSQL` with Row-Level Security, and `Realtime`), so logging into the same account on any device anywhere in the world mirrors your expenses, holds, bank sync, holdings, and trades live with zero separate backend server needed.

- **Supabase Project:** `fintrix` (`ap-south-1` Mumbai) — configured in [supabase-config.js](file:///Users/pranav/Documents/IDT-FINTRIX/supabase-config.js) using only the public URL and publishable key.
- **Desktop Login / Sign Up:** `/login.html` → redirects to `/index.html`
- **Mobile Login / Sign Up:** `/mobile-login.html` → redirects to `/mobile.html`
- **Deploy to Vercel:** Push to `PRM-fo/IDT-FINTRIX` and Vercel deploys automatically using [vercel.json](file:///Users/pranav/Documents/IDT-FINTRIX/vercel.json) (no build step required!).

> **Tip for Demo Sign-Ups:** If you want new accounts to skip email confirmation during demos, toggle off **Confirm email** under *Supabase Dashboard → Authentication → Sign In / Providers → Email*.

### Optional Local Preview
```bash
python3 -m http.server 8000
```
Open `http://127.0.0.1:8000/login.html` (or `/mobile-login.html`) — it connects straight to Supabase cloud from localhost too! *(The legacy `server.py` SQLite backend is kept in the repo only as an offline fallback.)*

## Fintrix Android App Sync (Firebase Named Firestore)

Implemented directly in pure browser JS ([firebase-config.js](file:///Users/pranav/Documents/IDT-FINTRIX/firebase-config.js) + [fintrix-firebase.js](file:///Users/pranav/Documents/IDT-FINTRIX/fintrix-firebase.js)) — original TypeScript reference modules are also kept in `lib/firebaseClient.ts` and `lib/fintrixSync.ts` alongside `.env.local.example`.

- **Project ID:** `gen-lang-client-0603982153`
- **Named Firestore Database ID:** `ai-studio-android-fintrix-d3521cd2-0c31-47db-82fc-7c0541eb3282`
- **Collection:** `/users/{uid}/transactions` (strictly matches Android `@DocumentId` schema: no `id` field, omits empty `note`, uses `serverTimestamp()`, normalizes categories to exact Android enums).
- **One-Time Setup:**
  1. In Firebase Console (`gen-lang-client-0603982153`) → **Project Settings → Your apps → Web (`</>`)**, copy `apiKey`, `messagingSenderId`, and `appId`.
  2. Under **Authentication → Settings → Authorized domains**, add `fin-trix.vercel.app` and `localhost`.
  3. Paste `apiKey` / `appId` into `firebase-config.js` (or right inside the **Android App Sync** card in the app's **Bank** panel), then click **Sign in with Google to Sync Android** using the same Google account as the Android app.
