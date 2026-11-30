// Check every admin endpoint that shows an order's money split agrees on:
//   total = restaurant + admin (+ hotel); rider is paid separately (not deducted from admin).
// Read-only. Run: node scripts/tests/admin-order-split-check.js <ORD-...> [baseUrl]
import 'dotenv/config';
import mongoose from 'mongoose';
import jwtService from '../../modules/auth/services/jwtService.js';
import Admin from '../../modules/admin/models/Admin.js';
import Order from '../../modules/order/models/Order.js';

const id = process.argv[2];
const BASE = process.argv[3] || `http://localhost:${process.env.PORT || 5001}/api`;
await mongoose.connect(process.env.MONGODB_URI);
const a = await Admin.findOne({}).sort({ updatedAt: -1 });
const o = await Order.findOne({ orderId: id }).lean();
const tok = jwtService.generateAccessToken({ userId: a._id.toString(), role: 'admin', email: a.email });
const get = async (p) => (await fetch(BASE + p, { headers: { Authorization: `Bearer ${tok}` } })).json();

let fail = 0;
const check = (name, e) => {
  const total = Number(e.orderTotal ?? e.totalAmount ?? o.pricing.total);
  const sum = Math.round((Number(e.restaurantEarning) + Number(e.adminEarning) + Number(e.hotelEarning || 0)) * 100) / 100;
  const ok = Math.abs(sum - total) < 0.01;
  if (!ok) fail++;
  console.log(`${ok ? 'OK ' : 'ERR'} ${name}: total ${total} = restaurant ${e.restaurantEarning} + admin ${e.adminEarning}${e.hotelEarning ? ` + hotel ${e.hotelEarning}` : ''}  (rider ${e.deliveryEarning}, separate)`);
};

const list = await get(`/admin/orders?search=${id}&limit=5`);
const row = (list.data?.orders || []).find((r) => r.orderId === id);
if (row) check('GET /admin/orders (list, restaurant/delivery history)', { ...row.earnings, orderTotal: row.totalAmount });
else { fail++; console.log('ERR order not in /admin/orders'); }

const det = await get(`/admin/orders/${o._id}`);
const d = det.data?.order || det.data;
if (d?.earnings) check('GET /admin/orders/:id (View Order dialog)', d.earnings);
else { fail++; console.log('ERR no earnings on /admin/orders/:id'); }

await mongoose.disconnect();
console.log(fail ? `\n${fail} check(s) failed` : '\nall admin split checks OK');
process.exit(fail ? 1 : 0);
