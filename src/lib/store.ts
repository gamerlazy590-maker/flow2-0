// Flow 2.0 (Vercel version) — Firebase data layer.
//
// REAL ACCOUNTS: accounts, credits and creations live in Firebase
// (Auth + Firestore, project flow-2-0, free Spark plan) and sync across
// every device and browser the user signs in on. Nothing account-related
// is stored in localStorage any more.
//
// Old browser-only accounts/creations do NOT carry over — the new version
// requires a fresh registration (the sign-up screen says so). Video/image
// generation itself still runs entirely in the browser (Pollinations +
// in-browser camera moves); Firebase only stores accounts and creation
// records (a Pollinations URL + settings per creation — never video bytes,
// so every document stays far under Firestore's 1 MiB limit).

import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  type User as FirebaseUser,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  type DocumentData,
} from "firebase/firestore";
import { ADMIN_EMAIL, auth, db } from "./firebase";

export const DAILY_VIDEO_LIMIT = 5;
export const VIDEO_DURATION_SECONDS = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

export type AspectRatio = "16:9" | "9:16" | "1:1";
export type StylePreset = "Cinematic" | "Anime" | "3D Render" | "Realistic";
export type CameraMotion = "zoom-in" | "zoom-out" | "pan-left" | "pan-right";

/** Firestore users/{uid} document. */
export interface UserDoc {
  email: string;
  displayName: string;
  createdAt: string; // ISO
  isAdmin: boolean;
  dailyVideoCount: number; // videos used in the current rolling 24h window
  lastResetTimestamp: number; // ms since epoch — start of the current 24h window
  totalImages: number;
}

/** Firestore creations/{docId} document. */
export interface CreationDoc {
  userId: string;
  ownerEmail: string;
  kind: "video" | "image";
  prompt: string;
  negativePrompt: string;
  stylePreset: StylePreset;
  aspectRatio: AspectRatio;
  motion: CameraMotion;
  /** Remote keyframe URL (Pollinations). Videos animate this image in-browser. */
  imageUrl: string;
  createdAt: string; // ISO
}

/** Creation as the UI uses it (Firestore doc id + fields). */
export interface Creation extends CreationDoc {
  id: string;
}

export interface PublicUser {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  isAdmin: boolean;
  videoCreditsRemaining: number;
  videoDailyLimit: number;
  creditsResetAt: string; // ISO
  totalImages: number;
  videoCount: number;
}

/** Shown when Firestore still has the default deny-all rules (not yet deployed). */
export const RULES_NOT_READY_MESSAGE =
  "Database rules are being set up — please try again shortly.";

function isPermissionDenied(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "permission-denied"
  );
}

function friendlyFirestoreError(err: unknown): Error {
  if (isPermissionDenied(err)) return new Error(RULES_NOT_READY_MESSAGE);
  if (err instanceof Error) {
    if (err.message.includes("offline") || err.message.includes("unavailable")) {
      return new Error("Network error — check your connection and try again.");
    }
    return err;
  }
  return new Error("Something went wrong. Please try again.");
}

function friendlyAuthError(err: unknown): Error {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  switch (code) {
    case "auth/email-already-in-use":
      return new Error("An account with this email already exists. Sign in instead.");
    case "auth/invalid-email":
      return new Error("Enter a valid email address.");
    case "auth/weak-password":
      return new Error("Password must be at least 6 characters.");
    case "auth/user-not-found":
      return new Error("No account with this email. Register first.");
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return new Error("Wrong password. Try again.");
    case "auth/too-many-requests":
      return new Error("Too many attempts — please wait a little and try again.");
    case "auth/account-exists-with-different-credential":
      return new Error(
        "An account with this email already exists using email sign-in. Sign in with your email and password instead.",
      );
    case "auth/popup-closed-by-user":
      return new Error("The Google sign-in window was closed before finishing. Try again.");
    case "auth/popup-blocked":
      return new Error("Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.");
    case "auth/cancelled-popup-request":
      return new Error("Google sign-in was interrupted. Try again.");
    case "auth/unauthorized-domain":
      return new Error(
        "This site's domain is not authorized for Google sign-in yet — the site owner needs to add it in Firebase Authentication settings.",
      );
    case "auth/operation-not-supported-in-this-environment":
      return new Error("Google sign-in is not supported in this browser. Try a different browser.");
    case "auth/network-request-failed":
      return new Error("Network error — check your connection and try again.");
    case "auth/requires-recent-login":
      return new Error("Please sign in again, then try changing your password.");
    default:
      if (isPermissionDenied(err)) return new Error(RULES_NOT_READY_MESSAGE);
      return err instanceof Error ? err : new Error("Something went wrong. Please try again.");
  }
}

function validateEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    throw new Error("Enter a valid email address.");
  }
  return clean;
}

/** Roll the 24h window forward when it has expired. */
function rollWindow(docData: UserDoc): { rolled: UserDoc; changed: boolean } {
  if (Date.now() - docData.lastResetTimestamp >= DAY_MS) {
    return {
      rolled: { ...docData, dailyVideoCount: 0, lastResetTimestamp: Date.now() },
      changed: true,
    };
  }
  return { rolled: docData, changed: false };
}

function toPublicUser(uid: string, docData: UserDoc): PublicUser {
  const { rolled } = rollWindow(docData);
  return {
    uid,
    email: rolled.email,
    displayName: rolled.displayName,
    createdAt: rolled.createdAt,
    isAdmin: rolled.isAdmin,
    videoCreditsRemaining: Math.max(0, DAILY_VIDEO_LIMIT - rolled.dailyVideoCount),
    videoDailyLimit: DAILY_VIDEO_LIMIT,
    creditsResetAt: new Date(rolled.lastResetTimestamp + DAY_MS).toISOString(),
    totalImages: rolled.totalImages,
    videoCount: rolled.dailyVideoCount,
  };
}

/**
 * Read the user doc, rolling (and persisting) the 24h window when it
 * expired. Creates the doc with defaults if the Firebase Auth account
 * exists but the doc is missing (e.g. registration was interrupted).
 */
async function loadPublicUser(uid: string, fbUser: FirebaseUser): Promise<PublicUser> {
  const ref = doc(db, "users", uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const fresh: UserDoc = {
        email: (fbUser.email ?? "").toLowerCase(),
        displayName:
          fbUser.displayName?.trim() ||
          (fbUser.email ?? "").split("@")[0] ||
          "Creator",
        createdAt: new Date().toISOString(),
        isAdmin: (fbUser.email ?? "").toLowerCase() === ADMIN_EMAIL,
        dailyVideoCount: 0,
        lastResetTimestamp: Date.now(),
        totalImages: 0,
      };
      await setDoc(ref, fresh);
      return toPublicUser(uid, fresh);
    }
    const data = snap.data() as UserDoc;
    const { rolled, changed } = rollWindow(data);
    if (changed) {
      await updateDoc(ref, {
        dailyVideoCount: 0,
        lastResetTimestamp: rolled.lastResetTimestamp,
      });
    }
    return toPublicUser(uid, rolled);
  } catch (err) {
    throw friendlyFirestoreError(err);
  }
}

/**
 * Subscribe to auth state. Calls back with the signed-in user's public
 * profile (loaded from Firestore), or null when signed out. Returns the
 * unsubscribe function.
 */
export function onAuthChange(cb: (user: PublicUser | null) => void): () => void {
  return onAuthStateChanged(auth, (fbUser) => {
    if (!fbUser) {
      cb(null);
      return;
    }
    loadPublicUser(fbUser.uid, fbUser)
      .then(cb)
      .catch(() => {
        // Firestore unavailable (e.g. rules not deployed yet) — keep the
        // app usable: treat as signed out rather than crashing.
        cb(null);
      });
  });
}

export async function register(
  email: string,
  password: string,
  displayName: string,
): Promise<PublicUser> {
  const cleanEmail = validateEmail(email);
  if (password.length < 6) throw new Error("Password must be at least 6 characters.");
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const userDoc: UserDoc = {
      email: cleanEmail,
      displayName: displayName.trim() || cleanEmail.split("@")[0],
      createdAt: new Date().toISOString(),
      isAdmin: cleanEmail === ADMIN_EMAIL,
      dailyVideoCount: 0,
      lastResetTimestamp: Date.now(),
      totalImages: 0,
    };
    try {
      await setDoc(doc(db, "users", cred.user.uid), userDoc);
    } catch (docErr) {
      // The Auth account exists even if the doc write was denied (rules
      // not deployed yet). Say so plainly instead of pretending the
      // account is ready — the doc is created lazily on the next sign-in,
      // once the rules are live.
      if (isPermissionDenied(docErr)) throw new Error(RULES_NOT_READY_MESSAGE);
      throw docErr;
    }
    return toPublicUser(cred.user.uid, userDoc);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function login(email: string, password: string): Promise<PublicUser> {
  const cleanEmail = validateEmail(email);
  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    return await loadPublicUser(cred.user.uid, cred.user);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

/**
 * Sign in with a Google account (signInWithPopup). Requires the Google
 * provider to be enabled in Firebase Console → Authentication → Sign-in
 * method, and the site domain (flow2-0-ochre.vercel.app) to be listed in
 * Authentication → Settings → Authorized domains. The Firestore user doc
 * is created lazily by loadPublicUser on first Google sign-in, exactly
 * like the email flow (displayName from the Google profile, isAdmin only
 * for the owner email).
 */
export async function signInWithGoogle(): Promise<PublicUser> {
  try {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    return await loadPublicUser(cred.user.uid, cred.user);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function logout(): Promise<void> {
  await signOut(auth);
}

export async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (newPassword.length < 6) throw new Error("New password must be at least 6 characters.");
  const fbUser = auth.currentUser;
  if (!fbUser) throw new Error("You are not signed in. Sign in and try again.");
  try {
    const credential = EmailAuthProvider.credential(email.trim().toLowerCase(), currentPassword);
    await reauthenticateWithCredential(fbUser, credential);
    await updatePassword(fbUser, newPassword);
  } catch (err) {
    throw friendlyAuthError(err);
  }
}

export async function updateDisplayName(uid: string, displayName: string): Promise<PublicUser> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) throw new Error("You are not signed in. Sign in and try again.");
  const clean = displayName.trim();
  if (!clean) throw new Error("Display name cannot be empty.");
  try {
    await updateDoc(doc(db, "users", uid), { displayName: clean });
    return await loadPublicUser(uid, fbUser);
  } catch (err) {
    throw friendlyFirestoreError(err);
  }
}

/** Consume one video credit (rolls the window first). Throws when out of credits. */
export async function consumeVideoCredit(uid: string): Promise<PublicUser> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) throw new Error("You are not signed in. Sign in and try again.");
  const ref = doc(db, "users", uid);
  try {
    const updated = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error("Account not found.");
      const data = snap.data() as UserDoc;
      const { rolled } = rollWindow(data);
      if (rolled.dailyVideoCount >= DAILY_VIDEO_LIMIT) {
        throw new Error(
          `You've used all ${DAILY_VIDEO_LIMIT} free video credits for today. Images are still unlimited — or come back when your credits reset.`,
        );
      }
      const next: UserDoc = {
        ...rolled,
        dailyVideoCount: rolled.dailyVideoCount + 1,
      };
      tx.set(ref, next);
      return next;
    });
    return toPublicUser(uid, updated);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("You've used all")) throw err;
    throw friendlyFirestoreError(err);
  }
}

export async function bumpImageCount(uid: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) return;
  try {
    await updateDoc(doc(db, "users", uid), { totalImages: increment(1) });
  } catch {
    // Image counting is best-effort; a failed bump must never block the creation.
  }
}

function creationFromDoc(id: string, data: DocumentData): Creation {
  return {
    id,
    userId: String(data.userId ?? ""),
    ownerEmail: String(data.ownerEmail ?? ""),
    kind: data.kind === "video" ? "video" : "image",
    prompt: String(data.prompt ?? ""),
    negativePrompt: String(data.negativePrompt ?? ""),
    stylePreset: (data.stylePreset as StylePreset) ?? "Cinematic",
    aspectRatio: (data.aspectRatio as AspectRatio) ?? "16:9",
    motion: (data.motion as CameraMotion) ?? "zoom-in",
    imageUrl: String(data.imageUrl ?? ""),
    createdAt: String(data.createdAt ?? new Date().toISOString()),
  };
}

export async function addCreation(
  creation: Omit<Creation, "id" | "createdAt">,
): Promise<Creation> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== creation.userId) {
    throw new Error("You are not signed in. Sign in and try again.");
  }
  const data: CreationDoc = {
    userId: creation.userId,
    ownerEmail: creation.ownerEmail,
    kind: creation.kind,
    prompt: creation.prompt,
    negativePrompt: creation.negativePrompt,
    stylePreset: creation.stylePreset,
    aspectRatio: creation.aspectRatio,
    motion: creation.motion,
    imageUrl: creation.imageUrl,
    createdAt: new Date().toISOString(),
  };
  try {
    const ref = doc(collection(db, "creations"));
    await setDoc(ref, data);
    return { ...data, id: ref.id };
  } catch (err) {
    throw friendlyFirestoreError(err);
  }
}

export async function listCreations(uid: string, limit = 60): Promise<Creation[]> {
  try {
    // No orderBy here: a where + orderBy needs a composite index in
    // Firestore. Sorting client-side keeps this working with zero setup.
    const snap = await getDocs(query(collection(db, "creations"), where("userId", "==", uid)));
    return snap.docs
      .map((d) => creationFromDoc(d.id, d.data()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  } catch (err) {
    throw friendlyFirestoreError(err);
  }
}

export async function deleteCreation(uid: string, id: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) throw new Error("You are not signed in. Sign in and try again.");
  try {
    const ref = doc(db, "creations", id);
    const snap = await getDoc(ref);
    if (snap.exists() && (snap.data() as CreationDoc).userId !== uid) {
      throw new Error("You can only delete your own creations.");
    }
    await deleteDoc(ref);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("You can only delete")) throw err;
    throw friendlyFirestoreError(err);
  }
}

/** Admin view: every account and creation in Firestore (admin only). */
export async function adminStats(): Promise<{
  totalUsers: number;
  totalCreations: number;
  totalImages: number;
  totalVideos: number;
  users: (PublicUser & { videoCountToday: number })[];
}> {
  try {
    const [userSnap, creationSnap] = await Promise.all([
      getDocs(collection(db, "users")),
      getDocs(collection(db, "creations")),
    ]);
    const users = userSnap.docs
      .map((d) => {
        const pub = toPublicUser(d.id, d.data() as UserDoc);
        return { ...pub, videoCountToday: pub.videoCount };
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const creations = creationSnap.docs.map((d) => d.data() as CreationDoc);
    return {
      totalUsers: users.length,
      totalCreations: creations.length,
      totalImages: creations.filter((c) => c.kind === "image").length,
      totalVideos: creations.filter((c) => c.kind === "video").length,
      users,
    };
  } catch (err) {
    throw friendlyFirestoreError(err);
  }
}
