import mongoose from "mongoose";
import RestaurantCommission, { removeMarkup } from "../../admin/models/RestaurantCommission.js";

const orderItemSchema = new mongoose.Schema(
  {
    itemId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    price: {
      type: Number,
      required: true,
    },
    // Restaurant's own price (price minus admin markup), stamped once at order creation
    restaurantPrice: {
      type: Number,
      default: null,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    image: {
      type: String,
    },
    description: {
      type: String,
    },
    isVeg: {
      type: Boolean,
      default: true,
    },
    selectedVariantId: {
      type: String,
      default: null,
    },
    selectedVariantName: {
      type: String,
      default: null,
    },
    category: {
      type: String,
      default: '',
    },
    preparationTime: {
      type: String,
      default: '',
    },
  },
  { _id: true },
);

const orderSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
      unique: true,
      // Note: unique: true automatically creates an index, so index: true is redundant
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    userName: {
      type: String,
      default: null,
    },
    userPhone: {
      type: String,
      default: null,
    },
    restaurantId: {
      type: String,
      required: true,
    },
    restaurantName: {
      type: String,
      required: true,
    },
    hotelReference: {
      type: String,
      default: null, // Hotel ID if order came from hotel QR code
      index: true,
    },
    hotelName: {
      type: String,
      default: null, // Hotel name for reference
    },
    hotelId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hotel",
      default: null,
    },
    roomNumber: {
      type: String,
      default: null,
      validate: {
        validator: function (value) {
          // Room number is required only for pay_at_hotel payment method
          if (this.payment && this.payment.method === "pay_at_hotel") {
            return value && value.trim().length > 0;
          }
          return true; // Not required for other payment methods
        },
        message: "Room number is required for Pay at Hotel orders",
      },
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: function (items) {
          return items && items.length > 0;
        },
        message: "Order must have at least one item",
      },
    },
    address: {
      label: {
        type: String,
        enum: ["Home", "Office", "Other", "Live", "live"],
      },
      street: String,
      additionalDetails: String,
      city: String,
      state: String,
      zipCode: String,
      formattedAddress: String, // Complete formatted address from live location
      location: {
        type: {
          type: String,
          enum: ["Point"],
          default: "Point",
        },
        coordinates: {
          type: [Number], // [longitude, latitude]
          default: [0, 0],
        },
      },
      // Explicit lat/lng for easy access (from Firebase or live location)
      latitude: {
        type: Number,
        default: null,
      },
      longitude: {
        type: Number,
        default: null,
      },
    },
    // Restaurant location saved at order creation time (from zone setup)
    restaurantLocation: {
      latitude: {
        type: Number,
        default: null,
      },
      longitude: {
        type: Number,
        default: null,
      },
      location: {
        type: {
          type: String,
          enum: ["Point"],
          default: "Point",
        },
        coordinates: {
          type: [Number], // [longitude, latitude]
          default: [0, 0],
        },
      },
    },
    // Zone where the order and restaurant belong
    zoneId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Zone',
      default: null,
      index: true,
    },
    zoneName: {
      type: String,
      default: null,
    },
    pricing: {
      subtotal: {
        type: Number,
        required: true,
        min: 0,
      },
      deliveryFee: {
        type: Number,
        default: 0,
        min: 0,
      },
      platformFee: {
        type: Number,
        default: 0,
        min: 0,
      },
      tax: {
        type: Number,
        default: 0,
        min: 0,
      },
      discount: {
        type: Number,
        default: 0,
        min: 0,
      },
      // Extra discount funded by admin/platform offers (e.g. category offers)
      adminOfferDiscount: {
        type: Number,
        default: 0,
        min: 0,
      },
      // Category ID from AdminCategoryManagement for which admin offer was applied
      adminOfferCategoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "AdminCategoryManagement",
      },
      // Optional label/name for the admin offer applied (e.g. "Paneer 10% OFF")
      adminOfferName: {
        type: String,
      },
      // Optional percentage for admin offer (for reporting)
      adminOfferPercent: {
        type: Number,
        default: 0,
        min: 0,
      },
      total: {
        type: Number,
        required: true,
        min: 0,
      },
      couponCode: {
        type: String,
      },
    },
    // Commission Details
    commissionBreakdown: {
      hotel: { type: Number, default: 0 },
      user: { type: Number, default: 0 },
      admin: { type: Number, default: 0 },
      restaurant: { type: Number, default: 0 },
    },
    commissionPercentages: {
      hotel: { type: Number, default: 0 },
      user: { type: Number, default: 0 },
      admin: { type: Number, default: 0 },
      restaurant: { type: Number, default: 0 },
    },
    // Final split amounts
    hotelCommission: { type: Number, default: 0 },
    adminCommission: { type: Number, default: 0 },
    restaurantShare: { type: Number, default: 0 },
    cashCollected: { type: Boolean, default: false },
    /**
     * For Pay-at-Hotel / Cash QR orders:
     * - cashCollected = hotel has received cash from guest
     * - hotelCashSettled = hotel has handed over that cash to platform/delivery
     *   (so it should no longer count towards "Total Cash Collected" on hotel dashboard)
     */
    hotelCashSettled: { type: Boolean, default: false },
    commissionDistributed: { type: Boolean, default: false },
    payment: {
      method: {
        type: String,
        enum: ["razorpay", "cash", "wallet", "upi", "card", "pay_at_hotel"],
        required: true,
      },
      status: {
        type: String,
        enum: ["pending", "processing", "completed", "failed", "refunded"],
        default: "pending",
      },
      razorpayOrderId: {
        type: String,
      },
      razorpayPaymentId: {
        type: String,
      },
      razorpaySignature: {
        type: String,
      },
      transactionId: {
        type: String,
      },
      // Link back to payment intent when applicable
      paymentIntentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "PaymentIntent"
      },
      // Razorpay refund details (for online payments)
      refund: {
        refundId: { type: String, default: null },
        status: { type: String, default: null }, // e.g. 'processed'/'pending' from our side or Razorpay status
        amountPaise: { type: Number, default: null },
        amount: { type: Number, default: null }, // rupees
        speedRequested: { type: String, default: null }, // e.g. 'optimum'
        speedProcessed: { type: String, default: null }, // actual speed applied by Razorpay
        razorpayStatus: { type: String, default: null }, // Razorpay refund status
        createdAt: { type: Date, default: null },
        processedAt: { type: Date, default: null },
        message: { type: String, default: null },
      }
    },
    status: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "preparing",
        "ready",
        "out_for_delivery",
        "delivered",
        "cancelled",
      ],
      default: "pending",
      index: true,
    },
    tracking: {
      confirmed: {
        status: { type: Boolean, default: false },
        timestamp: { type: Date },
      },
      preparing: {
        status: { type: Boolean, default: false },
        timestamp: { type: Date },
      },
      ready: {
        status: { type: Boolean, default: false },
        timestamp: { type: Date },
      },
      outForDelivery: {
        status: { type: Boolean, default: false },
        timestamp: { type: Date },
      },
      delivered: {
        status: { type: Boolean, default: false },
        timestamp: { type: Date },
      },
    },
    deliveryFleet: {
      type: String,
      enum: ["standard", "fast", "pure_veg"],
      default: "standard",
    },
    note: {
      type: String,
    },
    // Instructions meant for the delivery partner (kept separate from restaurant note)
    deliveryInstructions: {
      type: String,
      default: "",
    },
    sendCutlery: {
      type: Boolean,
      default: true,
    },
    deliveryPartnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Delivery",
    },
    estimatedDeliveryTime: {
      type: Number, // in minutes
      default: 30,
    },
    // Enhanced ETA tracking
    eta: {
      min: {
        type: Number, // minimum ETA in minutes
        default: 25,
      },
      max: {
        type: Number, // maximum ETA in minutes
        default: 30,
      },
      lastUpdated: {
        type: Date,
        default: Date.now,
      },
      additionalTime: {
        type: Number, // Additional time added by restaurant (in minutes)
        default: 0,
      },
    },
    // Preparation time from menu items
    preparationTime: {
      type: Number, // Calculated dynamic food preparation time (in minutes)
      default: 0,
    },
    // Detailed dynamic ETA breakdown (food prep + distance delivery)
    etaDetails: {
      foodPreparationTime: { type: Number, default: 0 },
      deliveryTime: { type: Number, default: 0 },
      totalETA: { type: Number, default: 0 },
      distanceKm: { type: Number, default: 0 },
      mainItem: {
        itemId: String,
        name: String,
        baseTime: Number,
        quantity: Number,
        adjustedTime: Number,
      },
      itemsBreakdown: [
        {
          itemId: String,
          name: String,
          category: String,
          baseTime: Number,
          quantity: Number,
          slabPercent: Number,
          adjustedTime: Number,
          categoryOverhead: Number,
          quantityOverhead: Number,
          isMainItem: Boolean,
        },
      ],
      calculatedAt: { type: Date, default: Date.now },
    },
    // Order Type (Direct vs QR)
    orderType: {
      type: String,
      enum: ["DIRECT", "QR"],
      default: "DIRECT",
    },
    deliveredAt: {
      type: Date,
    },
    billImageUrl: {
      type: String,
      default: null,
    },
    cancelledAt: {
      type: Date,
    },
    cancellationReason: {
      type: String,
    },
    cancelledBy: {
      type: String,
      enum: ["user", "restaurant", "admin"],
      default: null,
    },
    acceptedByAdmin: {
      type: Boolean,
      default: false,
    },
    adminAccepted: {
      type: Boolean,
      default: false,
    },
    // Customer Review and Rating
    review: {
      rating: {
        type: Number,
        min: 1,
        max: 5,
        sparse: true,
      },
      comment: {
        type: String,
        trim: true,
        maxlength: 1000,
      },
      submittedAt: {
        type: Date,
      },
      reviewedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        sparse: true,
      },
    },
    assignmentInfo: {
      restaurantId: String,
      distance: Number, // Distance in km
      distanceMethod: String, // 'osrm' = road distance (trusted); else recomputed
      // Monotonically increases whenever restaurant/admin triggers a manual resend
      // Used by clients to treat the notification as "fresh" even if previously denied.
      resendVersion: {
        type: Number,
        default: 0,
      },
      assignedBy: {
        type: String,
        enum: [
          "zone_match",
          "zone_based",
          "nearest_distance",
          "manual",
          "manual_resend",
          "admin_manual_resend",
          "nearest_available",
          "delivery_accept",
          "restaurant_accept",
          "zone_ready_broadcast",
          // Automated resend loop (restaurant/admin retry logic)
          "auto_resend_loop",
          "auto_resend",
        ],
      },
      zoneId: String,
      zoneName: String,
      deliveryPartnerId: String,
      assignedAt: Date,
      // Throttles restaurant app "Resend notification" so partners are not spammed
      lastRestaurantManualResendAt: Date,
      // Delivery partners who were notified for priority/expanded acceptance flows
      priorityDeliveryPartnerIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Delivery" }],
      expandedDeliveryPartnerIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Delivery" }],
      // Rejection history (delivery boy denies / declines the order)
      rejections: [
        {
          deliveryPartnerId: { type: mongoose.Schema.Types.ObjectId, ref: "Delivery", required: true },
          reason: { type: String, default: "" },
          rejectedAt: { type: Date, default: Date.now },
          // Snapshot of resendVersion when the deny happened (useful for analytics/debug)
          resendVersionAtReject: { type: Number, default: 0 },
        },
      ],
    },
    deliveryState: {
      status: {
        type: String,
        enum: [
          "pending",
          "accepted",
          "reached_pickup",
          "order_confirmed",
          "en_route_to_delivery",
          "reached_delivery",
          "delivered",
        ],
        default: "pending",
      },
      currentPhase: {
        type: String,
        enum: [
          "assigned",
          "en_route_to_pickup",
          "at_pickup",
          "en_route_to_delivery",
          "at_delivery",
          "completed",
        ],
        default: "assigned",
      },
      acceptedAt: Date,
      reachedPickupAt: Date,
      orderIdConfirmedAt: Date,
      routeToPickup: {
        coordinates: [[Number]], // [[lat, lng], ...]
        distance: Number, // in km
        duration: Number, // in minutes
        calculatedAt: Date,
        method: String, // 'osrm', 'dijkstra', 'haversine_fallback'
      },
      routeToDelivery: {
        coordinates: [[Number]], // [[lat, lng], ...]
        distance: Number, // in km
        duration: Number, // in minutes
        calculatedAt: Date,
        method: String, // 'osrm', 'dijkstra', 'haversine'
      },
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

// Indexes for better query performance
orderSchema.index({ createdAt: -1 });
orderSchema.index({ isDeleted: 1, createdAt: -1 });
orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ "payment.razorpayOrderId": 1 });
// Additional indexes for scalability
orderSchema.index({ deliveryPartnerId: 1, status: 1, createdAt: -1 });
orderSchema.index({ hotelId: 1, createdAt: -1 });
orderSchema.index({ "payment.method": 1, "payment.status": 1 });
orderSchema.index({ createdAt: -1, status: 1 }); // Compound for admin queries
orderSchema.index({ restaurantId: 1, createdAt: -1 }); // For restaurant history

// Generate order ID before saving (fallback if not provided)
orderSchema.pre("save", async function (next) {
  if (!this.orderId) {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 1000);
    this.orderId = `ORD-${timestamp}-${random}`;
  }
  next();
});

// Stamp restaurant price on new orders (both checkout and Razorpay paths save here).
// Markup % is read at creation so later commission changes don't rewrite old orders.
orderSchema.pre("save", async function () {
  if (!this.isNew || !this.restaurantId || !this.items?.length) return;
  const pct = await RestaurantCommission.getMarkupPercent(this.restaurantId);
  for (const item of this.items) {
    if (item.restaurantPrice == null) item.restaurantPrice = removeMarkup(item.price, pct);
  }
});

// Update tracking when status changes
orderSchema.pre("save", function (next) {
  const now = new Date();

  if (this.isModified("status")) {
    switch (this.status) {
      case "confirmed":
        if (!this.tracking.confirmed.status) {
          this.tracking.confirmed = { status: true, timestamp: now };
        }
        break;
      case "preparing":
        if (!this.tracking.preparing.status) {
          this.tracking.preparing = { status: true, timestamp: now };
        }
        break;
      case "ready":
        if (!this.tracking.ready.status) {
          this.tracking.ready = { status: true, timestamp: now };
        }
        break;
      case "out_for_delivery":
        if (!this.tracking.outForDelivery.status) {
          this.tracking.outForDelivery = { status: true, timestamp: now };
        }
        break;
      case "delivered":
        if (!this.tracking.delivered.status) {
          this.tracking.delivered = { status: true, timestamp: now };
          this.deliveredAt = now;
        }
        break;
      case "cancelled":
        if (!this.cancelledAt) {
          this.cancelledAt = now;
        }
        break;
    }
  }

  next();
});

export default mongoose.model("Order", orderSchema);
