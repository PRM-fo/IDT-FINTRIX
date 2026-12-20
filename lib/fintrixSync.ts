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
  serverTimestamp,
} from "firebase/firestore";
import { getFintrixAuth, getFintrixDb, googleProvider } from "./firebaseClient";

export type FintrixTransactionType = "INCOME" | "EXPENSE";

export type FintrixExpenseCategory =
  | "HOUSING"
  | "FOOD"
  | "TRANSIT"
  | "SHOPPING"
  | "MEDIA"
  | "UTILITIES"
  | "HEALTH"
  | "OTHER_EXPENSE";

export type FintrixIncomeCategory =
  | "SALARY"
  | "FREELANCE"
  | "INVESTMENT"
  | "OTHER_INCOME";

export type FintrixCategory = FintrixExpenseCategory | FintrixIncomeCategory;

const MAX_MONETARY_AMOUNT = 10_000_000;
const MIN_DATE_MILLIS = 946_684_800_000; // 2000-01-01
const MAX_DATE_MILLIS = 4_102_444_800_000; // 2100-01-01

const VALID_EXPENSE_CATEGORIES = new Set<FintrixExpenseCategory>([
  "HOUSING",
  "FOOD",
  "TRANSIT",
  "SHOPPING",
  "MEDIA",
  "UTILITIES",
  "HEALTH",
  "OTHER_EXPENSE",
]);

const VALID_INCOME_CATEGORIES = new Set<FintrixIncomeCategory>([
  "SALARY",
  "FREELANCE",
  "INVESTMENT",
  "OTHER_INCOME",
]);

/**
 * Maps free-form website category labels to the exact enums enforced
 * by Fintrix's Firestore security rules and Android app.
 */
export function normalizeFintrixCategory(
  rawCategory: string | undefined,
  type: FintrixTransactionType
): FintrixCategory {
  const key = (rawCategory ?? "").trim().toUpperCase();

  if (type === "INCOME") {
    if (VALID_INCOME_CATEGORIES.has(key as FintrixIncomeCategory)) {
      return key as FintrixIncomeCategory;
    }
    if (key.includes("SAL") || key.includes("PAY")) return "SALARY";
    if (key.includes("FREE") || key.includes("CLIENT") || key.includes("GIG")) return "FREELANCE";
    if (key.includes("INV") || key.includes("DIV") || key.includes("STOCK")) return "INVESTMENT";
    return "OTHER_INCOME";
  }

  if (VALID_EXPENSE_CATEGORIES.has(key as FintrixExpenseCategory)) {
    return key as FintrixExpenseCategory;
  }
  if (key.includes("RENT") || key.includes("HOME") || key.includes("HOUSE") || key.includes("MORT")) {
    return "HOUSING";
  }
  if (key.includes("FOOD") || key.includes("DIN") || key.includes("GROCER") || key.includes("COFFEE")) {
    return "FOOD";
  }
  if (key.includes("TRANS") || key.includes("UBER") || key.includes("GAS") || key.includes("CAR") || key.includes("TRAVEL")) {
    return "TRANSIT";
  }
  if (key.includes("SHOP") || key.includes("RETAIL") || key.includes("CLOTH") || key.includes("AMZN")) {
    return "SHOPPING";
  }
  if (key.includes("MEDIA") || key.includes("SUB") || key.includes("STREAM") || key.includes("MUSIC") || key.includes("GAME")) {
    return "MEDIA";
  }
  if (key.includes("UTIL") || key.includes("BILL") || key.includes("ELEC") || key.includes("WATER") || key.includes("NET")) {
    return "UTILITIES";
  }
  if (key.includes("HEALTH") || key.includes("MED") || key.includes("GYM") || key.includes("PHARM")) {
    return "HEALTH";
  }
  return "OTHER_EXPENSE";
}

export async function signInWithFintrixGoogle(): Promise<User> {
  const result = await signInWithPopup(getFintrixAuth(), googleProvider);
  return result.user;
}

export async function signOutFromFintrix(): Promise<void> {
  await signOut(getFintrixAuth());
}

export function subscribeFintrixAuth(
  callback: (user: User | null) => void
): () => void {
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
  | { ok: true; documentId: string }
  | { ok: false; error: string };

/**
 * Writes a transaction strictly matching Fintrix's Firestore security rules
 * and Android @DocumentId model (no `id` property, no explicit `null` note,
 * serverTimestamp() for createdAt/updatedAt).
 */
export async function syncTransaction(
  input: SyncTransactionInput
): Promise<SyncResult> {
  try {
    const user = getFintrixAuth().currentUser;
    if (!user) {
      return {
        ok: false,
        error: "Please sign in with the same Google account used on the Fintrix Android app.",
      };
    }

    const title = input.title.trim().slice(0, 80);
    if (!title) {
      return { ok: false, error: "Title is required." };
    }

    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONETARY_AMOUNT) {
      return {
        ok: false,
        error: "Amount must be greater than 0 and at most 10,000,000.",
      };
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

    // Security rules disallow explicit null on optional `note` — omit when empty.
    if (cleanNote && cleanNote.length > 0) {
      payload.note = cleanNote;
    }

    const docRef = await addDoc(
      collection(getFintrixDb(), "users", user.uid, "transactions"),
      payload
    );

    return { ok: true, documentId: docRef.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync transaction.";
    return { ok: false, error: message };
  }
}

/**
 * Convenience wrapper for your website's purchase simulator button.
 * Mixes directly into the Android app's real balance, trends, budgets, and activity feed.
 */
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
