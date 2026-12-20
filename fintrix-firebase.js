/**
 * FINTRIX — Browser ES-Module Firebase Sync Bridge (matches lib/firebaseClient.ts & lib/fintrixSync.ts)
 * Uses official Firebase v11.1.0 Modular Web SDK over HTTPS (zero build step needed for Vercel).
 *
 * Writes strictly to the shared named Firestore database:
 *   ai-studio-android-fintrix-d3521cd2-0c31-47db-82fc-7c0541eb3282
 * Collection:
 *   /users/{uid}/transactions
 */
import { getApp, getApps, initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
import {
  addDoc,
  collection,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

const MAX_MONETARY_AMOUNT = 10_000_000;
const MIN_DATE_MILLIS = 946_684_800_000; // 2000-01-01
const MAX_DATE_MILLIS = 4_102_444_800_000; // 2100-01-01

const VALID_EXPENSE_CATEGORIES = new Set([
  'HOUSING', 'FOOD', 'TRANSIT', 'SHOPPING', 'MEDIA', 'UTILITIES', 'HEALTH', 'OTHER_EXPENSE'
]);
const VALID_INCOME_CATEGORIES = new Set([
  'SALARY', 'FREELANCE', 'INVESTMENT', 'OTHER_INCOME'
]);

function normalizeFintrixCategory(rawCategory, type) {
  const key = String(rawCategory || '').trim().toUpperCase();

  if (type === 'INCOME') {
    if (VALID_INCOME_CATEGORIES.has(key)) return key;
    if (key.includes('SAL') || key.includes('PAY')) return 'SALARY';
    if (key.includes('FREE') || key.includes('CLIENT') || key.includes('GIG')) return 'FREELANCE';
    if (key.includes('INV') || key.includes('DIV') || key.includes('STOCK')) return 'INVESTMENT';
    return 'OTHER_INCOME';
  }

  if (VALID_EXPENSE_CATEGORIES.has(key)) return key;
  if (key.includes('RENT') || key.includes('HOME') || key.includes('HOUSE') || key.includes('MORT')) return 'HOUSING';
  if (key.includes('FOOD') || key.includes('DIN') || key.includes('GROCER') || key.includes('COFFEE')) return 'FOOD';
  if (key.includes('TRANS') || key.includes('UBER') || key.includes('GAS') || key.includes('CAR') || key.includes('TRAVEL')) return 'TRANSIT';
  if (key.includes('SHOP') || key.includes('RETAIL') || key.includes('CLOTH') || key.includes('APPAREL') || key.includes('STYLE') || key.includes('AMZN')) return 'SHOPPING';
  if (key.includes('MEDIA') || key.includes('SUB') || key.includes('STREAM') || key.includes('MUSIC') || key.includes('GAME') || key.includes('ELECTRON')) return 'MEDIA';
  if (key.includes('UTIL') || key.includes('BILL') || key.includes('ELEC') || key.includes('WATER') || key.includes('NET')) return 'UTILITIES';
  if (key.includes('HEALTH') || key.includes('MED') || key.includes('GYM') || key.includes('PHARM')) return 'HEALTH';
  return 'OTHER_EXPENSE';
}

let cachedApp = null;
let cachedAuth = null;
let cachedDb = null;
let txUnsub = null;
let authListeners = new Set();
let currentUser = null;

function readConfig() {
  const helpers = window.FINTRIX_FIREBASE_HELPERS;
  return helpers ? helpers.getConfig() : window.FINTRIX_FIREBASE || {};
}

function isConfigured() {
  const cfg = readConfig();
  return Boolean(cfg.apiKey && cfg.appId && cfg.projectId && cfg.databaseId);
}

function ensureReady() {
  const cfg = readConfig();
  if (!cfg.databaseId) {
    throw new Error('Missing Firebase databaseId. Set it to the Fintrix named Firestore database ID so web writes sync with the Android app.');
  }
  if (!cfg.apiKey || !cfg.appId) {
    throw new Error('Firebase Web apiKey & appId are not configured yet. Add them in firebase-config.js or via the Android Sync setup dialog.');
  }
  if (!cachedApp) {
    const firebaseConfig = {
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId
    };
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  if (!cachedAuth) cachedAuth = getAuth(cachedApp);
  if (!cachedDb) {
    // STRICTLY pass the shared named Firestore database ID (NEVER omit!).
    cachedDb = getFirestore(cachedApp, cfg.databaseId);
  }
  return { app: cachedApp, auth: cachedAuth, db: cachedDb };
}

function attachAuthWatcher() {
  if (!isConfigured()) return;
  try {
    const { auth } = ensureReady();
    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      authListeners.forEach((cb) => {
        try { cb(currentUser); } catch (_) {}
      });
    });
  } catch (err) {
    console.warn('[FintrixFirebase] Auth init skipped:', err.message);
  }
}

async function signInWithFintrixGoogle() {
  const { auth } = ensureReady();
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  currentUser = result.user;
  return result.user;
}

async function signOutFromFintrix() {
  if (!isConfigured()) return;
  const { auth } = ensureReady();
  if (txUnsub) { try { txUnsub(); } catch (_) {} txUnsub = null; }
  await signOut(auth);
  currentUser = null;
}

function subscribeFintrixAuth(callback) {
  authListeners.add(callback);
  callback(currentUser);
  return () => authListeners.delete(callback);
}

function getCurrentUser() {
  return currentUser;
}

/**
 * Writes a transaction strictly matching Fintrix's Firestore security rules
 * and Android @DocumentId model (no `id` property, omit empty `note`,
 * serverTimestamp() for createdAt/updatedAt).
 */
async function syncTransaction(input) {
  try {
    if (!isConfigured()) {
      return { ok: false, error: 'Firebase Web config (apiKey/appId) not set yet.' };
    }
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) {
      return {
        ok: false,
        error: 'Please sign in with the same Google account used on the Fintrix Android app.'
      };
    }

    const title = String(input.title || '').trim().slice(0, 80);
    if (!title) return { ok: false, error: 'Title is required.' };

    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) {
      return { ok: false, error: 'Amount must be greater than 0 and at most 10,000,000.' };
    }

    const type = input.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const category = normalizeFintrixCategory(input.category, type);
    const rawDate = Math.trunc(input.dateMillis ?? Date.now());
    const dateMillis = Math.min(Math.max(rawDate, MIN_DATE_MILLIS), MAX_DATE_MILLIS);
    const cleanNote = input.note ? String(input.note).trim().slice(0, 200) : '';

    const payload = {
      userId: user.uid,
      title,
      amount,
      type,
      category,
      dateMillis,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    // Security rules disallow explicit null on optional `note` — omit when empty.
    if (cleanNote.length > 0) {
      payload.note = cleanNote;
    }

    const docRef = await addDoc(collection(db, 'users', user.uid, 'transactions'), payload);
    return { ok: true, documentId: docRef.id };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to sync transaction.' };
  }
}

async function syncSimulatedPurchase(params) {
  return syncTransaction({
    title: params.merchant,
    amount: params.amount,
    type: 'EXPENSE',
    category: params.category,
    dateMillis: params.dateMillis,
    note: params.note || 'Simulated on web'
  });
}

function subscribeAndroidTransactions(callback) {
  if (txUnsub) { try { txUnsub(); } catch (_) {} txUnsub = null; }
  if (!isConfigured() || !currentUser) return () => {};
  try {
    const { db } = ensureReady();
    const q = query(
      collection(db, 'users', currentUser.uid, 'transactions'),
      orderBy('dateMillis', 'desc'),
      limit(60)
    );
    txUnsub = onSnapshot(q, (snap) => {
      const items = snap.docs.map((doc) => {
        const d = doc.data();
        return {
          id: `fb-${doc.id}`,
          firestoreId: doc.id,
          name: d.title || 'Android Entry',
          amount: d.type === 'INCOME' ? -Number(d.amount || 0) : Number(d.amount || 0),
          category: d.category || 'OTHER_EXPENSE',
          dateMillis: Number(d.dateMillis || Date.now()),
          time: new Date(Number(d.dateMillis || Date.now())).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          timestamp: Number(d.dateMillis || Date.now()),
          note: d.note || '',
          source: 'android',
          syncStatus: 'synced'
        };
      });
      callback(items);
    }, (err) => {
      console.warn('[FintrixFirebase] Snapshot error:', err.message);
    });
    return () => { if (txUnsub) { txUnsub(); txUnsub = null; } };
  } catch (err) {
    console.warn('[FintrixFirebase] Subscribe failed:', err.message);
    return () => {};
  }
}

window.FintrixFirebase = {
  isConfigured,
  getCurrentUser,
  normalizeFintrixCategory,
  signInWithFintrixGoogle,
  signOutFromFintrix,
  subscribeFintrixAuth,
  syncTransaction,
  syncSimulatedPurchase,
  subscribeAndroidTransactions
};

attachAuthWatcher();
window.dispatchEvent(new CustomEvent('fintrix-firebase-ready'));
