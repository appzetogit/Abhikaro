// Read-only smoke: every GET the delivery app + admin delivery pages use, against a running backend.
// Signs tokens for an existing delivery partner (reusing its activeSessionId, so nobody is logged out)
// and an existing admin. Run: node scripts/tests/delivery-e2e-smoke.js [baseUrl]
import 'dotenv/config';
import mongoose from 'mongoose';
import jwtService from '../../modules/auth/services/jwtService.js';
import Delivery from '../../modules/delivery/models/Delivery.js';
import Admin from '../../modules/admin/models/Admin.js';
import DeliveryWallet from '../../modules/delivery/models/DeliveryWallet.js';

const BASE = process.argv[2] || `http://localhost:${process.env.PORT || 5001}/api`;
await mongoose.connect(process.env.MONGODB_URI);

const d = await Delivery.findOne({ activeSessionId: { $exists: true, $ne: null }, status: { $in: ['approved', 'active'] } }).sort({ updatedAt: -1 })
  || await Delivery.findOne({ activeSessionId: { $exists: true, $ne: null } }).sort({ updatedAt: -1 });
const w = await DeliveryWallet.findOne({ deliveryId: d?._id }) || await DeliveryWallet.findOne({});
const a = await Admin.findOne({}).sort({ updatedAt: -1 });
if (!d || !a) throw new Error(`need a logged-in delivery partner (${!!d}) and an admin (${!!a}) in DB`);
console.log(`delivery: ${d.name} (${d._id}, status=${d.status}) | admin: ${a.email}`);

const dTok = jwtService.generateAccessToken({ userId: d._id.toString(), role: 'delivery', email: d.phone, sessionId: d.activeSessionId });
const aTok = jwtService.generateAccessToken({ userId: a._id.toString(), role: 'admin', email: a.email });
const [lat, lng] = [d.availability?.currentLocation?.coordinates?.[1] || 22.7, d.availability?.currentLocation?.coordinates?.[0] || 75.8];

let fail = 0;
async function hit(tok, path) {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${tok}`, 'X-Client-Platform': 'mobile' } });
  const body = await r.json().catch(() => ({}));
  const ok = r.ok && body.success !== false;
  if (!ok) fail++;
  console.log(`${ok ? 'OK ' : 'ERR'} ${r.status} ${path}${ok ? '' : '  -> ' + (body.message || '').slice(0, 120)}`);
  return body;
}

console.log('\n--- delivery app ---');
for (const p of ['/delivery/auth/me', '/delivery/profile', '/delivery/wallet', '/delivery/wallet/transactions',
  '/delivery/available-orders', '/delivery/orders', '/delivery/trip-history', '/delivery/earnings',
  '/delivery/earnings/active-offers', `/delivery/zones/in-radius?latitude=${lat}&longitude=${lng}&radius=50`,
  '/delivery/emergency-help', '/delivery/support-tickets', '/delivery-terms/public', '/delivery-privacy/public',
  '/business-settings/public', '/env/public']) await hit(dTok, p);
const orders = await hit(dTok, '/delivery/orders');
const o = (orders.data?.orders || orders.data || [])[0];
if (o) await hit(dTok, `/delivery/orders/${o.orderId || o._id}`);

console.log('\n--- admin delivery pages ---');
for (const p of ['/admin/delivery-partners', '/admin/delivery-partners/requests', '/admin/delivery-partners/earnings',
  '/admin/delivery-partners/reviews', `/admin/delivery-partners/${d._id}`, `/admin/delivery-partners/${d._id}/wallet`,
  '/admin/delivery-partners/bonus/transactions', '/admin/delivery-cash-limit', '/admin/delivery-withdrawal/requests',
  '/admin/delivery-boy-wallet', `/admin/delivery-boy-wallet/${w?._id}/history`, '/admin/delivery-boy-commission',
  '/admin/delivery-emergency-help', '/admin/delivery-support-tickets', '/admin/delivery-support-tickets/stats',
  '/admin/delivery-terms', '/admin/delivery-privacy', '/admin/settlements/delivery']) await hit(aTok, p);

await mongoose.disconnect();
console.log(fail ? `\n${fail} endpoint(s) failed` : '\nall delivery + admin delivery endpoints OK');
process.exit(fail ? 1 : 0);
