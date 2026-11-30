/**
 * Restaurant app wake-up: new-order pushes to the mobile token must be data-only + high priority
 * (so the killed app's background handler runs and shows the full-screen ringing alert),
 * while normal pushes keep their `notification` block. FCM is stubbed — nothing is sent.
 * Run: cd backend && node scripts/tests/restaurant-order-push-dataonly.js
 */
import assert from "assert";
import admin from "firebase-admin";
import { sendNotification } from "../../modules/fcm/services/fcmService.js";

// A default app makes ensureFirebaseAdminApp() skip loading real credentials (no DB/env needed).
if (!admin.apps.length) admin.initializeApp({ projectId: "test-project" });

const sent = [];
const stub = { sendEachForMulticast: async (m) => (sent.push(m), { successCount: m.tokens.length, failureCount: 0, responses: m.tokens.map(() => ({ success: true })) }) };
Object.defineProperty(admin, "messaging", { value: () => stub, configurable: true });

const data = { type: "new_order", orderId: "ORD1", channelId: "restaurant_new_order", sound: "alert", resendVersion: 0 };
const note = { title: "Order has arrived", body: "Order #ORD1 has arrived" };

const ok = await sendNotification(["mobile-token"], note, data, { dataOnly: true });
assert.ok(ok.success, "data-only send should succeed");
const m = sent.pop();
assert.strictEqual(m.notification, undefined, "data-only message must not carry a notification block");
assert.strictEqual(m.webpush, undefined);
assert.deepStrictEqual(m.android, { priority: "high" });
assert.strictEqual(m.data.title, note.title);
assert.strictEqual(m.data.body, note.body);
assert.strictEqual(m.data.type, "new_order");
assert.strictEqual(m.data.resendVersion, "0", "FCM data values must be strings");

await sendNotification(["web-token"], note, data);
const w = sent.pop();
assert.strictEqual(w.notification.title, note.title, "regular push keeps the notification block");
assert.strictEqual(w.android.notification.channelId, "restaurant_new_order");

console.log("restaurant order push (data-only) checks passed");
process.exit(0);
