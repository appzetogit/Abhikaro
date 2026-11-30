import Order from "../../order/models/Order.js";
import Hotel from "../models/Hotel.js";
import HotelWallet from "../models/HotelWallet.js";
import { getHotelCommissionFromOrder } from "../../order/utils/hotelCommissionBase.js";
import {
  updateSettlementOnStatusChange,
  calculateOrderSettlement,
} from "../../order/services/orderSettlementService.js";
import { distributeCommissions } from "../../order/services/commissionDistributionService.js";
import mongoose from "mongoose";

/**
 * Get all orders for a specific hotel
 * @route GET /api/hotel/orders
 * @access Private (Hotel Admin)
 */
export const getHotelOrders = async (req, res) => {
  try {
    const hotelId = req.hotel.hotelId;
    const _id = req.hotel._id;
    const { status, page = 1, limit = 20 } = req.query;

    // Build query - use both string ID and ObjectId for robust matching
    const query = {
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
      isDeleted: { $ne: true },
    };

    // Filter by status if provided
    if (status && status !== "all") {
      query.status = status;
    }

    // Fetch orders with pagination
    const skip = (page - 1) * limit;
    const orders = await Order.find(query)
      .populate("userId", "name phone email profileImage")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    // Get total count for pagination
    const totalOrders = await Order.countDocuments(query);

    return res.status(200).json({
      success: true,
      data: {
        orders,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalOrders / limit),
          totalOrders,
          ordersPerPage: parseInt(limit),
        },
      },
    });
  } catch (error) {
    console.error("Error fetching hotel orders:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch orders",
      error: error.message,
    });
  }
};

/**
 * Get order details by ID
 * @route GET /api/hotel/orders/:orderId
 * @access Private (Hotel Admin)
 */
export const getOrderDetails = async (req, res) => {
  try {
    const { hotelId, _id } = req.hotel; // From auth middleware
    const { orderId } = req.params;

    // Find order and verify it belongs to this hotel
    const order = await Order.findOne({
      orderId,
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
      isDeleted: { $ne: true },
    }).populate("userId", "name phone email profileImage");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or does not belong to this hotel",
      });
    }

    return res.status(200).json({
      success: true,
      data: { order },
    });
  } catch (error) {
    console.error("Error fetching order details:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch order details",
      error: error.message,
    });
  }
};

/**
 * Accept an order
 * @route POST /api/hotel/orders/:orderId/accept
 * @access Private (Hotel Admin)
 */
export const acceptOrder = async (req, res) => {
  try {
    const { hotelId, _id } = req.hotel; // From auth middleware
    const { orderId } = req.params;

    // Find order and verify it belongs to this hotel
    const order = await Order.findOne({
      orderId,
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
      isDeleted: { $ne: true },
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or does not belong to this hotel",
      });
    }

    // Check if order is in pending status
    if (order.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot accept order with status: ${order.status}`,
      });
    }

    // Update order status to confirmed
    order.status = "confirmed";
    order.tracking.confirmed = {
      status: true,
      timestamp: new Date(),
    };
    await order.save();

    // Calculate settlement
    try {
      await calculateOrderSettlement(order._id);
    } catch (settlementError) {
      console.error("Error calculating settlement on accept:", settlementError);
    }

    // TODO: Send notification to user about order acceptance
    // You can integrate Socket.io or push notification here

    return res.status(200).json({
      success: true,
      message: "Order accepted successfully",
      data: { order },
    });
  } catch (error) {
    console.error("Error accepting order:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to accept order",
      error: error.message,
    });
  }
};

/**
 * Reject an order
 * @route POST /api/hotel/orders/:orderId/reject
 * @access Private (Hotel Admin)
 */
export const rejectOrder = async (req, res) => {
  try {
    const { hotelId, _id } = req.hotel; // From auth middleware
    const { orderId } = req.params;
    const { reason } = req.body;

    // Find order and verify it belongs to this hotel
    const order = await Order.findOne({
      orderId,
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
      isDeleted: { $ne: true },
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or does not belong to this hotel",
      });
    }

    // Check if order is in pending status
    if (order.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot reject order with status: ${order.status}`,
      });
    }

    // Update order status to cancelled
    order.status = "cancelled";
    order.cancelledAt = new Date();
    order.cancelledBy = "restaurant"; // Using 'restaurant' as hotel admin
    order.cancellationReason = reason || "Rejected by hotel";
    await order.save();

    // TODO: Send notification to user about order rejection
    // TODO: Process refund if payment was already made

    return res.status(200).json({
      success: true,
      message: "Order rejected successfully",
      data: { order },
    });
  } catch (error) {
    console.error("Error rejecting order:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to reject order",
      error: error.message,
    });
  }
};

/**
 * Get order statistics for hotel dashboard
 * @route GET /api/hotel/orders/stats
 * @access Private (Hotel Admin)
 */
export const getOrderStats = async (req, res) => {
  try {
    const hotelIdStr = req.hotel.hotelId;
    const hotelObjectId = req.hotel._id;

    const hotel = await Hotel.findById(hotelObjectId).lean();
    if (!hotel) {
      return res
        .status(404)
        .json({ success: false, message: "Hotel not found" });
    }

    // Default to 10% hotel commission if not configured (legacy hotels may have 0)
    const hotelPct =
      typeof hotel.commission === "number" && hotel.commission > 0
        ? hotel.commission
        : 10;

    const hotelOrderMatch = {
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: hotelObjectId },
        { hotelReference: { $in: [hotelIdStr, hotelObjectId.toString()] } },
      ],
    };

    const statsResult = await Order.aggregate([
      { $match: hotelOrderMatch },
      {
        $facet: {
          counts: [
            {
              $group: {
                _id: "$status",
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]);

    const financialMatch = {
      $and: [
        hotelOrderMatch,
        { status: { $ne: "cancelled" } },
        {
          $or: [
            { "payment.status": "completed" },
            {
              $and: [
                { "payment.method": { $in: ["pay_at_hotel", "cash"] } },
                { status: "delivered" },
              ],
            },
          ],
        },
      ],
    };

    const finOrders = await Order.find(financialMatch)
      .select(
        "pricing payment.method payment.status status cashCollected hotelCashSettled items",
      )
      .lean();

    let totalRevenue = 0;
    let yourEarnings = 0;
    let totalCashCollected = 0;
    for (const order of finOrders) {
      totalRevenue += order.pricing?.total || 0;
      yourEarnings += getHotelCommissionFromOrder(order, hotelPct);
      const pm = order.payment?.method;
      if (
        (pm === "pay_at_hotel" || pm === "cash") &&
        order.cashCollected === true &&
        order.hotelCashSettled !== true
      ) {
        totalCashCollected += order.pricing?.total || 0;
      }
    }

    const financial = {
      totalRevenue,
      yourEarnings,
      totalCashCollected,
    };

    const facet = statsResult[0];
    const counts = facet.counts.reduce((acc, curr) => {
      acc[curr._id] = curr.count;
      return acc;
    }, {});

    // Optional override from wallet if admin has manually adjusted cash collected
    let overrideCashCollected = null;
    try {
      const wallet = await HotelWallet.findOne({ hotelId: hotelObjectId })
        .select("manualCashCollectedOverride")
        .lean();
      if (
        wallet &&
        typeof wallet.manualCashCollectedOverride === "number" &&
        wallet.manualCashCollectedOverride >= 0
      ) {
        overrideCashCollected = wallet.manualCashCollectedOverride;
      }
    } catch (walletErr) {
      console.error(
        "Error reading hotel wallet for stats cash override:",
        walletErr,
      );
    }

    const finalCashCollected =
      overrideCashCollected != null
        ? overrideCashCollected
        : financial.totalCashCollected || 0;

    const finalResult = {
      totalRequests: counts.delivered || 0,
      pending: counts.pending || 0,
      confirmed: counts.confirmed || 0,
      completed:
        (counts.delivered || 0) +
        (counts.ready || 0) +
        (counts.out_for_delivery || 0) +
        (counts.preparing || 0),
      cancelled: counts.cancelled || 0,
      totalRevenue: Math.round(financial.totalRevenue * 100) / 100,
      yourEarnings: Math.round(financial.yourEarnings * 100) / 100,
      totalHotelRevenue: Math.round(financial.yourEarnings * 100) / 100,
      totalCashCollected: Math.round(finalCashCollected * 100) / 100,
    };

    return res.status(200).json({
      success: true,
      data: finalResult,
    });
  } catch (error) {
    console.error("Error fetching order stats:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch order statistics",
      error: error.message,
    });
  }
};

/**
 * Collect payment for an order (Cash/Pay at Hotel)
 * @route POST /api/hotel/orders/:orderId/collect-payment
 * @access Private (Hotel Admin)
 */
export const collectPayment = async (req, res) => {
  try {
    const { hotelId, _id } = req.hotel; // From auth middleware
    const { orderId } = req.params;

    // Find order and verify it belongs to this hotel
    const order = await Order.findOne({
      orderId,
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
      isDeleted: { $ne: true },
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or does not belong to this hotel",
      });
    }

    // Prevent duplicate collection or cancelled orders
    if (order.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: "Order is cancelled. Cannot collect payment.",
      });
    }

    if (order.cashCollected || order.payment.status === "completed") {
      return res.status(400).json({
        success: false,
        message: "Payment has already been collected for this order.",
      });
    }

    // Update payment status and cash collected flag (hotel-side completion)
    // IMPORTANT: Do NOT change global order.status here, so restaurant / delivery flow remains independent.
    order.payment.status = "completed";
    order.cashCollected = true;

    await order.save();

    // Trigger QR Commission split for Pay at Hotel
    try {
      await distributeCommissions(order._id);
      console.log(
        `✅ QR commission distributed for cash collected order ${order.orderId}`,
      );
    } catch (distErr) {
      console.error(
        `❌ Failed to distribute QR commission on cash collection: ${distErr.message}`,
      );
    }

    // Trigger settlement update (Legacy/Existing Logic)
    try {
      if (
        order.payment.method === "pay_at_hotel" ||
        order.payment.method === "cash"
      ) {
        const OrderSettlement = (
          await import("../../order/models/OrderSettlement.js")
        ).default;
        await OrderSettlement.findOneAndUpdate(
          { orderId: order._id },
          {
            "adminEarning.adminCommissionStatus": "received", // Mark as received since cash is collected
            settlementStatus: "completed",
          },
        );
      }
    } catch (settlementError) {
      console.error(
        "Error updating settlement after cash collection:",
        settlementError,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Payment collected successfully and order completed.",
      data: { order },
    });
  } catch (error) {
    console.error("Error collecting payment:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to collect payment",
      error: error.message,
    });
  }
};
/**
 * Get settlement summary for a hotel
 * @route GET /api/hotel/orders/settlement-summary
 * @access Private (Hotel Admin)
 */
export const getSettlementSummary = async (req, res) => {
  try {
    const hotelIdStr = req.hotel.hotelId;
    const hotelObjectId = req.hotel._id;

    const hotel = await Hotel.findById(hotelObjectId).lean();
    if (!hotel) {
      return res
        .status(404)
        .json({ success: false, message: "Hotel not found" });
    }

    // Default to 10% hotel commission if not configured (legacy hotels may have 0)
    const hotelPct =
      typeof hotel.commission === "number" && hotel.commission > 0
        ? hotel.commission
        : 10;

    // Aggregation for settlement
    const settlementAggregation = await Order.aggregate([
      {
        $match: {
          $or: [
            { _id: { $in: req.settlementOrderIds || [] } },
            { hotelId: hotelObjectId },
            { hotelReference: { $in: [hotelIdStr, hotelObjectId.toString()] } },
          ],
          "payment.method": { $in: ["pay_at_hotel", "cash"] },
          status: { $ne: "cancelled" },
          // Rider already took this cash from the hotel => nothing left for the hotel to settle.
          hotelCashSettled: { $ne: true },
        },
      },
      {
        $project: {
          total: { $ifNull: ["$pricing.total", 0] },
          cashCollected: "$cashCollected",
          hotelCashSettled: "$hotelCashSettled",
          status: "$status",
          restaurantShare: "$restaurantShare",
          adminComm: {
            $ifNull: [
              "$commissionBreakdown.admin",
              {
                $divide: [
                  {
                    $multiply: [
                      { $ifNull: ["$pricing.total", 0] },
                      Number(hotel.adminCommission) || 0,
                    ],
                  },
                  100,
                ],
              },
            ],
          },
          hotelComm: {
            $ifNull: [
              "$commissionBreakdown.hotel",
              {
                $divide: [
                  {
                    $multiply: [
                      { $ifNull: ["$pricing.total", 0] },
                      hotelPct,
                    ],
                  },
                  100,
                ],
              },
            ],
          },
        },
      },
      {
        $addFields: {
          // Stored restaurant share (set at order creation); legacy orders: total - admin - hotel.
          restComm: {
            $cond: [
              { $gt: [{ $ifNull: ["$restaurantShare", 0] }, 0] },
              "$restaurantShare",
              { $subtract: ["$total", { $add: ["$adminComm", "$hotelComm"] }] },
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          totalCashCollected: {
            $sum: {
              $cond: [
                {
                  $and: [
                    // Count all Pay at Hotel/Cash orders not yet settled by delivery
                    { $ne: ["$hotelCashSettled", true] },
                  ],
                },
                "$total",
                0,
              ],
            },
          },
          // Markup model: restaurant gets its stored share; admin gets everything else except the
          // hotel's commission (markup share + platform fee + delivery fee + GST).
          restaurantAmountDue: { $sum: "$restComm" },
          adminCommissionDue: {
            $sum: { $subtract: ["$total", { $add: ["$restComm", "$hotelComm"] }] },
          },
          cashHeld: { $sum: "$total" },
        },
      },
    ]);

    const result = settlementAggregation[0] || {
      totalCashCollected: 0,
      adminCommissionDue: 0,
      restaurantAmountDue: 0,
      cashHeld: 0,
    };

    // Allow admin-side manual override from wallet
    let finalCashCollected = result.totalCashCollected || 0;
    try {
      const wallet = await HotelWallet.findOne({ hotelId: hotelObjectId })
        .select("manualCashCollectedOverride")
        .lean();
      if (
        wallet &&
        typeof wallet.manualCashCollectedOverride === "number" &&
        wallet.manualCashCollectedOverride >= 0
      ) {
        finalCashCollected = wallet.manualCashCollectedOverride;
      }
    } catch (walletErr) {
      console.error(
        "Error reading hotel wallet for settlement cash override:",
        walletErr,
      );
    }

    const summary = {
      totalCashCollected: Math.round(finalCashCollected * 100) / 100,
      adminCommissionDue: Math.round(result.adminCommissionDue * 100) / 100,
      restaurantAmountDue: Math.round(result.restaurantAmountDue * 100) / 100,
      // The hotel hands ALL cash it holds to the rider; its commission comes via the hotel wallet.
      settlementAmount: Math.round(result.cashHeld * 100) / 100,
      settlementPaid: 0,
      remainingSettlement: Math.round(result.cashHeld * 100) / 100,
    };

    return res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (error) {
    console.error("Error fetching settlement summary:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch settlement summary",
      error: error.message,
    });
  }
};

/**
 * Mark an order as delivered
 * @route POST /api/hotel/orders/:orderId/deliver
 * @access Private (Hotel Admin)
 */
export const markOrderAsDelivered = async (req, res) => {
  try {
    const { hotelId, _id } = req.hotel;
    const { orderId } = req.params;

    const order = await Order.findOne({
      orderId,
      $or: [
        { _id: { $in: req.settlementOrderIds || [] } },
        { hotelId: _id },
        { hotelReference: hotelId },
        { hotelReference: _id.toString() },
      ],
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.status === "delivered") {
      return res.status(400).json({
        success: false,
        message: "Order is already delivered",
      });
    }

    const previousStatus = order.status;
    order.status = "delivered";
    order.deliveredAt = new Date();

    if (!order.tracking.delivered) {
      order.tracking.delivered = {
        status: true,
        timestamp: new Date(),
      };
    }

    await order.save();

    // Trigger settlement update
    try {
      await updateSettlementOnStatusChange(
        order._id,
        "delivered",
        previousStatus,
      );
    } catch (settlementError) {
      console.error("Error updating settlement on delivery:", settlementError);
    }

    // Pay-at-hotel / Cash QR orders:
    // Some hotels mark "Delivered" without tapping "Collect Payment".
    // Ensure commissions are distributed so restaurant wallet is credited.
    try {
      const isPayAtHotelOrCash =
        order.payment?.method === "pay_at_hotel" || order.payment?.method === "cash";

      if (isPayAtHotelOrCash) {
        // Mark payment/cash as collected on delivery (fallback behavior)
        if (order.payment?.status !== "completed") {
          order.payment.status = "completed";
        }
        if (order.cashCollected !== true) {
          order.cashCollected = true;
        }
        await order.save();

        // Distribute QR commissions (credits restaurant/admin/hotel wallets)
        if (!order.commissionDistributed && order.orderType === "QR") {
          await distributeCommissions(order._id);
        }
      }
    } catch (distErr) {
      console.error(
        `❌ Failed to distribute QR commission on delivery for order ${order?.orderId}:`,
        distErr?.message || distErr,
      );
    }

    return res.status(200).json({
      success: true,
      message: "Order marked as delivered successfully.",
      data: { order },
    });
  } catch (error) {
    console.error("Error marking order as delivered:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to mark order as delivered",
      error: error.message,
    });
  }
};
