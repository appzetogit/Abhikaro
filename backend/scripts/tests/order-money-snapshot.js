// Money snapshot for one order: pricing, settlement split, rider + restaurant wallet balances.
// Run before and after delivery to verify credits. Read-only.
// Run: node scripts/tests/order-money-snapshot.js <orderId>
import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../../modules/order/models/Order.js';
import OrderSettlement from '../../modules/order/models/OrderSettlement.js';
import DeliveryWallet from '../../modules/delivery/models/DeliveryWallet.js';
import RestaurantWallet from '../../modules/restaurant/models/RestaurantWallet.js';

await mongoose.connect(process.env.MONGODB_URI);
const o = await Order.findOne({ orderId: process.argv[2] }).lean();
const s = await OrderSettlement.findOne({ orderId: o._id }).lean();
const dw = o.deliveryPartnerId ? await DeliveryWallet.findOne({ deliveryId: o.deliveryPartnerId }).lean() : null;
const rw = await RestaurantWallet.findOne({ restaurantId: o.restaurantId }).lean();
const pick = (w) => w && Object.fromEntries(Object.entries(w).filter(([k, v]) => typeof v === 'number'));
console.log(JSON.stringify({
  status: o.status, phase: o.deliveryState?.currentPhase, payment: o.payment?.method,
  items: o.items.map((i) => ({ name: i.name, qty: i.quantity, price: i.price, restaurantPrice: i.restaurantPrice })),
  pricing: o.pricing, estimatedEarnings: o.estimatedEarnings?.totalEarning,
  settlement: s && { userPayment: s.userPayment, restaurantEarning: s.restaurantEarning, deliveryPartnerEarning: s.deliveryPartnerEarning, adminEarning: s.adminEarning, settlementStatus: s.settlementStatus },
  deliveryWallet: pick(dw), deliveryTxForOrder: (dw?.transactions || []).filter((t) => String(t.orderId) === String(o._id) || t.orderId === o.orderId).map((t) => ({ type: t.type, amount: t.amount, status: t.status })),
  restaurantWallet: pick(rw), restaurantTxForOrder: (rw?.transactions || []).filter((t) => String(t.orderId) === String(o._id) || t.orderId === o.orderId).map((t) => ({ type: t.type, amount: t.amount, status: t.status })),
}, null, 1));
await mongoose.disconnect();
