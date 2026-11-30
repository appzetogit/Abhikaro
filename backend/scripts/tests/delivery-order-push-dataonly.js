/**
 * Delivery app wake-up: a `delivery_new_order` push to a rider must go DATA-ONLY to the rider's
 * mobile token (killed app -> background handler -> full-screen ringing alert), while the web token
 * keeps the normal notification. Other delivery pushes stay normal. FCM + DB are stubbed.
 * Run: cd backend && node scripts/tests/delivery-order-push-dataonly.js
 */
import assert from "assert";
import admin from "firebase-admin";
import Delivery from "../../modules/delivery/models/Delivery.js";
import { sendToUser } from "../../modules/fcm/services/fcmService.js";

if (!admin.apps.length) admin.initializeApp({ projectId: "test-project" });
const sent = [];
const stub = { sendEachForMulticast: async (m) => (sent.push(m), { successCount: m.tokens.length, failureCount: 0, responses: m.tokens.map(() => ({ success: true })) }) };
Object.defineProperty(admin, "messaging", { value: () => stub, configurable: true });

// Rider with both tokens (no DB needed).
const rider = { _id: "65f000000000000000000001", fcmtokenWeb: "web-token", fcmtokenMobile: "mobile-token" };
Delivery.findById = () => ({ select: () => ({ lean: async () => rider }) });

const data = { type: "new_order", orderId: "ORD1", channelId: "delivery_new_order", sound: "alert", phase: "assigned", resendVersion: 0 };
const res = await sendToUser(rider._id, "delivery", { title: "New Order Assigned", body: "Order #ORD1 has been assigned to you." }, data);
assert.ok(res.success, "send should succeed");
const mobile = sent.find((m) => m.tokens.includes("mobile-token"));
const web = sent.find((m) => m.tokens.includes("web-token"));
assert.ok(mobile && web && mobile !== web, "mobile and web tokens go out as separate messages");
assert.strictEqual(mobile.notification, undefined, "mobile new-order push must be data-only");
assert.deepStrictEqual(mobile.android, { priority: "high" });
assert.strictEqual(mobile.data.title, "New Order Assigned");
assert.strictEqual(mobile.data.channelId, "delivery_new_order");
assert.strictEqual(web.notification.title, "New Order Assigned", "web keeps the notification block");

sent.length = 0;
await sendToUser(rider._id, "delivery", { title: "Order ready", body: "Pick it up" }, { type: "order_ready", orderId: "ORD1", channelId: "delivery_order_ready" });
assert.strictEqual(sent.length, 1);
assert.ok(sent[0].notification, "non-new-order delivery pushes keep the notification block");

console.log("delivery order push (data-only) checks passed");
process.exit(0);
