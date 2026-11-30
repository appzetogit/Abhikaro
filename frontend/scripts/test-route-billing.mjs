// Customer tracking map must not call Google Directions (billed) on every rider update.
// Simulates a whole delivery through planRouteUpdate and counts the calls.
// Run (from frontend/): node scripts/test-route-billing.mjs
import assert from 'node:assert/strict';
import { planRouteUpdate, REROUTE_MS } from '../src/module/user/utils/liveTrackingPolyline.js';

const line = (from, to, n = 300) =>
  Array.from({ length: n + 1 }, (_, i) => ({ lat: from.lat + ((to.lat - from.lat) * i) / n, lng: from.lng + ((to.lng - from.lng) * i) / n }));

const riderStart = { lat: 22.3, lng: 73.18 };
const restaurant = { lat: 22.33, lng: 73.18 }; // ~3.3 km north
const customer = { lat: 22.33, lng: 73.21 }; // ~3 km east
const key = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

const leg = { leg: null, pending: null, at: 0 };
let now = 0;
let calls = 0;
let pts = null;
const tick = (legKey, rider, fromRider, routeIfCalled, { fail = false } = {}) => {
  const plan = planRouteUpdate(leg, legKey, pts, rider, fromRider, now);
  if (plan.call) {
    calls++;
    leg.pending = legKey;
    leg.at = now;
    if (!fail) {
      leg.leg = legKey;
      pts = routeIfCalled;
    }
  }
  now += 5000; // rider app sends every 5 s
  return plan;
};

// 1. Rider -> restaurant: one call, then 10 minutes of movement along the route = no more calls, line trimmed.
const toRestaurant = line(riderStart, restaurant);
for (let i = 0; i <= 120; i++) {
  const p = toRestaurant[Math.round((i / 120) * 300)];
  const plan = tick(key(restaurant), p, true, toRestaurant);
  if (i > 0) {
    assert.ok(plan.path, 'on route: line is redrawn locally');
    assert.ok(Math.abs(plan.path[0].lat - p.lat) < 1e-6, 'line starts at the rider (trimmed behind)');
  }
}
assert.equal(calls, 1, 'rider -> restaurant: exactly one Directions call');

// 2. Rider takes another road (200 m off): one re-route, none again within REROUTE_MS.
leg.leg = key(restaurant);
pts = toRestaurant;
now += REROUTE_MS;
const off = { lat: 22.315, lng: 73.182 };
tick(key(restaurant), off, true, line(off, restaurant));
assert.equal(calls, 2, 'off route: one re-route');
tick(key(restaurant), off, true, null);
assert.equal(calls, 2, 'back on the new route: no extra call');

// 3. A failed call is retried, but only after REROUTE_MS.
const failLeg = { lat: 1, lng: 1 };
tick(key(failLeg), riderStart, true, null, { fail: true });
assert.equal(calls, 3);
for (let t = 5000; t < REROUTE_MS; t += 5000) tick(key(failLeg), riderStart, true, null, { fail: true });
assert.equal(calls, 3, 'no retry storm while the failed request is fresh');
now = leg.at + REROUTE_MS;
tick(key(failLeg), riderStart, true, null, { fail: true });
assert.equal(calls, 4, 'retried after REROUTE_MS');

// 4. Full delivery from scratch: to restaurant, at pickup (restaurant -> customer), picked up (rider -> customer).
calls = 0;
pts = null;
Object.assign(leg, { leg: null, pending: null, at: 0 });
for (const p of toRestaurant.filter((_, i) => i % 3 === 0)) tick(key(restaurant), p, true, toRestaurant);
const toCustomer = line(restaurant, customer);
for (let i = 0; i < 60; i++) tick(key(customer), { lat: restaurant.lat + 0.0009, lng: restaurant.lng }, false, toCustomer); // 5 min waiting ~100 m away
for (const p of toCustomer.filter((_, i) => i % 3 === 0)) tick(key(customer), p, true, toCustomer);
assert.equal(calls, 2, 'whole delivery: 2 Directions calls (was up to 2 per minute)');

console.log('route-billing: ok');
