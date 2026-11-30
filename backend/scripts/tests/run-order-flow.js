// Drive one order through the real app APIs (restaurant + delivery), printing each step:
// restaurant accept -> ready -> rider accept -> reached pickup -> confirm order id (+bill)
// -> [pay at hotel: hotel cash collected] -> reached drop -> delivered.
// Uses the logged-in restaurant/rider sessions (reuses activeSessionId, nobody is logged out).
// Run: node scripts/tests/run-order-flow.js <ORD-...> [baseUrl]
import 'dotenv/config';
import mongoose from 'mongoose';
import jwtService from '../../modules/auth/services/jwtService.js';
import Order from '../../modules/order/models/Order.js';
import Restaurant from '../../modules/restaurant/models/Restaurant.js';
import Delivery from '../../modules/delivery/models/Delivery.js';

const id = process.argv[2];
const BASE = process.argv[3] || `http://localhost:${process.env.PORT || 5001}/api`;
await mongoose.connect(process.env.MONGODB_URI);
const o = await Order.findOne({ orderId: id }).lean();
const r = await Restaurant.findById(o.restaurantId).lean();
const d = await Delivery.findOne({ activeSessionId: { $exists: true, $ne: null } }).sort({ updatedAt: -1 }).lean();
const rTok = jwtService.generateAccessToken({ userId: String(r._id), role: 'restaurant', email: r.email || r.phone, sessionId: r.activeSessionId });
const dTok = jwtService.generateAccessToken({ userId: String(d._id), role: 'delivery', email: d.phone, sessionId: d.activeSessionId });
const at = { lat: o.restaurantLocation?.latitude, lng: o.restaurantLocation?.longitude };

let failed = false;
async function step(name, tok, path, body = {}) {
  if (failed) return;
  const res = await fetch(BASE + path, { method: 'PATCH', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', 'X-Client-Platform': 'mobile' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  const ok = res.ok && j.success !== false;
  if (!ok) failed = true;
  console.log(`${ok ? 'OK ' : 'ERR'} ${name}: ${res.status} ${j.message || ''}`);
  return j;
}
const oid = String(o._id);
await step('restaurant accept', rTok, `/restaurant/orders/${oid}/accept`, { preparationTime: 20 });
await step('restaurant ready', rTok, `/restaurant/orders/${oid}/ready`);
await step('rider accept', dTok, `/delivery/orders/${id}/accept`, { currentLat: at.lat, currentLng: at.lng });
await step('reached pickup', dTok, `/delivery/orders/${id}/reached-pickup`);
await step('confirm order id + bill', dTok, `/delivery/orders/${id}/confirm-order-id`, { confirmedOrderId: id, currentLat: at.lat, currentLng: at.lng, billImageUrl: 'http://localhost:5001/uploads/test-bill.jpg' });
if (o.payment?.method === 'pay_at_hotel') await step('hotel cash collected', dTok, `/delivery/orders/${id}/hotel-cash-settled`);
await step('reached drop', dTok, `/delivery/orders/${id}/reached-drop`);
await step('delivered', dTok, `/delivery/orders/${id}/complete-delivery`, { rating: 5, review: '' });
await mongoose.disconnect();
process.exit(failed ? 1 : 0);
