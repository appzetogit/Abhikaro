import Restaurant from "../models/Restaurant.js";

// Order.restaurantId is a String (Mongo _id or legacy "REST-..."), so .populate("restaurantId") is a
// silent no-op. Resolve it by hand on lean orders (mutates them). Only public fields are attached —
// never `onboarding` (it holds PAN / bank details).
const urlOf = (v) => (typeof v === "string" ? v : v?.url) || null;

// "..., South Tukoganj, Indore, Madhya Pradesh 452001, India" -> "South Tukoganj, Indore"
const areaOf = (loc) => {
  const parts = String(loc?.formattedAddress || loc?.address || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.at(-1) === "India") parts.pop();
  if (/\d{6}/.test(parts.at(-1) || "")) parts.pop();
  return parts.slice(-2).join(", ");
};

export async function attachRestaurants(orders) {
  const list = (Array.isArray(orders) ? orders : [orders]).filter((o) => o && typeof o.restaurantId === "string");
  const ids = [...new Set(list.map((o) => o.restaurantId))];
  if (!ids.length) return;
  const oids = ids.filter((i) => /^[0-9a-f]{24}$/i.test(i));
  const rests = await Restaurant.find({ $or: [{ _id: { $in: oids } }, { restaurantId: { $in: ids } }] })
    .select("name slug profileImage address location phone ownerPhone restaurantId onboarding.step1.restaurantName onboarding.step2.profileImageUrl")
    .lean();
  const byId = new Map();
  for (const r of rests) {
    const loc = r.location || {};
    const pub = {
      _id: r._id,
      restaurantId: r.restaurantId,
      name: r.onboarding?.step1?.restaurantName?.trim() || r.name,
      slug: r.slug,
      profileImage: urlOf(r.profileImage) || urlOf(r.onboarding?.step2?.profileImageUrl),
      address: r.address || loc.formattedAddress || loc.address || null,
      location: { ...loc, area: loc.area || areaOf(loc) || loc.city || "" },
      phone: r.phone,
      ownerPhone: r.ownerPhone,
    };
    byId.set(String(r._id), pub);
    if (r.restaurantId) byId.set(String(r.restaurantId), pub);
  }
  for (const o of list) o.restaurantId = byId.get(o.restaurantId) || o.restaurantId;
}

// Self-check: node modules/restaurant/services/attachRestaurants.js
if (process.argv[1]?.endsWith("attachRestaurants.js")) {
  const eq = (a, b) => { if (a !== b) throw new Error(`${JSON.stringify(a)} !== ${JSON.stringify(b)}`); };
  eq(areaOf({ formattedAddress: "Block, 3rd floor, Corporate House, 307 B, Regal Cir, South Tukoganj, Indore, Madhya Pradesh 452001, India" }), "South Tukoganj, Indore");
  eq(areaOf({ formattedAddress: "Vijay Nagar, Indore" }), "Vijay Nagar, Indore");
  eq(areaOf({}), "");
  console.log("attachRestaurants areaOf OK");
}
