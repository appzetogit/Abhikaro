// Rider gets only his own zone's order requests. Pure logic, no DB.
// Run: node scripts/tests/rider-zone-guard.js
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { isRiderInZone } from '../../shared/utils/riderZone.js';

const sq = (lat, lng) => [
  { latitude: lat, longitude: lng }, { latitude: lat, longitude: lng + 0.1 },
  { latitude: lat + 0.1, longitude: lng + 0.1 }, { latitude: lat + 0.1, longitude: lng },
];
const zoneA = { _id: new mongoose.Types.ObjectId(), coordinates: sq(22.70, 75.80) };
const zoneB = { _id: new mongoose.Types.ObjectId(), coordinates: sq(23.00, 76.00) };
const rider = (lat, lng, zones = []) => ({ availability: { currentLocation: { coordinates: [lng, lat] }, zones } });

assert.equal(isRiderInZone(rider(22.75, 75.85), zoneA), true, 'inside A, no assigned zone');
assert.equal(isRiderInZone(rider(23.05, 76.05), zoneA), false, 'inside B must not get A');
assert.equal(isRiderInZone(rider(22.75, 75.85, [zoneB._id]), zoneA), false, 'assigned B, standing in A');
assert.equal(isRiderInZone(rider(22.75, 75.85, [zoneA._id]), zoneA), true, 'assigned A, standing in A');
assert.equal(isRiderInZone(rider(23.05, 76.05, [zoneA._id]), zoneA), false, 'assigned A, standing in B');
assert.equal(isRiderInZone(rider(0, 0), zoneA), false, 'no location');
assert.equal(isRiderInZone(rider(22.75, 75.85), null), false, 'unknown order zone => nobody');
console.log('rider-zone-guard: all passed');
