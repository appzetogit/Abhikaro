import mongoose from 'mongoose';

const commissionRuleSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['amount', 'percentage'],
    required: true
  },
  value: {
    type: Number,
    required: true,
    min: 0,
    validate: {
      validator: function(value) {
        if (this.type === 'percentage') {
          return value >= 0 && value <= 100;
        }
        return value >= 0;
      },
      message: 'Percentage must be between 0-100, amount must be >= 0'
    }
  },
  minOrderAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  maxOrderAmount: {
    type: Number,
    default: null, // null means unlimited
    validate: {
      validator: function(value) {
        if (value === null || value === undefined) return true;
        return value > this.minOrderAmount;
      },
      message: 'Maximum order amount must be greater than minimum order amount'
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  priority: {
    type: Number,
    default: 0, // Higher priority rules are checked first
    min: 0
  }
}, { _id: true });

const restaurantCommissionSchema = new mongoose.Schema(
  {
    restaurant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      unique: true
    },
    restaurantName: {
      type: String,
      required: true,
      trim: true
    },
    restaurantId: {
      type: String,
      required: true
    },
    // Multiple commission rules
    commissionRules: [commissionRuleSchema],
    // Default commission (fallback if no rules match)
    defaultCommission: {
      type: {
        type: String,
        enum: ['amount', 'percentage'],
        default: 'percentage'
      },
      value: {
        type: Number,
        default: 30, // Default 30% commission
        min: 0,
        validate: {
          validator: function(value) {
            if (this.type === 'percentage') {
              return value >= 0 && value <= 100;
            }
            return value >= 0;
          },
          message: 'Percentage must be between 0-100, amount must be >= 0'
        }
      }
    },
    status: {
      type: Boolean,
      default: true
    },
    // Created by admin
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      required: true
    },
    // Updated by admin
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin'
    },
    // Notes/remarks
    notes: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

// Indexes
restaurantCommissionSchema.index({ status: 1 });
restaurantCommissionSchema.index({ createdAt: -1 });
restaurantCommissionSchema.index({ createdBy: 1 });

/**
 * MARKUP MODEL: the admin commission is added ON TOP of the restaurant's price.
 * Restaurant sets ₹100, commission 20% → customer sees ₹120, restaurant earns ₹100,
 * admin earns ₹20 (+ GST/platform/delivery margin, handled in settlement).
 */
export const DEFAULT_MARKUP_PERCENT = 30; // restaurants with no commission saved

export const markupPercentOf = (doc) => {
  if (!doc) return DEFAULT_MARKUP_PERCENT;
  if (doc.status === false) return 0;
  return doc.defaultCommission?.type === 'percentage' ? Number(doc.defaultCommission.value) || 0 : 0;
};

// Customer-facing price. Rounded to whole rupees like the rest of the bill.
export const applyMarkup = (price, pct) => {
  const n = Number(price);
  return n > 0 && pct > 0 ? Math.round(n * (1 + pct / 100)) : price;
};

// Inverse of applyMarkup: customer price → restaurant price.
// Exact for whole-rupee restaurant prices (round(x*k)/k is within 0.5 of x); else 2 decimals.
export const removeMarkup = (price, pct) => {
  const n = Number(price);
  if (!(n > 0) || !(pct > 0)) return price;
  const k = 1 + pct / 100;
  const whole = Math.round(n / k);
  return Math.round(whole * k) === n ? whole : Math.round((n / k) * 100) / 100;
};

// Admin share of a customer-facing (marked-up) amount; restaurant keeps amount - share.
// Pass the order items: customer prices are rounded (356 × 1.1 = 391.6 → 392), so amount / 1.1
// would hand the restaurant ₹356.36. With items the restaurant gets exactly its own price
// (item.restaurantPrice, else removeMarkup) and the rounding paise go to admin.
// amount = items subtotal − discount; the discount is still shared as before (discount / k).
export const markupShare = (amount, pct, items) => {
  const n = Number(amount) || 0;
  if (!(pct > 0)) return 0;
  const k = 1 + pct / 100;
  const list = Array.isArray(items) ? items.filter((i) => Number(i?.price) > 0) : [];
  const qty = (i) => Number(i.quantity) || 1;
  const subtotal = list.reduce((t, i) => t + Number(i.price) * qty(i), 0);
  if (list.length && n > 0 && n <= subtotal + 0.01) {
    const own = list.reduce((t, i) => t + Number(i.restaurantPrice ?? removeMarkup(i.price, pct)) * qty(i), 0);
    const restaurantNet = own - (subtotal - n) / k;
    return Math.round(Math.max(0, n - restaurantNet) * 100) / 100;
  }
  return Math.round((n - n / k) * 100) / 100;
};

const markupItem = (item, pct) => ({
  ...item,
  price: applyMarkup(item.price, pct),
  ...(item.originalPrice ? { originalPrice: applyMarkup(item.originalPrice, pct) } : {}),
  ...(item.discountType === 'Fixed' && item.discountAmount ? { discountAmount: applyMarkup(item.discountAmount, pct) } : {}),
  ...(Array.isArray(item.variations) ? { variations: item.variations.map((v) => ({ ...v, price: applyMarkup(v.price, pct) })) } : {}),
});

// Returns a copy of a (lean) menu with customer-facing prices. Never save the result.
export const markupMenu = (menu, pct) => {
  if (!menu || !(pct > 0)) return menu;
  const items = (list) => (Array.isArray(list) ? list.map((i) => markupItem(i, pct)) : list);
  return {
    ...menu,
    ...(Array.isArray(menu.sections) ? {
      sections: menu.sections.map((s) => ({
        ...s,
        items: items(s.items),
        ...(Array.isArray(s.subsections) ? { subsections: s.subsections.map((ss) => ({ ...ss, items: items(ss.items) })) } : {}),
      })),
    } : {}),
    ...(Array.isArray(menu.addons) ? { addons: menu.addons.map((a) => ({ ...a, price: applyMarkup(a.price, pct) })) } : {}),
  };
};

// Commission = admin markup share of a customer-facing amount
restaurantCommissionSchema.methods.calculateCommission = function(orderAmount, items) {
  const value = markupPercentOf(this);
  const commission = markupShare(orderAmount, value, items);
  return {
    commission,
    type: 'percentage',
    value,
    orderAmount,
    rule: null,
    defaultUsed: true,
    breakdown: { orderAmount, commissionType: 'percentage', commissionValue: value, calculatedCommission: commission }
  };
};

// Static method to get commission for a restaurant
restaurantCommissionSchema.statics.getCommissionForRestaurant = async function(restaurantId) {
  const commission = await this.findOne({
    restaurant: restaurantId,
    status: true
  }).populate('restaurant', 'name restaurantId isActive');

  return commission;
};

// Orders store restaurantId as a string: Mongo _id or public "REST..." id
const byRestaurant = (restaurantId) =>
  /^[a-f0-9]{24}$/i.test(String(restaurantId)) ? { restaurant: restaurantId } : { restaurantId: String(restaurantId) };

restaurantCommissionSchema.statics.getMarkupPercent = async function(restaurantId) {
  const doc = await this.findOne(byRestaurant(restaurantId)).select('defaultCommission status').lean();
  return markupPercentOf(doc);
};

// Map<restaurantIdString, pct> for many restaurants in one query
restaurantCommissionSchema.statics.getMarkupPercentMap = async function(restaurantIds) {
  const docs = await this.find({ restaurant: { $in: restaurantIds } }).select('restaurant defaultCommission status').lean();
  const byId = new Map(docs.map((d) => [String(d.restaurant), d]));
  return new Map(restaurantIds.map((id) => [String(id), markupPercentOf(byId.get(String(id)))]));
};

// Static method to calculate commission for a restaurant and (customer-facing) order amount
restaurantCommissionSchema.statics.calculateCommissionForOrder = async function(restaurantId, orderAmount, items) {
  const commission = await this.findOne(byRestaurant(restaurantId));
  if (commission) return commission.calculateCommission(orderAmount, items);
  return {
    commission: markupShare(orderAmount, DEFAULT_MARKUP_PERCENT, items),
    type: 'percentage',
    value: DEFAULT_MARKUP_PERCENT,
    orderAmount,
    rule: null,
    defaultUsed: true,
    message: `No commission setup found, using default ${DEFAULT_MARKUP_PERCENT}%`
  };
};

const RestaurantCommission = mongoose.model('RestaurantCommission', restaurantCommissionSchema);

export default RestaurantCommission;

