/**
 * FINTRIX — Browser ES-Module Firebase Sync Bridge (matches lib/firebaseClient.ts & lib/fintrixSync.ts)
 * Uses official Firebase v11.1.0 Modular Web SDK over HTTPS (zero build step needed for Vercel).
 *
 * - Dedicated named Firebase app instance ("fintrix") so it never collides with other apps.
 * - Strictly passes the named Firestore database ID:
 *     ai-studio-android-fintrix-d3521cd2-0c31-47db-82fc-7c0541eb3282
 * - Google Sign-In ONLY (GoogleAuthProvider + signInWithPopup).
 * - Strict hasAll / hasOnly schema validation matching Fintrix's Firestore security rules.
 * - Surfaces REAL sync diagnostics (state, copyable uid, active databaseId, console.error + UI error).
 */
import { getApps, initializeApp } from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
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
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';

const FINTRIX_APP_NAME = 'fintrix';
const OPENING_BALANCE_DOC_ID = 'web-opening-balance';
const PENDING_WEB_TRADES_KEY = 'fintrix_pending_web_trades_v1';
const MAX_MONETARY_AMOUNT = 10_000_000;
const MAX_GOAL_AMOUNT = 100_000_000;
const MIN_BALANCE = -10_000_000;
const MAX_BALANCE = 100_000_000;
const MIN_DATE_MILLIS = 946_684_800_000; // 2000-01-01
const MAX_DATE_MILLIS = 4_102_444_800_000; // 2100-01-01

const VALID_EXPENSE_CATEGORIES = new Set([
  'HOUSING', 'FOOD', 'TRANSIT', 'SHOPPING', 'MEDIA', 'UTILITIES', 'HEALTH', 'OTHER_EXPENSE'
]);
const VALID_INCOME_CATEGORIES = new Set([
  'SALARY', 'FREELANCE', 'INVESTMENT', 'OTHER_INCOME'
]);
const VALID_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'INR', 'CAD', 'AUD']);
const VALID_GOAL_CATEGORIES = new Set([
  'EMERGENCY', 'HOME', 'TRAVEL', 'INVESTMENT', 'TECH', 'EDUCATION', 'OTHER'
]);

function assertAllowedKeys(payload, allowed, label) {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(payload)) {
    if (!allowedSet.has(key)) {
      throw new Error(`Forbidden extra field "${key}" on ${label} payload.`);
    }
    if (payload[key] === undefined || payload[key] === null) {
      throw new Error(`Field "${key}" on ${label} must not be null or undefined.`);
    }
  }
}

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
  if (key.includes('MEDIA') || key.includes('SUB') || key.includes('STREAM') || key.includes('MUSIC') || key.includes('GAME') || key.includes('ELECTRON') || key.includes('NETFLIX')) return 'MEDIA';
  if (key.includes('UTIL') || key.includes('BILL') || key.includes('ELEC') || key.includes('WATER') || key.includes('NET')) return 'UTILITIES';
  if (key.includes('HEALTH') || key.includes('MED') || key.includes('GYM') || key.includes('PHARM')) return 'HEALTH';
  return 'OTHER_EXPENSE';
}

let cachedApp = null;
let cachedAuth = null;
let cachedDb = null;
let txUnsub = null;
let tradeUnsub = null;
let currentUser = null;
const authListeners = new Set();
const statusListeners = new Set();

function readConfig() {
  const helpers = window.FINTRIX_FIREBASE_HELPERS;
  return helpers ? helpers.getConfig() : window.FINTRIX_FIREBASE || {};
}

function getMissingKeys() {
  const cfg = readConfig();
  const missing = [];
  if (!cfg.apiKey) missing.push('NEXT_PUBLIC_FIREBASE_API_KEY');
  if (!cfg.appId) missing.push('NEXT_PUBLIC_FIREBASE_APP_ID');
  if (!cfg.projectId) missing.push('NEXT_PUBLIC_FIREBASE_PROJECT_ID');
  if (!cfg.databaseId) missing.push('NEXT_PUBLIC_FIREBASE_DATABASE_ID');
  return missing;
}

function isConfigured() {
  return getMissingKeys().length === 0;
}

const syncStatus = {
  state: isConfigured() ? 'signed_out' : 'unconfigured',
  uid: null,
  email: null,
  databaseId: readConfig().databaseId || '',
  missingKeys: getMissingKeys(),
  lastError: isConfigured() ? null : `Missing Firebase config: ${getMissingKeys().join(', ')}`,
  lastSyncedDocId: null,
  lastSyncedAt: null
};

function emitStatus(patch) {
  Object.assign(syncStatus, patch || {});
  syncStatus.missingKeys = getMissingKeys();
  syncStatus.databaseId = readConfig().databaseId || '';
  const snapshot = { ...syncStatus };
  statusListeners.forEach((cb) => {
    try { cb(snapshot); } catch (_) {}
  });
  window.dispatchEvent(new CustomEvent('fintrix-sync-status', { detail: snapshot }));
}

function ensureReady() {
  const cfg = readConfig();
  const missing = getMissingKeys();
  if (missing.length > 0) {
    const msg = `Missing Firebase config: ${missing.join(', ')}. Set these so web writes sync to the Fintrix Android app.`;
    console.error('[FintrixFirebase]', msg);
    emitStatus({ state: 'unconfigured', lastError: msg });
    throw new Error(msg);
  }
  if (!cachedApp) {
    const existing = getApps().find((a) => a.name === FINTRIX_APP_NAME);
    const firebaseConfig = {
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket,
      messagingSenderId: cfg.messagingSenderId,
      appId: cfg.appId
    };
    cachedApp = existing || initializeApp(firebaseConfig, FINTRIX_APP_NAME);
  }
  if (!cachedAuth) cachedAuth = getAuth(cachedApp);
  if (!cachedDb) {
    // STRICTLY pass the shared named Firestore database ID (NEVER omit!).
    cachedDb = getFirestore(cachedApp, cfg.databaseId);
  }
  return { app: cachedApp, auth: cachedAuth, db: cachedDb };
}

function attachAuthWatcher() {
  if (!isConfigured()) {
    console.warn('[FintrixFirebase]', syncStatus.lastError);
    emitStatus({});
    return;
  }
  try {
    const { auth } = ensureReady();
    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      emitStatus({
        state: currentUser ? 'connected' : 'signed_out',
        uid: currentUser ? currentUser.uid : null,
        email: currentUser ? currentUser.email : null,
        lastError: null
      });
      authListeners.forEach((cb) => {
        try { cb(currentUser); } catch (_) {}
      });
    });
  } catch (err) {
    console.error('[FintrixFirebase] Auth init error:', err);
    emitStatus({ state: 'error', lastError: err.message });
  }
}

function formatFirebaseAuthError(err) {
  const code = err && typeof err.code === 'string' ? err.code : '';
  if (code) {
    console.error('[FintrixFirebase] Auth error code:', code, err);
  }
  switch (code) {
    case 'auth/unauthorized-domain':
      return 'Add fin-trix.vercel.app in Firebase Auth → Authorized domains';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing. Try again.';
    case 'auth/cancelled-popup-request':
      return 'Another Google sign-in popup is already open. Finish or close it and try again.';
    default:
      return (err && err.message) ? err.message : 'Google Sign-In failed.';
  }
}

async function signInWithFintrixGoogleCredential() {
  try {
    const { auth } = ensureReady();
    emitStatus({ state: 'syncing', lastError: null });
    const provider = new GoogleAuthProvider();
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const idToken = credential && credential.idToken ? credential.idToken : null;
    currentUser = result.user;
    emitStatus({
      state: 'connected',
      uid: currentUser.uid,
      email: currentUser.email,
      lastError: null
    });
    return { user: currentUser, idToken };
  } catch (err) {
    const msg = formatFirebaseAuthError(err);
    console.error('[FintrixFirebase] signInWithFintrixGoogle failed:', (err && err.code) || 'unknown', err);
    emitStatus({ state: isConfigured() ? 'error' : 'unconfigured', lastError: msg });
    const wrapped = new Error(msg);
    if (err && err.code) wrapped.code = err.code;
    throw wrapped;
  }
}

async function signInWithFintrixGoogle() {
  const { user } = await signInWithFintrixGoogleCredential();
  return user;
}

async function signOutFromFintrix() {
  if (!isConfigured()) return;
  const { auth } = ensureReady();
  if (txUnsub) { try { txUnsub(); } catch (_) {} txUnsub = null; }
  if (tradeUnsub) { try { tradeUnsub(); } catch (_) {} tradeUnsub = null; }
  await signOut(auth);
  currentUser = null;
  emitStatus({ state: 'signed_out', uid: null, email: null, lastError: null });
}

function subscribeFintrixAuth(callback) {
  authListeners.add(callback);
  callback(currentUser);
  return () => authListeners.delete(callback);
}

function subscribeSyncStatus(callback) {
  statusListeners.add(callback);
  callback({ ...syncStatus });
  return () => statusListeners.delete(callback);
}

function getSyncStatus() {
  return { ...syncStatus };
}

function getCurrentUser() {
  return currentUser;
}

/**
 * Strictly writes a transaction matching Fintrix's Firestore security rules.
 * Exact allowed keys: userId, title, amount, type, category, dateMillis, createdAt, updatedAt, optional note.
 */
async function syncTransaction(input) {
  try {
    if (!isConfigured()) {
      const error = `Missing Firebase config: ${getMissingKeys().join(', ')}`;
      console.error('[FintrixFirebase] syncTransaction blocked:', error);
      emitStatus({ state: 'unconfigured', lastError: error });
      return { ok: false, error };
    }
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) {
      const error = 'Signed out of Google. Sign in with the same Google account used on the Fintrix Android app.';
      console.warn('[FintrixFirebase] syncTransaction skipped:', error);
      emitStatus({ state: 'signed_out', lastError: error });
      return { ok: false, error };
    }

    emitStatus({ state: 'syncing', lastError: null });
    const title = String(input.title || '').trim().slice(0, 80);
    if (!title) throw new Error('Title is required (1–80 chars).');

    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) {
      throw new Error('Amount must be greater than 0 and at most 10,000,000.');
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
    if (cleanNote.length > 0) payload.note = cleanNote;

    assertAllowedKeys(
      payload,
      ['userId', 'title', 'amount', 'type', 'category', 'dateMillis', 'createdAt', 'updatedAt', 'note'],
      'transaction'
    );

    const docRef = await addDoc(collection(db, 'users', user.uid, 'transactions'), payload);
    const cfg = readConfig();
    emitStatus({
      state: 'connected',
      uid: user.uid,
      email: user.email,
      lastError: null,
      lastSyncedDocId: docRef.id,
      lastSyncedAt: Date.now()
    });
    return { ok: true, documentId: docRef.id, databaseId: cfg.databaseId, uid: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to sync transaction.';
    console.error('[FintrixFirebase] syncTransaction failed:', err);
    emitStatus({ state: 'error', lastError: error });
    return { ok: false, error };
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

/**
 * Sends the one-time opening balance to Android (/users/{uid}/transactions/web-opening-balance).
 *
 * STRICTLY WRITE-ONCE per Firebase uid:
 * - If `alreadySentForUid` is true (persisted in Supabase user_settings), returns immediately with zero Firestore calls.
 * - Otherwise checks Firestore with getDoc; if the doc already exists, NEVER updates or overwrites its amount.
 * - Only creates the doc once with the wallet balance at the moment of the FIRST successful sync.
 */
async function syncOpeningBalance(walletBalance, options = {}) {
  try {
    if (!isConfigured()) {
      const error = `Missing Firebase config: ${getMissingKeys().join(', ')}`;
      return { ok: false, error };
    }
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) {
      return { ok: false, error: 'Signed out of Google. Sign in to sync wallet balance to Android.' };
    }

    if (options && options.alreadySent) {
      return {
        ok: true,
        action: 'already_sent',
        skipped: true,
        documentId: OPENING_BALANCE_DOC_ID,
        uid: user.uid,
        amount: options.sentAmount ?? null
      };
    }

    const numericWallet = Number(walletBalance);
    if (!Number.isFinite(numericWallet) || numericWallet < 0) {
      throw new Error('Wallet balance must be a finite non-negative number.');
    }

    const docRef = doc(db, 'users', user.uid, 'transactions', OPENING_BALANCE_DOC_ID);
    const existingSnap = await getDoc(docRef);
    const cfg = readConfig();

    if (existingSnap.exists()) {
      const existing = existingSnap.data() || {};
      return {
        ok: true,
        action: 'already_exists',
        skipped: true,
        documentId: OPENING_BALANCE_DOC_ID,
        databaseId: cfg.databaseId,
        uid: user.uid,
        amount: Number(existing.amount || 0)
      };
    }

    const openingAmount = Math.round(numericWallet);
    if (openingAmount <= 0 || openingAmount > MAX_MONETARY_AMOUNT) {
      return { ok: true, skipped: true, reason: 'amount_out_of_bounds', amount: openingAmount };
    }

    const dateMillis = Math.min(Math.max(Math.trunc(Date.now()), MIN_DATE_MILLIS), MAX_DATE_MILLIS);
    const payload = {
      userId: user.uid,
      title: 'FINTRIX Web Opening Balance',
      amount: openingAmount,
      type: 'INCOME',
      category: 'OTHER_INCOME',
      dateMillis,
      note: 'One-time opening balance from FINTRIX web',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    assertAllowedKeys(
      payload,
      ['userId', 'title', 'amount', 'type', 'category', 'dateMillis', 'createdAt', 'updatedAt', 'note'],
      'transaction'
    );
    await setDoc(docRef, payload);
    emitStatus({
      state: 'connected',
      uid: user.uid,
      email: user.email,
      lastError: null,
      lastSyncedDocId: OPENING_BALANCE_DOC_ID,
      lastSyncedAt: Date.now()
    });
    return {
      ok: true,
      action: 'created',
      documentId: OPENING_BALANCE_DOC_ID,
      databaseId: cfg.databaseId,
      uid: user.uid,
      amount: openingAmount,
      walletBalance: numericWallet
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to sync opening balance.';
    console.error('[FintrixFirebase] syncOpeningBalance failed:', err);
    emitStatus({ state: 'error', lastError: error });
    return { ok: false, error };
  }
}

/**
 * Exports a bank-sync balance adjustment as its own deterministic transaction
 * (/users/{uid}/transactions/web-bank-<syncId>). Never touches web-opening-balance.
 */
async function exportBankSyncDelta(syncId, deltaAmount, note) {
  try {
    if (!isConfigured()) {
      return { ok: false, error: `Missing Firebase config: ${getMissingKeys().join(', ')}` };
    }
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) return { ok: false, error: 'Signed out of Google.' };
    const delta = Math.round(Number(deltaAmount));
    if (!Number.isFinite(delta) || delta === 0) {
      return { ok: true, skipped: true, reason: 'zero_delta' };
    }
    const absAmount = Math.abs(delta);
    if (absAmount > MAX_MONETARY_AMOUNT) {
      return { ok: false, error: 'Bank sync adjustment exceeds maximum allowed amount.' };
    }
    const docId = `web-bank-${String(syncId).replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const docRef = doc(db, 'users', user.uid, 'transactions', docId);
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      return { ok: true, skipped: true, action: 'already_exists', documentId: docId };
    }
    const isIncome = delta > 0;
    const payload = {
      userId: user.uid,
      title: isIncome ? 'Bank Sync Adjustment (+)' : 'Bank Sync Adjustment (−)',
      amount: absAmount,
      type: isIncome ? 'INCOME' : 'EXPENSE',
      category: isIncome ? 'OTHER_INCOME' : 'OTHER_EXPENSE',
      dateMillis: Math.min(Math.max(Math.trunc(Date.now()), MIN_DATE_MILLIS), MAX_DATE_MILLIS),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const cleanNote = note ? String(note).trim().slice(0, 200) : `Bank sync #${syncId}`;
    if (cleanNote) payload.note = cleanNote;
    assertAllowedKeys(
      payload,
      ['userId', 'title', 'amount', 'type', 'category', 'dateMillis', 'createdAt', 'updatedAt', 'note'],
      'bankSyncTransaction'
    );
    await setDoc(docRef, payload);
    return { ok: true, action: 'created', documentId: docId, amount: absAmount, type: payload.type };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to export bank sync adjustment.';
    console.error('[FintrixFirebase] exportBankSyncDelta failed:', err);
    return { ok: false, error };
  }
}

async function syncUserProfile(input) {
  try {
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) return { ok: false, error: 'Sign in with Google first.' };
    const displayName = String(input.displayName || '').trim().slice(0, 80);
    if (!displayName) throw new Error('displayName required (1–80 chars).');
    if (!VALID_CURRENCIES.has(input.currency)) throw new Error('Invalid currency.');
    if (!(input.monthlyBudget > 0 && input.monthlyBudget <= MAX_MONETARY_AMOUNT)) throw new Error('monthlyBudget out of bounds.');
    if (!(input.startingBalance >= MIN_BALANCE && input.startingBalance <= MAX_BALANCE)) throw new Error('startingBalance out of bounds.');
    const savingsGoalRate = Math.trunc(input.savingsGoalRate);
    if (savingsGoalRate < 0 || savingsGoalRate > 100) throw new Error('savingsGoalRate must be 0..100.');

    const payload = {
      userId: user.uid,
      displayName,
      currency: input.currency,
      monthlyBudget: Number(input.monthlyBudget),
      startingBalance: Number(input.startingBalance),
      savingsGoalRate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    const email = input.email ? String(input.email).trim().slice(0, 120) : '';
    if (email) payload.email = email;
    assertAllowedKeys(
      payload,
      ['userId', 'displayName', 'currency', 'monthlyBudget', 'startingBalance', 'savingsGoalRate', 'createdAt', 'updatedAt', 'email'],
      'userProfile'
    );
    await setDoc(doc(db, 'users', user.uid), payload, { merge: true });
    return { ok: true, documentId: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to sync user profile.';
    console.error('[FintrixFirebase] syncUserProfile failed:', err);
    emitStatus({ state: 'error', lastError: error });
    return { ok: false, error };
  }
}

async function syncGoal(input) {
  try {
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) return { ok: false, error: 'Sign in with Google first.' };
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) throw new Error('Goal name required (1–60 chars).');
    if (!(input.targetAmount > 0 && input.targetAmount <= MAX_GOAL_AMOUNT)) throw new Error('targetAmount out of bounds.');
    if (!(input.currentAmount >= 0 && input.currentAmount <= MAX_GOAL_AMOUNT)) throw new Error('currentAmount out of bounds.');
    if (!VALID_GOAL_CATEGORIES.has(input.category)) throw new Error('Invalid goal category.');
    const payload = {
      userId: user.uid, name, targetAmount: Number(input.targetAmount),
      currentAmount: Number(input.currentAmount), category: input.category,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    };
    assertAllowedKeys(payload, ['userId', 'name', 'targetAmount', 'currentAmount', 'category', 'createdAt', 'updatedAt'], 'goal');
    const docRef = await addDoc(collection(db, 'users', user.uid, 'goals'), payload);
    return { ok: true, documentId: docRef.id };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to sync goal.';
    console.error('[FintrixFirebase] syncGoal failed:', err);
    emitStatus({ state: 'error', lastError: error });
    return { ok: false, error };
  }
}

async function syncBudget(input) {
  try {
    const { auth, db } = ensureReady();
    const user = auth.currentUser;
    if (!user) return { ok: false, error: 'Sign in with Google first.' };
    if (!VALID_EXPENSE_CATEGORIES.has(input.category)) throw new Error('Invalid expense category.');
    if (!(input.monthlyLimit > 0 && input.monthlyLimit <= MAX_MONETARY_AMOUNT)) throw new Error('monthlyLimit out of bounds.');
    const payload = {
      userId: user.uid, category: input.category, monthlyLimit: Number(input.monthlyLimit),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    };
    assertAllowedKeys(payload, ['userId', 'category', 'monthlyLimit', 'createdAt', 'updatedAt'], 'budget');
    const docRef = await addDoc(collection(db, 'users', user.uid, 'budgets'), payload);
    return { ok: true, documentId: docRef.id };
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Failed to sync budget.';
    console.error('[FintrixFirebase] syncBudget failed:', err);
    emitStatus({ state: 'error', lastError: error });
    return { ok: false, error };
  }
}

const FIRESTORE_TO_WEB_CATEGORY = {
  HOUSING: 'Housing',
  FOOD: 'Dining & Cafes',
  TRANSIT: 'Transport',
  SHOPPING: 'Style & Apparel',
  MEDIA: 'Electronics',
  UTILITIES: 'Utilities',
  HEALTH: 'Health',
  OTHER_EXPENSE: 'Other',
  SALARY: 'Income',
  FREELANCE: 'Income',
  INVESTMENT: 'Investments',
  OTHER_INCOME: 'Income'
};

function mapFirestoreCategoryToWeb(rawCategory, type) {
  const key = String(rawCategory || '').trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(FIRESTORE_TO_WEB_CATEGORY, key)) {
    return FIRESTORE_TO_WEB_CATEGORY[key];
  }
  console.warn('[FintrixFirebase] Unmapped Firestore category:', rawCategory, 'type:', type);
  return type === 'INCOME' ? 'Income' : 'Other';
}

function shouldSkipWebCreatedDoc(docId, data) {
  if (!docId) return true;
  if (docId.startsWith('web-')) return true;
  if (docId.startsWith('trade-')) return true; // companion cash tx handled by trades listener
  if (data && data.note === 'Simulated on web') return true;
  return false;
}

function readPendingWebTrades() {
  try {
    const raw = window.localStorage.getItem(PENDING_WEB_TRADES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writePendingWebTrades(list) {
  try {
    window.localStorage.setItem(PENDING_WEB_TRADES_KEY, JSON.stringify(list));
  } catch (_) {}
}

function enqueuePendingWebTrade(trade) {
  const queue = readPendingWebTrades().filter((item) => item.id !== trade.id);
  queue.push(trade);
  writePendingWebTrades(queue);
}

function dequeuePendingWebTrade(tradeId) {
  const queue = readPendingWebTrades().filter((item) => item.id !== tradeId);
  writePendingWebTrades(queue);
}

function diagnoseTradeRuleError(err, tradePayload, txPayload) {
  const code = err && err.code ? err.code : '';
  if (code !== 'permission-denied') return '';
  const hints = [];
  if (!Number.isInteger(tradePayload.quantity) || tradePayload.quantity <= 0) hints.push('quantity (must be int > 0)');
  if (!(tradePayload.price > 0) || !(tradePayload.total > 0)) hints.push('price/total (must be > 0)');
  if (tradePayload.side !== 'BUY' && tradePayload.side !== 'SELL') hints.push('side (must be BUY/SELL)');
  if (txPayload.type === 'EXPENSE' && !VALID_EXPENSE_CATEGORIES.has(txPayload.category)) hints.push(`tx.category="${txPayload.category}" (invalid EXPENSE enum)`);
  if (txPayload.type === 'INCOME' && !VALID_INCOME_CATEGORIES.has(txPayload.category)) hints.push(`tx.category="${txPayload.category}" (invalid INCOME enum)`);
  return hints.length
    ? `Likely rejected field(s): ${hints.join(', ')}`
    : 'Rules rejected /trades write — verify users/{uid}/trades rules allow userId, ticker, side, quantity, price, total, dateMillis, createdAt, updatedAt.';
}

/**
 * Atomically exports a web-executed stock trade + companion cash transaction
 * via a single Firestore writeBatch using deterministic IDs (web-<uuid> & trade-web-<uuid>).
 * Queues to localStorage when signed out so no trade is lost.
 */
async function exportWebTrade(tradeInput) {
  if (!tradeInput || !tradeInput.id) {
    return { ok: false, status: 'failed', error: 'Invalid trade input (missing id).' };
  }
  const tradeId = String(tradeInput.id).startsWith('web-') ? String(tradeInput.id) : `web-${tradeInput.id}`;
  const ticker = String(tradeInput.symbol || tradeInput.ticker || '').trim().toUpperCase();
  const side = tradeInput.side === 'SELL' ? 'SELL' : 'BUY';
  const quantity = Math.trunc(Number(tradeInput.shares ?? tradeInput.quantity));
  const price = Number(tradeInput.price);
  const total = Number(tradeInput.total ?? (price * quantity));
  const rawDate = Math.trunc(Number(tradeInput.timestamp ?? tradeInput.dateMillis ?? Date.now()));
  const dateMillis = Math.min(Math.max(rawDate, MIN_DATE_MILLIS), MAX_DATE_MILLIS);

  const normalizedTrade = { id: tradeId, ticker, side, quantity, price: Number(price.toFixed(2)), total: Number(total.toFixed(2)), dateMillis };

  if (!isConfigured()) {
    enqueuePendingWebTrade(normalizedTrade);
    const error = `Missing Firebase config: ${getMissingKeys().join(', ')}`;
    return { ok: false, status: 'pending', queued: true, tradeId, error };
  }

  let auth;
  let db;
  try {
    ({ auth, db } = ensureReady());
  } catch (err) {
    enqueuePendingWebTrade(normalizedTrade);
    return { ok: false, status: 'pending', queued: true, tradeId, error: err.message };
  }

  const user = auth.currentUser;
  if (!user) {
    enqueuePendingWebTrade(normalizedTrade);
    return {
      ok: false,
      status: 'pending',
      queued: true,
      tradeId,
      error: 'Queued until you sign in with Google.'
    };
  }

  let tradePayload;
  let txPayload;
  try {
    if (!ticker) throw new Error('ticker is required.');
    if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('quantity must be an integer > 0.');
    if (!Number.isFinite(price) || price <= 0 || price > MAX_MONETARY_AMOUNT) throw new Error('price must be > 0 and <= 10,000,000.');
    if (!Number.isFinite(total) || total <= 0 || total > MAX_MONETARY_AMOUNT) throw new Error('total must be > 0 and <= 10,000,000.');

    // STRICTLY exact 9 fields for users/{uid}/trades/{tradeId} — no extra fields, no nulls.
    tradePayload = {
      userId: user.uid,
      ticker,
      side,
      quantity,
      price: Number(price.toFixed(2)),
      total: Number(total.toFixed(2)),
      dateMillis,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    assertAllowedKeys(
      tradePayload,
      ['userId', 'ticker', 'side', 'quantity', 'price', 'total', 'dateMillis', 'createdAt', 'updatedAt'],
      'trade'
    );

    // Companion cash transaction: BUY => EXPENSE (OTHER_EXPENSE, since INVESTMENT is an INCOME-only enum in rules), SELL => INCOME (INVESTMENT).
    const txType = side === 'BUY' ? 'EXPENSE' : 'INCOME';
    const txCategory = side === 'BUY' ? 'OTHER_EXPENSE' : 'INVESTMENT';
    const txTitle = `${side} ${quantity} ${ticker}`.slice(0, 80);
    txPayload = {
      userId: user.uid,
      title: txTitle,
      amount: Number(total.toFixed(2)),
      type: txType,
      category: txCategory,
      dateMillis,
      note: 'Trade executed on web',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    assertAllowedKeys(
      txPayload,
      ['userId', 'title', 'amount', 'type', 'category', 'dateMillis', 'createdAt', 'updatedAt', 'note'],
      'tradeTransaction'
    );

    const txDocId = `trade-${tradeId}`;
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', user.uid, 'trades', tradeId), tradePayload);
    batch.set(doc(db, 'users', user.uid, 'transactions', txDocId), txPayload);
    await batch.commit();

    dequeuePendingWebTrade(tradeId);
    emitStatus({
      state: 'connected',
      uid: user.uid,
      email: user.email,
      lastError: null,
      lastSyncedDocId: tradeId,
      lastSyncedAt: Date.now()
    });
    return { ok: true, status: 'synced', tradeId, txDocId };
  } catch (err) {
    const code = err && err.code ? err.code : 'unknown';
    const hint = diagnoseTradeRuleError(err, tradePayload || {}, txPayload || {});
    const msg = `${err && err.message ? err.message : 'Failed to export trade.'} (${code})${hint ? ` — ${hint}` : ''}`;
    console.error('[FintrixFirebase] exportWebTrade failed:', code, { tradeId, tradePayload, txPayload }, err);
    emitStatus({ state: 'error', lastError: msg });
    return { ok: false, status: 'failed', tradeId, code, error: msg };
  }
}

async function flushPendingWebTrades(onEachResult) {
  const queue = readPendingWebTrades();
  if (!queue.length || !isConfigured() || !currentUser) return [];
  const results = [];
  for (const item of queue) {
    const res = await exportWebTrade(item);
    results.push(res);
    if (typeof onEachResult === 'function') onEachResult(item.id, res);
  }
  return results;
}

function subscribeAndroidTrades(callback) {
  if (tradeUnsub) { try { tradeUnsub(); } catch (_) {} tradeUnsub = null; }
  if (!isConfigured() || !currentUser) return () => {};
  try {
    const { db } = ensureReady();
    const q = query(
      collection(db, 'users', currentUser.uid, 'trades'),
      orderBy('dateMillis', 'desc'),
      limit(100)
    );
    tradeUnsub = onSnapshot(
      q,
      (snap) => {
        const changes = [];
        snap.docChanges().forEach((change) => {
          const tradeId = change.doc.id;
          if (!tradeId || tradeId.startsWith('web-')) return;
          const d = change.doc.data() || {};
          const ticker = String(d.ticker || '').trim().toUpperCase();
          const side = String(d.side || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
          const quantity = Math.trunc(Number(d.quantity || 0));
          const price = Number(d.price || 0);
          const total = Number(d.total ?? (price * quantity));
          if (change.type !== 'removed') {
            if (!ticker || !Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0 || !Number.isFinite(total) || total <= 0) {
              console.warn('[FintrixFirebase] Skipping invalid Android trade doc:', tradeId, d);
              return;
            }
          }
          const dm = Number(d.dateMillis || Date.now());
          const safeDm = Number.isFinite(dm) ? Math.trunc(dm) : Date.now();
          changes.push({
            changeType: change.type,
            firestoreId: tradeId,
            id: `fbt-${tradeId}`,
            symbol: ticker,
            side,
            shares: quantity,
            price: Number(price.toFixed(2)),
            total: Number(total.toFixed(2)),
            dateMillis: safeDm,
            time: new Date(safeDm).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            timestamp: safeDm
          });
        });
        emitStatus({ state: 'connected', lastError: null, lastSyncedAt: Date.now() });
        if (typeof callback === 'function' && changes.length > 0) {
          callback(changes);
        }
      },
      (err) => {
        const code = err && err.code ? ` (${err.code})` : '';
        const msg = `Trades listener: ${(err && err.message) ? err.message : 'Firestore error'}${code}`;
        console.error('[FintrixFirebase] trades onSnapshot error:', (err && err.code) || 'unknown', err);
        emitStatus({ state: 'error', lastError: msg });
      }
    );
    return () => { if (tradeUnsub) { tradeUnsub(); tradeUnsub = null; } };
  } catch (err) {
    const code = err && err.code ? ` (${err.code})` : '';
    const msg = `Trades subscribe failed: ${(err && err.message) ? err.message : 'error'}${code}`;
    console.error('[FintrixFirebase] subscribeAndroidTrades failed:', (err && err.code) || 'unknown', err);
    emitStatus({ state: 'error', lastError: msg });
    return () => {};
  }
}

function subscribeAndroidTransactions(callback) {
  if (txUnsub) { try { txUnsub(); } catch (_) {} txUnsub = null; }
  if (!isConfigured() || !currentUser) return () => {};
  try {
    const { db } = ensureReady();
    emitStatus({ state: 'syncing', lastError: null });
    const q = query(
      collection(db, 'users', currentUser.uid, 'transactions'),
      orderBy('dateMillis', 'desc'),
      limit(100)
    );
    txUnsub = onSnapshot(
      q,
      (snap) => {
        const changes = [];
        snap.docChanges().forEach((change) => {
          const docId = change.doc.id;
          const d = change.doc.data() || {};
          if (shouldSkipWebCreatedDoc(docId, d)) return;
          const type = String(d.type || 'EXPENSE').toUpperCase() === 'INCOME' ? 'INCOME' : 'EXPENSE';
          const rawAmount = Number(d.amount || 0);
          if (!Number.isFinite(rawAmount) || rawAmount <= 0) return;
          const dm = Number(d.dateMillis || Date.now());
          const safeDm = Number.isFinite(dm) ? Math.trunc(dm) : Date.now();
          changes.push({
            changeType: change.type, // 'added' | 'modified' | 'removed'
            firestoreId: docId,
            id: `fb-${docId}`,
            type,
            rawAmount: Math.round(rawAmount),
            amount: type === 'INCOME' ? -Math.round(rawAmount) : Math.round(rawAmount),
            name: String(d.title || (type === 'INCOME' ? 'Android Income' : 'Android Expense')).trim().slice(0, 80),
            category: mapFirestoreCategoryToWeb(d.category, type),
            firestoreCategory: String(d.category || ''),
            dateMillis: safeDm,
            time: new Date(safeDm).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            timestamp: safeDm,
            note: d.note ? String(d.note) : '',
            source: 'android',
            syncStatus: 'synced'
          });
        });
        emitStatus({ state: 'connected', lastError: null, lastSyncedAt: Date.now() });
        if (typeof callback === 'function' && changes.length > 0) {
          callback(changes);
        }
      },
      (err) => {
        const code = err && err.code ? ` (${err.code})` : '';
        const msg = `${(err && err.message) ? err.message : 'Firestore listener error'}${code}`;
        console.error('[FintrixFirebase] onSnapshot error:', (err && err.code) || 'unknown', err);
        emitStatus({ state: 'error', lastError: msg });
      }
    );
    return () => { if (txUnsub) { txUnsub(); txUnsub = null; } };
  } catch (err) {
    const code = err && err.code ? ` (${err.code})` : '';
    const msg = `${(err && err.message) ? err.message : 'Subscribe failed'}${code}`;
    console.error('[FintrixFirebase] Subscribe failed:', (err && err.code) || 'unknown', err);
    emitStatus({ state: 'error', lastError: msg });
    return () => {};
  }
}

window.FintrixFirebase = {
  isConfigured,
  getMissingKeys,
  getCurrentUser,
  getSyncStatus,
  subscribeSyncStatus,
  normalizeFintrixCategory,
  getAuthErrorMessage: formatFirebaseAuthError,
  signInWithGoogleCredential: signInWithFintrixGoogleCredential,
  signInWithGoogle: signInWithFintrixGoogle,
  signInWithFintrixGoogle,
  signOutGoogle: signOutFromFintrix,
  signOutFromFintrix,
  subscribeFintrixAuth,
  syncTransaction,
  syncSimulatedPurchase,
  syncOpeningBalance,
  exportBankSyncDelta,
  syncUserProfile,
  syncGoal,
  syncBudget,
  subscribeAndroidTransactions,
  subscribeAndroidTrades,
  exportWebTrade,
  flushPendingWebTrades,
  getPendingWebTradeCount: () => readPendingWebTrades().length,
  mapFirestoreCategoryToWeb,
  shouldSkipWebCreatedDoc
};

attachAuthWatcher();
window.dispatchEvent(new CustomEvent('fintrix-firebase-ready'));
