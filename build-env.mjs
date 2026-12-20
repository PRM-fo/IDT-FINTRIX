/**
 * FINTRIX — Vercel Build-Time Environment Injector (Static HTML/JS site)
 *
 * Because this repository has no package.json / Next.js / Vite bundler,
 * Vercel does NOT replace `process.env.NEXT_PUBLIC_*` inside static .js files.
 * This script runs during Vercel's build step (`buildCommand` in vercel.json),
 * reads each env var with literal `process.env.NEXT_PUBLIC_FIREBASE_*` access,
 * and writes `firebase-env.js` into the deployed bundle.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '',
  databaseId: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID || ''
};

const outPath = resolve(process.cwd(), 'firebase-env.js');
const contents =
  `// Auto-generated at build time by build-env.mjs — do NOT commit.\n` +
  `window.FINTRIX_FIREBASE_ENV = ${JSON.stringify(env, null, 2)};\n`;

writeFileSync(outPath, contents, 'utf8');

const present = Object.entries(env)
  .filter(([, v]) => Boolean(v))
  .map(([k]) => k);
const missing = Object.entries(env)
  .filter(([, v]) => !v)
  .map(([k]) => k);

console.log(`[build-env] Wrote firebase-env.js (set: ${present.length}/7${missing.length ? `, missing: ${missing.join(', ')}` : ''})`);
