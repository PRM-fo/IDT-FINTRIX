"use client";

import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import {
  FINTRIX_DATABASE_ID,
  getFintrixAuth,
  getFintrixDb,
  googleProvider,
} from "./firebaseClient";

export type FintrixTransactionType = "INCOME" | "EXPENSE";
export type FintrixCurrency = "USD" | "EUR" | "GBP" | "JPY" | "INR" | "CAD" | "AUD";
export type FintrixExpenseCategory =
  | "HOUSING" | "FOOD" | "TRANSIT" | "SHOPPING" | "MEDIA" | "UTILITIES" | "HEALTH" | "OTHER_EXPENSE";
export type FintrixIncomeCategory = "SALARY" | "FREELANCE" | "INVESTMENT" | "OTHER_INCOME";
export type FintrixCategory = FintrixExpenseCategory | FintrixIncomeCategory;
export type FintrixGoalCategory =
  | "EMERGENCY" | "HOME" | "TRAVEL" | "INVESTMENT" | "TECH" | "EDUCATION" | "OTHER";

const MAX_MONETARY_AMOUNT = 10_000_000;
const MAX_GOAL_AMOUNT = 100_000_000;
const MIN_BALANCE = -10_000_000;
const MAX_BALANCE = 100_000_000;
const MIN_DATE_MILLIS = 946_684_800_000; // 2000-01-01
const MAX_DATE_MILLIS = 4_102_444_800_000; // 2100-01-01

const VALID_EXPENSE_CATEGORIES = new Set<FintrixExpenseCategory>([
  "HOUSING", "FOOD", "TRANSIT", "SHOPPING", "MEDIA", "UTILITIES", "HEALTH", "OTHER_EXPENSE",
]);
const VALID_INCOME_CATEGORIES = new Set<FintrixIncomeCategory>([
  "SALARY", "FREELANCE", "INVESTMENT", "OTHER_INCOME",
]);
const VALID_CURRENCIES = new Set<FintrixCurrency>(["USD", "EUR", "GBP", "JPY", "INR", "CAD", "AUD"]);
const VALID_GOAL_CATEGORIES = new Set<FintrixGoalCategory>([
  "EMERGENCY", "HOME", "TRAVEL", "INVESTMENT", "TECH", "EDUCATION", "OTHER",
]);

function assertAllowedKeys(payload: Record<string, unknown>, allowed: string[], label: string): void {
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

export function normalizeFintrixCategory(
  rawCategory: string | undefined,
  type: FintrixTransactionType
): FintrixCategory {
  const key = (rawCategory ?? "").trim().toUpperCase();
  if (type === "INCOME") {
    if (VALID_INCOME_CATEGORIES.has(key as FintrixIncomeCategory)) return key as FintrixIncomeCategory;
    if (key.includes("SAL") || key.includes("PAY")) return "SALARY";
    if (key.includes("FREE") || key.includes("CLIENT") || key.includes("GIG")) return "FREELANCE";
    if (key.includes("INV") || key.includes("DIV") || key.includes("STOCK")) return "INVESTMENT";
    return "OTHER_INCOME";
  }
  if (VALID_EXPENSE_CATEGORIES.has(key as FintrixExpenseCategory)) return key as FintrixExpenseCategory;
  if (key.includes("RENT") || key.includes("HOME") || key.includes("HOUSE") || key.includes("MORT")) return "HOUSING";
  if (key.includes("FOOD") || key.includes("DIN") || key.includes("GROCER") || key.includes("COFFEE")) return "FOOD";
  if (key.includes("TRANS") || key.includes("UBER") || key.includes("GAS") || key.includes("CAR") || key.includes("TRAVEL")) return "TRANSIT";
  if (key.includes("SHOP") || key.includes("RETAIL") || key.includes("CLOTH") || key.includes("APPAREL") || key.includes("STYLE") || key.includes("AMZN")) return "SHOPPING";
  if (key.includes("MEDIA") || key.includes("SUB") || key.includes("STREAM") || key.includes("MUSIC") || key.includes("GAME") || key.includes("ELECTRON") || key.includes("NETFLIX")) return "MEDIA";
  if (key.includes("UTIL") || key.includes("BILL") || key.includes("ELEC") || key.includes("WATER") || key.includes("NET")) return "UTILITIES";
  if (key.includes("HEALTH") || key.includes("MED") || key.includes("GYM") || key.includes("PHARM")) return "HEALTH";
  return "OTHER_EXPENSE";
}

export async function signInWithFintrixGoogle(): Promise<User> {
  const result = await signInWithPopup(getFintrixAuth(), googleProvider);
  return result.user;
}

export async function signOutFromFintrix(): Promise<void> {
  await signOut(getFintrixAuth());
}

export function subscribeFintrixAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(getFintrixAuth(), callback);
}

export interface SyncTransactionInput {
  title: string;
  amount: number;
  type: FintrixTransactionType;
  category?: string;
  dateMillis?: number;
  note?: string;
}

export type SyncResult =
  | { ok: true; documentId: string; databaseId: string; uid: string }
  | { ok: false; error: string };

export async function syncTransaction(input: SyncTransactionInput): Promise<SyncResult> {
  try {
    const user = getFintrixAuth().currentUser;
    if (!user) {
      const error = "Signed out of Google. Sign in with the same Google account used on the Fintrix Android app.";
      console.error("[FintrixFirebase] syncTransaction:", error);
      return { ok: false, error };
    }
    const title = input.title.trim().slice(0, 80);
    if (!title) return { ok: false, error: "Title is required (1–80 chars)." };

    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) {
      return { ok: false, error: "Amount must be > 0 and <= 10,000,000." };
    }

    const category = normalizeFintrixCategory(input.category, input.type);
    const rawDate = Math.trunc(input.dateMillis ?? Date.now());
    const dateMillis = Math.min(Math.max(rawDate, MIN_DATE_MILLIS), MAX_DATE_MILLIS);
    const cleanNote = input.note?.trim().slice(0, 200);

    const payload: Record<string, unknown> = {
      userId: user.uid,
      title,
      amount,
      type: input.type,
      category,
      dateMillis,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNote && cleanNote.length > 0) payload.note = cleanNote;

    assertAllowedKeys(
      payload,
      ["userId", "title", "amount", "type", "category", "dateMillis", "createdAt", "updatedAt", "note"],
      "transaction"
    );

    const docRef = await addDoc(collection(getFintrixDb(), "users", user.uid, "transactions"), payload);
    return { ok: true, documentId: docRef.id, databaseId: FINTRIX_DATABASE_ID, uid: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Failed to sync transaction.";
    console.error("[FintrixFirebase] syncTransaction failed:", err);
    return { ok: false, error };
  }
}

export async function syncSimulatedPurchase(params: {
  merchant: string;
  amount: number;
  category?: string;
  note?: string;
  dateMillis?: number;
}): Promise<SyncResult> {
  return syncTransaction({
    title: params.merchant,
    amount: params.amount,
    type: "EXPENSE",
    category: params.category,
    dateMillis: params.dateMillis,
    note: params.note ?? "Simulated on web",
  });
}

export async function syncUserProfile(input: {
  displayName: string;
  currency: FintrixCurrency;
  monthlyBudget: number;
  startingBalance: number;
  savingsGoalRate: number;
  email?: string;
}): Promise<SyncResult> {
  try {
    const user = getFintrixAuth().currentUser;
    if (!user) return { ok: false, error: "Sign in with Google first." };
    const displayName = input.displayName.trim().slice(0, 80);
    if (!displayName) return { ok: false, error: "displayName is required (1–80 chars)." };
    if (!VALID_CURRENCIES.has(input.currency)) return { ok: false, error: "Invalid currency code." };
    if (!(input.monthlyBudget > 0 && input.monthlyBudget <= MAX_MONETARY_AMOUNT)) return { ok: false, error: "monthlyBudget out of bounds." };
    if (!(input.startingBalance >= MIN_BALANCE && input.startingBalance <= MAX_BALANCE)) return { ok: false, error: "startingBalance out of bounds." };
    const savingsGoalRate = Math.trunc(input.savingsGoalRate);
    if (savingsGoalRate < 0 || savingsGoalRate > 100) return { ok: false, error: "savingsGoalRate must be 0..100." };

    const payload: Record<string, unknown> = {
      userId: user.uid,
      displayName,
      currency: input.currency,
      monthlyBudget: Number(input.monthlyBudget),
      startingBalance: Number(input.startingBalance),
      savingsGoalRate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const email = input.email?.trim().slice(0, 120);
    if (email) payload.email = email;

    assertAllowedKeys(
      payload,
      ["userId", "displayName", "currency", "monthlyBudget", "startingBalance", "savingsGoalRate", "createdAt", "updatedAt", "email"],
      "userProfile"
    );

    await setDoc(doc(getFintrixDb(), "users", user.uid), payload, { merge: true });
    return { ok: true, documentId: user.uid, databaseId: FINTRIX_DATABASE_ID, uid: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Failed to sync user profile.";
    console.error("[FintrixFirebase] syncUserProfile failed:", err);
    return { ok: false, error };
  }
}

export async function syncGoal(input: {
  name: string;
  targetAmount: number;
  currentAmount: number;
  category: FintrixGoalCategory;
}): Promise<SyncResult> {
  try {
    const user = getFintrixAuth().currentUser;
    if (!user) return { ok: false, error: "Sign in with Google first." };
    const name = input.name.trim().slice(0, 60);
    if (!name) return { ok: false, error: "Goal name is required (1–60 chars)." };
    if (!(input.targetAmount > 0 && input.targetAmount <= MAX_GOAL_AMOUNT)) return { ok: false, error: "targetAmount out of bounds." };
    if (!(input.currentAmount >= 0 && input.currentAmount <= MAX_GOAL_AMOUNT)) return { ok: false, error: "currentAmount out of bounds." };
    if (!VALID_GOAL_CATEGORIES.has(input.category)) return { ok: false, error: "Invalid goal category." };

    const payload: Record<string, unknown> = {
      userId: user.uid,
      name,
      targetAmount: Number(input.targetAmount),
      currentAmount: Number(input.currentAmount),
      category: input.category,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    assertAllowedKeys(payload, ["userId", "name", "targetAmount", "currentAmount", "category", "createdAt", "updatedAt"], "goal");
    const docRef = await addDoc(collection(getFintrixDb(), "users", user.uid, "goals"), payload);
    return { ok: true, documentId: docRef.id, databaseId: FINTRIX_DATABASE_ID, uid: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Failed to sync goal.";
    console.error("[FintrixFirebase] syncGoal failed:", err);
    return { ok: false, error };
  }
}

export async function syncBudget(input: {
  category: FintrixExpenseCategory;
  monthlyLimit: number;
}): Promise<SyncResult> {
  try {
    const user = getFintrixAuth().currentUser;
    if (!user) return { ok: false, error: "Sign in with Google first." };
    if (!VALID_EXPENSE_CATEGORIES.has(input.category)) return { ok: false, error: "Invalid expense category." };
    if (!(input.monthlyLimit > 0 && input.monthlyLimit <= MAX_MONETARY_AMOUNT)) return { ok: false, error: "monthlyLimit out of bounds." };

    const payload: Record<string, unknown> = {
      userId: user.uid,
      category: input.category,
      monthlyLimit: Number(input.monthlyLimit),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    assertAllowedKeys(payload, ["userId", "category", "monthlyLimit", "createdAt", "updatedAt"], "budget");
    const docRef = await addDoc(collection(getFintrixDb(), "users", user.uid, "budgets"), payload);
    return { ok: true, documentId: docRef.id, databaseId: FINTRIX_DATABASE_ID, uid: user.uid };
  } catch (err) {
    const error = err instanceof Error ? err.message : "Failed to sync budget.";
    console.error("[FintrixFirebase] syncBudget failed:", err);
    return { ok: false, error };
  }
}

export function subscribeTransactions(
  onData: (rows: Array<Record<string, unknown> & { id: string }>) => void,
  onError?: (err: Error) => void
): () => void {
  const user = getFintrixAuth().currentUser;
  if (!user) return () => {};
  const q = query(
    collection(getFintrixDb(), "users", user.uid, "transactions"),
    orderBy("dateMillis", "desc"),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => {
      console.error("[FintrixFirebase] onSnapshot error:", err);
      onError?.(err);
    }
  );
}
