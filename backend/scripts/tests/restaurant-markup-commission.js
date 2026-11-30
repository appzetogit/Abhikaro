// Self-check for the admin markup model. Run: node scripts/tests/restaurant-markup-commission.js
import assert from "node:assert/strict";
import RestaurantCommission, {
  applyMarkup, removeMarkup, markupShare, markupMenu, markupPercentOf, DEFAULT_MARKUP_PERCENT,
} from "../../modules/admin/models/RestaurantCommission.js";
import { findUnderpricedItem } from "../../modules/order/services/orderPricingGuard.js";

// ₹100 at 20% → customer ₹120, admin ₹20, restaurant ₹100
assert.equal(applyMarkup(100, 20), 120);
assert.equal(markupShare(120, 20), 20);
assert.equal(applyMarkup(100, 0), 100);
assert.equal(markupShare(120, 0), 0);

// restaurant price recovered exactly from rounded customer price (order screen shows this)
for (const pct of [20, 25, 30, 12.5]) {
  for (let p = 1; p <= 2000; p++) assert.equal(removeMarkup(applyMarkup(p, pct), pct), p, `p=${p} pct=${pct}`);
}
assert.equal(removeMarkup(120, 0), 120);

// percent source: none → default, disabled → 0, saved → value
assert.equal(markupPercentOf(null), DEFAULT_MARKUP_PERCENT);
assert.equal(markupPercentOf({ status: false, defaultCommission: { type: "percentage", value: 20 } }), 0);
assert.equal(markupPercentOf({ status: true, defaultCommission: { type: "percentage", value: 25 } }), 25);

// instance method used by settlement: restaurant = amount - commission = restaurant price
const doc = new RestaurantCommission({ defaultCommission: { type: "percentage", value: 20 }, status: true });
assert.equal(240 - doc.calculateCommission(240).commission, 200);

// menu markup: price, originalPrice, fixed discount, variations, addons, subsections
const menu = {
  sections: [{
    items: [{ id: "a", price: 100, originalPrice: 150, discountType: "Fixed", discountAmount: 50, variations: [{ id: "v", price: 200 }] }],
    subsections: [{ items: [{ id: "b", price: 50 }] }],
  }],
  addons: [{ id: "x", price: 10 }],
};
const m = markupMenu(menu, 20);
const a = m.sections[0].items[0];
assert.deepEqual([a.price, a.originalPrice, a.discountAmount, a.variations[0].price], [120, 180, 60, 240]);
assert.equal(m.sections[0].subsections[0].items[0].price, 60);
assert.equal(m.addons[0].price, 12);
assert.equal(menu.sections[0].items[0].price, 100, "raw menu must not be mutated");

// price guard on the marked-up menu rejects restaurant-price orders, accepts customer price
assert.ok(findUnderpricedItem([{ itemId: "b", price: 50, quantity: 1 }], m));
assert.equal(findUnderpricedItem([{ itemId: "b", price: 60, quantity: 1 }], m), null);

console.log("restaurant-markup-commission: all checks passed");
process.exit(0);
