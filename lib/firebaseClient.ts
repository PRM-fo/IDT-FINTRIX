"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const databaseId = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID;

if (!databaseId) {
  throw new Error(
    "Missing NEXT_PUBLIC_FIREBASE_DATABASE_ID. Set it to the Fintrix named Firestore database ID so web writes sync with the Android app."
  );
}

let cachedApp: FirebaseApp | undefined;
let cachedAuth: Auth | undefined;
let cachedDb: Firestore | undefined;

export function getFintrixApp(): FirebaseApp {
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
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
    cachedDb = getFirestore(getFintrixApp(), databaseId);
  }
  return cachedDb;
}

export const googleProvider = new GoogleAuthProvider();
