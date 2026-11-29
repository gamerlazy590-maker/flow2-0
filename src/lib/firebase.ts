// Firebase initialisation for Flow 2.0 (Vercel version).
//
// Project: "Flow 2 0" (ID flow-2-0), free Spark plan, no billing.
// Email/Password auth; Firestore "(default)" in asia-south1.
// The config (a public client identifier, NOT a secret) lives in
// src/firebase-config.ts. Data access is protected by Firestore rules
// (see firestore.rules in the project root), not by this key.
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { firebaseConfig } from "../firebase-config";

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

/** The site owner / admin account. Admin is decided by email, never by a client flag. */
export const ADMIN_EMAIL = "gamerlazy590@gmail.com";
