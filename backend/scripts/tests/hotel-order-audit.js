// Audit recent hotel (QR) orders: does each split add up?
//   order total = restaurant net + hotel + admin   (rider paid separately, not from these)
//   restaurant net = Σ item.restaurantPrice × qty (markup model)
//   stored order.commissionBreakdown == settlement split
// Read-only. Run: node scripts/tests/hotel-order-audit.js [limit]
import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../../modules/order/models/Order.js';
import OrderSettlement from '../../modules/order/models/OrderSettlement.js';
import HotelWallet from '../../modules/hotel/models/HotelWallet.js';

const limit = Number(process.argv[2] || 10);
await mongoose.connect(process.env.MONGODB_URI);
const orders = await Order.find({ $or: [{ orderType: 'QR' }, { hotelReference: { $nin: [null, ''] } }] })
  .sort({ createdAt: -1 }).limit(limit).lean();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
let bad = 0;
for (const o of orders) {
  const s = await OrderSettlement.findOne({ orderId: o._id }).lean();
  const p = o.pricing || {};
  const itemsRest = (o.items || []).every((i) => i.restaurantPrice != null)
    ? r2((o.items || []).reduce((t, i) => t + i.restaurantPrice * i.quantity, 0)) : null;
  const rest = r2(s?.restaurantEarning?.netEarning), hotel = r2(s?.hotelEarning?.commission), admin = r2(s?.adminEarning?.totalEarning);
  const issues = [];
  if (!s) issues.push('no settlement');
  else {
    if (Math.abs(rest + hotel + admin - r2(p.total)) > 0.01) issues.push(`split ${rest}+${hotel}+${admin}=${r2(rest + hotel + admin)} != total ${p.total}`);
    if (itemsRest != null && Math.abs(itemsRest - rest) > 0.01) issues.push(`restaurant ${rest} != item restaurantPrice sum ${itemsRest}`);
    const cb = o.commissionBreakdown || {};
    if (Math.abs(r2(cb.hotel) - hotel) > 0.01) issues.push(`order.hotel ${cb.hotel} != settlement ${hotel}`);
    if (Math.abs(r2(cb.restaurant) - rest) > 0.01) issues.push(`order.restaurant ${cb.restaurant} != settlement ${rest}`);
  }
  let hotelTx = null;
  if (s?.hotelEarning?.hotelId) {
    const w = await HotelWallet.findOne({ hotelId: s.hotelEarning.hotelId }).lean();
    hotelTx = (w?.transactions || []).filter((t) => String(t.orderId) === String(o._id)).map((t) => `${t.type}:${t.amount}`);
    if (o.status === 'delivered' && hotel > 0 && !hotelTx.length) issues.push('hotel wallet not credited');
    if (hotelTx.filter((t) => t.startsWith('commission') || t.startsWith('payment')).length > 1) issues.push(`hotel credited ${hotelTx.length}x`);
  }
  if (issues.length) bad++;
  console.log(`${issues.length ? 'ERR' : 'OK '} ${o.orderId} ${o.createdAt.toISOString().slice(0, 10)} ${o.status} pay=${o.payment?.method} | sub ${p.subtotal} del ${p.deliveryFee} plat ${p.platformFee} tax ${p.tax} disc ${p.discount} total ${p.total} | rest ${rest} hotel ${hotel} (${s?.hotelEarning?.commissionPercentage}%) admin ${admin} rider ${r2(s?.deliveryPartnerEarning?.totalEarning)} | hotelWallet ${JSON.stringify(hotelTx)}${issues.length ? '\n    -> ' + issues.join('; ') : ''}`);
}
console.log(`\n${orders.length} hotel orders, ${bad} with issues`);
await mongoose.disconnect();
process.exit(0);
