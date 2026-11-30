// Read-only smoke: the GETs the restaurant app + admin restaurant pages use, against a running backend.
// Signs tokens for an existing restaurant (reusing its activeSessionId, so nobody is logged out)
// and an existing admin. Run: node scripts/tests/restaurant-e2e-smoke.js [baseUrl]
import 'dotenv/config';
import mongoose from 'mongoose';
import jwtService from '../../modules/auth/services/jwtService.js';
import Restaurant from '../../modules/restaurant/models/Restaurant.js';
import Offer from '../../modules/restaurant/models/Offer.js';
import Order from '../../modules/order/models/Order.js';
import Admin from '../../modules/admin/models/Admin.js';

const BASE = process.argv[2] || `http://localhost:${process.env.PORT || 5001}/api`;
await mongoose.connect(process.env.MONGODB_URI);

const logged = { activeSessionId: { $exists: true, $ne: null } };
const r = await Restaurant.findOne({ ...logged, isActive: true }).sort({ updatedAt: -1 }) || await Restaurant.findOne(logged).sort({ updatedAt: -1 });
const a = await Admin.findOne({}).sort({ updatedAt: -1 });
if (!r || !a) throw new Error(`need a logged-in restaurant (${!!r}) and an admin (${!!a}) in DB`);
const order = await Order.findOne({ restaurantId: { $in: [r._id, r._id.toString(), r.restaurantId].filter(Boolean) } }).sort({ createdAt: -1 });
const offer = await Offer.findOne({ restaurant: r._id });
console.log(`restaurant: ${r.name} (${r._id}) | order: ${order?.orderId || '-'} | offer: ${offer?._id || '-'} | admin: ${a.email}`);

const rTok = jwtService.generateAccessToken({ userId: r._id.toString(), role: 'restaurant', email: r.email || r.phone, sessionId: r.activeSessionId });
const aTok = jwtService.generateAccessToken({ userId: a._id.toString(), role: 'admin', email: a.email });
const [lng, lat] = r.location?.coordinates?.length === 2 ? r.location.coordinates : [75.8577, 22.7196];

let fail = 0;
async function hit(tok, p) {
  const res = await fetch(BASE + p, { headers: { Authorization: `Bearer ${tok}`, 'X-Client-Platform': 'mobile' } });
  const body = await res.json().catch(() => ({}));
  const ok = res.ok && body.success !== false;
  if (!ok) fail++;
  console.log(`${ok ? 'OK ' : 'ERR'} ${res.status} ${p}${ok ? '' : '  -> ' + String(body.message || '').slice(0, 120)}`);
  return body;
}

const id = r._id.toString();
console.log('\n--- restaurant app ---');
for (const p of [`/location/reverse?lat=${lat}&lng=${lng}`, `/location/nearby?lat=${lat}&lng=${lng}`,
  '/restaurant/auth/me', '/restaurant/commission', '/restaurant/legal/terms-status', '/restaurant/staff',
  '/restaurant/menu', `/restaurant/${id}/menu`, '/restaurant/orders', '/restaurant/wallet', '/restaurant/wallet/transactions',
  '/restaurant/wallet/stats', '/restaurant/withdrawal/requests', '/restaurant/owner/me',
  '/restaurant/menu/addons', `/restaurant/${id}/addons`, '/restaurant/categories', '/restaurant/categories/all',
  '/restaurant/inventory', `/restaurant/${id}/inventory`, '/restaurant/offers', '/restaurant/offers/public', '/restaurant/finance',
  '/restaurant/complaints', '/restaurant/reviews', '/env/public',
  ...(order ? [`/restaurant/orders/${order.orderId || order._id}`] : []),
  ...(offer ? [`/restaurant/offers/${offer._id}`] : [])]) await hit(rTok, p);

console.log('\n--- admin restaurant pages ---');
for (const p of ['/admin/restaurants', '/admin/restaurants/requests', `/admin/restaurants/${id}`, `/admin/restaurants/${id}/menu`,
  '/admin/restaurants/wallets', `/admin/restaurants/${id}/wallet/history`, '/admin/restaurant-commission',
  '/admin/restaurant-commission/stats', '/admin/restaurant-complaints', '/admin/food-approvals', '/admin/offers',
  '/admin/restaurant-terms', '/admin/restaurant-privacy', '/admin/orders', '/admin/reviews', `/admin/reviews/restaurant/${id}`,
  '/admin/settlements/restaurants', '/admin/settlements/statistics', '/admin/settlements/admin-wallet',
  '/admin/withdrawal/requests', '/admin/audit-logs/commission-changes', '/admin/categories',
  ...(order ? [`/admin/orders/${order._id}`, `/admin/settlements/order/${order._id}`] : [])]) await hit(aTok, p);

await mongoose.disconnect();
console.log(fail ? `\n${fail} endpoint(s) failed` : '\nall restaurant + admin restaurant endpoints OK');
process.exit(fail ? 1 : 0);
