# FINTRIX

**See what you can afford before you pay.**

FINTRIX is a browser-based 3D simulation of AR smart glasses for spending and stock tracking, built with Three.js, Supabase and Firebase. It was made by team VALUE ERROR at BMSIT&M for Innovation and Design Thinking.

**[Live demo](https://fin-trix.vercel.app)** · **[Project site](https://fin-trix.netlify.app)**

> The glasses, stock prices and bank feed are all simulated. No real money moves.

## Features

| Feature | What it does |
| --- | --- |
| **Two 3D worlds** | A two-floor luxury mall and a night street market |
| **Affordability check** | Green or red markers based on your allowance, category cap and wallet |
| **Double-confirm guard** | Over-limit purchases need a warning, a checkbox and a 2-second wait |
| **24h cool-off** | Hold an impulse buy in a wishlist instead of paying now |
| **Sky budget map** | Five spending categories and a savings ring, projected in 3D |
| **Stocks and trades** | Simulated prices every 2 seconds, buy/sell, fullscreen AR chart |
| **Bank sync** | Simulated feed, refreshed every 1, 3 or 5 hours, or manually |
| **Cross-device sync** | Live data through Supabase; transactions and trades also reach the Android app |

## Controls

| Key | Action |
| --- | --- |
| `E` or `Space` | Go up |
| `Q` or `Shift` | Go down |

Ride the central escalator to reach the first floor automatically.

## Tech stack

- **Frontend:** static HTML and vanilla JavaScript, Three.js r128
- **Data and auth:** Supabase (Auth, Postgres with Row-Level Security, Realtime, Edge Functions)
- **Android sync:** Firebase Auth and a named Firestore database
- **Hosting:** Vercel

## Run locally

```bash
git clone https://github.com/PRM-fo/IDT-FINTRIX.git
cd IDT-FINTRIX
python3 -m http.server 8000
```

Open <http://localhost:8000/login.html>. It connects to the hosted Supabase project, so no local database is needed.

## Deploy

Push to `PRM-fo/IDT-FINTRIX` and Vercel deploys using [`vercel.json`](vercel.json). The build step runs `build-env.mjs`, which writes the Firebase environment variables to `firebase-env.js`.

## Android app sync

Sync uses the Firebase project `gen-lang-client-0603982153` and the database `ai-studio-android-fintrix-d3521cd2-0c31-47db-82fc-7c0541eb3282`.

1. In the Firebase Console, open **Project settings → Your apps → Web** and copy `apiKey` and `appId`.
2. Under **Authentication → Settings → Authorized domains**, add `fin-trix.vercel.app` and `localhost`.
3. Provide the two values in one of these ways:
   - Set `NEXT_PUBLIC_FIREBASE_API_KEY` and `NEXT_PUBLIC_FIREBASE_APP_ID` in Vercel, then redeploy.
   - Paste them into the **Android App Sync** card in the app's Bank panel.
4. Click **Sign in with Google to Sync Android**, using the same account as on your phone.

Transactions are written to `/users/{uid}/transactions` in the format the Android app expects.

## Project structure

| Path | Purpose |
| --- | --- |
| `index.html` | 3D simulation and HUD |
| `login.html` | Sign in and sign up |
| `aura-store.js` | Supabase data layer |
| `fintrix-firebase.js` | Android sync |
| `supabase-config.js` | Supabase URL and publishable key |
| `firebase-config.js` | Firebase web config |
| `supabase/` | Email templates and welcome-email function |
| `lib/` | TypeScript reference modules |
| `server.py` | Legacy SQLite backend, not used by the current app |

## Notes

- Only publishable keys belong in this repo. Never commit a Supabase `service_role` key.
- The database schema is not included, so using your own Supabase project means creating the tables and policies yourself.
- For demos only, you can skip email confirmation: **Supabase → Authentication → Sign In / Providers → Email → Confirm email** (off).
