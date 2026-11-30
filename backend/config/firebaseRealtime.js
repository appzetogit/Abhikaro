import admin from 'firebase-admin';
import { getDatabase } from 'firebase-admin/database';
import { ensureFirebaseRealtimeApp } from '../shared/utils/firebaseAdminInit.js';

let db = null;
let initialized = false;
let failedAt = 0;
const RETRY_AFTER_MS = 5 * 60 * 1000;

/**
 * Initialize Firebase Realtime Database (same credentials as FCM — JSON file or .env)
 */
export async function initializeFirebaseRealtime() {
  if (initialized && db) {
    return db;
  }
  // Recently failed: don't re-check on every call (order creation calls this per request)
  if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return null;

  try {
    const ok = await ensureFirebaseRealtimeApp();
    if (!ok) {
      console.warn('⚠️ Firebase Realtime Database not initialized: missing credentials');
      console.warn(
        '💡 Set FIREBASE_SERVICE_ACCOUNT_PATH=./secrets/firebase-adminsdk.json or FIREBASE_* in .env',
      );
      return null;
    }

    // With a bad/revoked key the RTDB SDK never rejects: ref.once()/set() just hang forever
    // (this hung order creation until the 30s timeout). Verify the credential up front instead.
    const app = admin.app('realtimeDbApp');
    try {
      await Promise.race([
        app.options.credential.getAccessToken(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('token fetch timed out')), 5000)),
      ]);
    } catch (err) {
      failedAt = Date.now();
      console.error(`❌ Firebase Realtime Database disabled (credential check failed: ${err.message}). Retrying in 5 min.`);
      return null;
    }
    failedAt = 0;

    db = getDatabase(app);
    initialized = true;
    console.log('✅ Firebase Realtime Database initialized successfully');

    return db;
  } catch (error) {
    console.error('❌ Error initializing Firebase Realtime Database:', error);
    return null;
  }
}

/**
 * Get Firebase Realtime Database instance
 */
export function getFirebaseRealtimeDB() {
  if (!initialized || !db) {
    console.warn(
      '⚠️ Firebase Realtime Database not initialized. Call initializeFirebaseRealtime() first.',
    );
    return null;
  }
  return db;
}
