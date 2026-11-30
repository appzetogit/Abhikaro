// Place a real hotel (QR) "Pay at Hotel" test order as an existing user, the way the user app does:
// POST /order/calculate -> POST /order with hotelReference + roomNumber.
// Copies item/address/zone from that user's last order at the restaurant.
// Run: node scripts/tests/place-hotel-order.js <userId> <restaurantMongoId> <hotelId> [baseUrl]
import 'dotenv/config';
import mongoose from 'mongoose';
import jwtService from '../../modules/auth/services/jwtService.js';
import Order from '../../modules/order/models/Order.js';
import Hotel from '../../modules/hotel/models/Hotel.js';

const [userId, restaurantId, hotelId] = process.argv.slice(2);
const BASE = process.argv[5] || `http://localhost:${process.env.PORT || 5001}/api`;
await mongoose.connect(process.env.MONGODB_URI);
const last = await Order.findOne({ userId, restaurantId }).sort({ createdAt: -1 }).lean();
const hotel = await Hotel.findOne({ hotelId }).lean();
if (!last || !hotel) throw new Error(`need a previous order (${!!last}) and hotel (${!!hotel})`);
const tok = jwtService.generateAccessToken({ userId, role: 'user', email: 'test' });
const post = async (p, body) => (await fetch(BASE + p, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

const items = last.items.map((i) => ({ itemId: i.itemId, name: i.name, price: i.price, quantity: i.quantity, image: i.image, isVeg: i.isVeg, category: i.category }));
const calc = await post('/order/calculate', { items, restaurantId, deliveryAddress: last.address, deliveryFleet: 'standard' });
const pricing = calc.data?.pricing || calc.data;
console.log('calculate:', calc.success, JSON.stringify(pricing));
if (!calc.success) process.exit(1);

const res = await post('/order', {
  items, address: last.address, restaurantId, restaurantName: last.restaurantName, pricing,
  deliveryFleet: 'standard', note: 'TEST hotel order', sendCutlery: true, paymentMethod: 'pay_at_hotel',
  zoneId: last.zoneId, additionalAddress: last.address?.additionalDetails || 'test', userName: last.userName, userPhone: last.userPhone,
  hotelReference: hotel.hotelId, hotelName: hotel.hotelName, roomNumber: '101',
});
console.log('create:', res.success, res.message || '', res.data?.order?.orderId || '');
await mongoose.disconnect();
process.exit(res.success ? 0 : 1);
