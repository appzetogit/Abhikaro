import mongoose from 'mongoose';
import Zone from '../../modules/admin/models/Zone.js';
import Delivery from '../../modules/delivery/models/Delivery.js';
import Restaurant from '../../modules/restaurant/models/Restaurant.js';
import { isPointInZone } from './zoneUtils.js';

// Rider gets an order request only when the order's zone is the rider's zone:
// rider's live location is inside the zone polygon, and if admin assigned the rider
// zones, the order's zone is one of them. No zone resolved => nobody gets it.

/** Active zone by id, else the active zone whose polygon holds (lat, lng). */
export async function resolveZone({ zoneId = null, lat = null, lng = null } = {}) {
  const id = zoneId?._id || zoneId;
  if (id && mongoose.Types.ObjectId.isValid(String(id))) {
    const z = await Zone.findOne({ _id: id, isActive: true }).select('_id name coordinates').lean();
    if (z) return z;
  }
  if (lat == null || lng == null || isNaN(lat) || isNaN(lng)) return null;
  const zones = await Zone.find({ isActive: true }).select('_id name coordinates').sort({ _id: 1 }).lean();
  return zones.find((z) => isPointInZone(Number(lat), Number(lng), z.coordinates)) || null;
}

/** Zone of an order: saved order.zoneId, else the zone holding the restaurant. */
export async function resolveOrderZone(order) {
  const rl = order?.restaurantLocation;
  let lat = rl?.latitude;
  let lng = rl?.longitude;
  if (lat == null || lng == null) {
    const pick = (c) => (c?.length >= 2 && (c[0] || c[1]) ? c : null);
    const c = pick(rl?.location?.coordinates)
      || pick(order?.restaurantId?.location?.geoLocation?.coordinates)
      || pick(order?.restaurantId?.location?.coordinates);
    if (c) [lng, lat] = c;
  }
  if ((lat == null || lng == null) && !order?.zoneId && order?.restaurantId) {
    const rid = String(order.restaurantId?._id || order.restaurantId);
    const r = await Restaurant.findOne(mongoose.Types.ObjectId.isValid(rid) && rid.length === 24 ? { _id: rid } : { restaurantId: rid })
      .select('location').lean();
    const c = r?.location?.geoLocation?.coordinates?.length ? r.location.geoLocation.coordinates : r?.location?.coordinates;
    if (c?.length >= 2) [lng, lat] = c;
  }
  return resolveZone({ zoneId: order?.zoneId, lat, lng });
}

/** rider: Delivery doc/lean with availability.currentLocation + availability.zones */
export function isRiderInZone(rider, zone) {
  if (!zone?._id) return false;
  const assigned = rider?.availability?.zones || [];
  if (assigned.length && !assigned.some((z) => String(z?._id || z) === String(zone._id))) return false;
  const [lng, lat] = rider?.availability?.currentLocation?.coordinates || [];
  if (lat == null || lng == null || (lat === 0 && lng === 0)) return false;
  return isPointInZone(lat, lng, zone.coordinates);
}

/** Keep only rider ids that are in the zone (order preserved). */
export async function filterRiderIdsInZone(riderIds, zone) {
  const ids = (riderIds || []).map((id) => String(id?._id || id)).filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!zone?._id || ids.length === 0) return [];
  const riders = await Delivery.find({ _id: { $in: ids } })
    .select('_id availability.currentLocation availability.zones')
    .lean();
  const ok = new Set(riders.filter((r) => isRiderInZone(r, zone)).map((r) => String(r._id)));
  return ids.filter((id) => ok.has(id));
}
