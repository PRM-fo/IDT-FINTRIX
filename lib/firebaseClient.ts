"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

const FINTRIX_APP_NAME = "fintrix";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const FINTRIX_DATABASE_ID = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID ?? "";

export function getMissingFintrixEnvVars(): string[] {
  const missing: string[] = [];
  if (!firebaseConfig.apiKey) missing.push("NEXT_PUBLIC_FIREBASE_API_KEY");
  if (!firebaseConfig.authDomain) missing.push("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN");
  if (!firebaseConfig.projectId) missing.push("NEXT_PUBLIC_FIREBASE_PROJECT_ID");
  if (!firebaseConfig.storageBucket) missing.push("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET");
  if (!firebaseConfig.messagingSenderId) missing.push("NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID");
  if (!firebaseConfig.appId) missing.push("NEXT_PUBLIC_FIREBASE_APP_ID");
  if (!FINTRIX_DATABASE_ID) missing.push("NEXT_PUBLIC_FIREBASE_DATABASE_ID");
  return missing;
}

function assertFintrixConfig(): void {
  const missing = getMissingFintrixEnvVars();
  if (missing.length > 0) {
    const msg = `Missing required Fintrix Firebase environment variable(s): ${missing.join(", ")}. Always set NEXT_PUBLIC_FIREBASE_DATABASE_ID to the shared named Firestore database ID so web writes sync with the Android app.`;
    console.error("[FintrixFirebase]", msg);
    throw new Error(msg);
  }
}

let cachedApp: FirebaseApp | undefined;
let cachedAuth: Auth | undefined;
let cachedDb: Firestore | undefined;

/**
 * Uses a dedicated named app instance ("fintrix") so it never collides
 * with any other Firebase app initialized in the same project.
 */
export function getFintrixApp(): FirebaseApp {
  if (!cachedApp) {
    assertFintrixConfig();
    const existing = getApps().find((a) => a.name === FINTRIX_APP_NAME);
    cachedApp = existing ?? initializeApp(firebaseConfig, FINTRIX_APP_NAME);
  }
  return cachedApp;
}

export function getFintrixAuth(): Auth {
  if (!cachedAuth) {
    cachedAuth = getAuth(getFintrixApp());
  }
  return cachedAuth;
}

/**
 * Connects strictly to the shared named Firestore database.
 * NEVER call getFirestore(app) without databaseId — that writes to (default)
 * and will not appear in the Fintrix Android app.
 */
export function getFintrixDb(): Firestore {
  if (!cachedDb) {
    assertFintrixConfig();
    cachedDb = getFirestore(getFintrixApp(), process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID as string);
  }
  return cachedDb;
}

export const googleProvider = new GoogleAuthProvider();
