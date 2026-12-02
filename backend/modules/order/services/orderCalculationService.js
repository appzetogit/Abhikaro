import Restaurant from '../../restaurant/models/Restaurant.js';
import Offer from '../../restaurant/models/Offer.js';
import FeeSettings from '../../admin/models/FeeSettings.js';
import AdminPromoCode from '../../admin/models/AdminPromoCode.js';
import RestaurantCommission, { applyMarkup } from '../../admin/models/RestaurantCommission.js';
import mongoose from 'mongoose';
import etaCalculationService from './etaCalculationService.js';
import { getCache, setCache, generateCacheKey, CACHE_TTL } from '../../../shared/utils/cache.js';

/**
 * Get active fee settings from database
 * Returns default values if no settings found
 */
const getFeeSettings = async () => {
  try {
    // Generate cache key
    const cacheKey = generateCacheKey('feeSettings', 'active');

    // Try to get from cache first
    const cached = await getCache(cacheKey);
    if (cached) {
      return cached;
    }

    const feeSettings = await FeeSettings.findOne({ isActive: true })
      .sort({ createdAt: -1 })
      .lean();
    
    let result;
    if (feeSettings) {
      result = feeSettings;
    } else {
      // Return default values if no active settings found
      result = {
        deliveryFee: 25,
        freeDeliveryThreshold: 149,
        platformFee: 5,
        platformFeeRanges: [],
        gstRate: 5,
      };
    }

    // Cache the result (with longer TTL since settings don't change often)
    await setCache(cacheKey, result, CACHE_TTL.FEE_SETTINGS || 3600); // 1 hour default

    return result;
  } catch (error) {
    console.error('Error fetching fee settings:', error);
    // Return default values on error
    return {
      deliveryFee: 25,
      freeDeliveryThreshold: 149,
      platformFee: 5,
      platformFeeRanges: [],
      gstRate: 5,
    };
  }
};

/**
 * Calculate delivery fee based on order value, distance, and restaurant settings
 */
export const calculateDeliveryFee = async (orderValue, restaurant, deliveryAddress = null) => {
  // Get fee settings from database
  const feeSettings = await getFeeSettings();
  
  // PRIORITY 1: Check restaurant settings for free delivery threshold (takes highest priority)
  if (restaurant?.freeDeliveryAbove) {
    if (orderValue >= restaurant.freeDeliveryAbove) {
      return 0; // Free delivery
    }
  }
  
  // PRIORITY 2: Check delivery fee ranges FIRST if configured
  // This ensures admin-configured ranges take precedence over freeDeliveryThreshold
  if (feeSettings.deliveryFeeRanges && Array.isArray(feeSettings.deliveryFeeRanges) && feeSettings.deliveryFeeRanges.length > 0) {
    // Sort ranges by min value to ensure proper checking
    const sortedRanges = [...feeSettings.deliveryFeeRanges].sort((a, b) => a.min - b.min);
    
    // Find matching range (orderValue >= min && orderValue < max)
    // For the last range, we check orderValue >= min && orderValue <= max
    for (let i = 0; i < sortedRanges.length; i++) {
      const range = sortedRanges[i];
      const isLastRange = i === sortedRanges.length - 1;
      
      if (isLastRange) {
        // Last range: include max value
        if (orderValue >= range.min && orderValue <= range.max) {
          return range.fee; // Return the fee from range (could be 0 if admin set it to 0)
        }
      } else {
        // Other ranges: exclude max value (handled by next range)
        if (orderValue >= range.min && orderValue < range.max) {
          return range.fee; // Return the fee from range (could be 0 if admin set it to 0)
        }
      }
    }
  }
  
  // PRIORITY 3: Only check freeDeliveryThreshold if NO ranges are configured or NO range matched
  // This allows admin to set ranges that override the freeDeliveryThreshold
  const freeDeliveryThreshold = feeSettings.freeDeliveryThreshold || 149;
  if (orderValue >= freeDeliveryThreshold) {
    return 0;
  }
  
  // Fallback to default delivery fee if no range matches and order value is below threshold
  const baseDeliveryFee = feeSettings.deliveryFee || 25;
  
  // TODO: Add distance-based calculation when address coordinates are available
  // if (deliveryAddress?.location?.coordinates && restaurant?.location?.coordinates) {
  //   const distance = calculateDistance(
  //     restaurant.location.coordinates,
  //     deliveryAddress.location.coordinates
  //   );
  //   deliveryFee = baseFee + (distance * perKmFee);
  // }
  
  return baseDeliveryFee;
};

/**
 * Calculate platform fee based on distance
 * @param {number} distanceInKm - Distance in kilometers (user to restaurant or restaurant to restaurant)
 * @returns {Promise<number>} Platform fee
 */
export const calculatePlatformFee = async (distanceInKm = null) => {
  const feeSettings = await getFeeSettings();
  
  // If distance is provided and platform fee ranges are configured, use distance-based calculation
  if (distanceInKm !== null && distanceInKm !== undefined && 
      feeSettings.platformFeeRanges && 
      Array.isArray(feeSettings.platformFeeRanges) && 
      feeSettings.platformFeeRanges.length > 0) {
    
    // Sort ranges by min value to ensure proper checking
    const sortedRanges = [...feeSettings.platformFeeRanges].sort((a, b) => a.min - b.min);
    
    // Find matching range (distance >= min && distance < max)
    // For the last range, we check distance >= min && distance <= max
    for (let i = 0; i < sortedRanges.length; i++) {
      const range = sortedRanges[i];
      const isLastRange = i === sortedRanges.length - 1;
      
      if (isLastRange) {
        // Last range: include max value
        if (distanceInKm >= range.min && distanceInKm <= range.max) {
          return range.fee;
        }
      } else {
        // Other ranges: exclude max value (handled by next range)
        if (distanceInKm >= range.min && distanceInKm < range.max) {
          return range.fee;
        }
      }
    }
  }
  
  // Fallback to default platform fee if no range matches or distance not provided
  return feeSettings.platformFee || 5;
};

/**
 * Calculate GST (Goods and Services Tax)
 * GST is calculated on subtotal after discounts
 */
export const calculateGST = async (subtotal, discount = 0) => {
  const taxableAmount = subtotal - discount;
  const feeSettings = await getFeeSettings();
  const gstRate = (feeSettings.gstRate || 5) / 100; // Convert percentage to decimal
  return Math.round(taxableAmount * gstRate);
};

/**
 * Calculate discount based on coupon code
 */
export const calculateDiscount = (coupon, subtotal) => {
  if (!coupon) return 0;
  
  if (coupon.minOrder && subtotal < coupon.minOrder) {
    return 0; // Minimum order not met
  }
  
  if (coupon.type === 'percentage') {
    const maxDiscount = coupon.maxDiscount || Infinity;
    const discount = Math.min(
      Math.round(subtotal * (coupon.discount / 100)),
      maxDiscount
    );
    return discount;
  } else if (coupon.type === 'flat') {
    return Math.min(coupon.discount, subtotal); // Can't discount more than subtotal
  }
  
  // Default: flat discount
  return Math.min(coupon.discount || 0, subtotal);
};

/**
 * Calculate distance between two coordinates (Haversine formula)
 * Returns distance in kilometers
 */
export const calculateDistance = (coord1, coord2) => {
  if (!coord1 || !coord2 || !Array.isArray(coord1) || !Array.isArray(coord2) || coord1.length < 2 || coord2.length < 2) {
    return 0;
  }
  const [lng1, lat1] = coord1;
  const [lng2, lat2] = coord2;
  
  // Safety guard: if coordinates are invalid, empty, or default [0, 0] (Null Island)
  if (!lat1 || !lng1 || !lat2 || !lng2 || 
      Number(lat1) === 0 || Number(lng1) === 0 || Number(lat2) === 0 || Number(lng2) === 0 ||
      (Math.abs(Number(lat1)) < 0.0001 && Math.abs(Number(lng1)) < 0.0001) ||
      (Math.abs(Number(lat2)) < 0.0001 && Math.abs(Number(lng2)) < 0.0001)) {
    return 0;
  }
  
  const R = 6371; // Earth's radius in kilometers
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distance = R * c;
  
  // If calculated distance is physically impossible for local delivery, treat as invalid
  return distance > 100 ? 0 : distance;
};

/**
 * Main function to calculate order pricing
 */
export const calculateOrderPricing = async ({
  items,
  restaurantId,
  deliveryAddress = null,
  couponCode = null,
  deliveryFleet = 'standard',
  userId = null // Add userId to fetch location from Firebase
}) => {
  try {
    // Calculate subtotal from items
    const subtotal = items.reduce((sum, item) => {
      return sum + (item.price || 0) * (item.quantity || 1);
    }, 0);
    
    if (subtotal <= 0) {
      throw new Error('Order subtotal must be greater than 0');
    }
    
    // Try to get user location from Firebase first (to avoid Google Maps API calls)
    let userLocationFromFirebase = null;
    // The address the order is delivered to decides the distance (platform fee). Firebase live
    // location is only a fallback: it moves between cart preview and order placement, which made
    // the server total differ from the one the user saw (PRICE_MISMATCH on place order).
    const addrCoords = deliveryAddress?.location?.coordinates;
    const addressHasCoords =
      (Array.isArray(addrCoords) && Number(addrCoords[0]) && Number(addrCoords[1])) ||
      (Number(deliveryAddress?.latitude) && Number(deliveryAddress?.longitude));
    if (userId && !addressHasCoords) {
      try {
        // Convert userId to string if needed
        const userIdStr = userId?.toString ? userId.toString() : String(userId);
        console.log(`🔍 Attempting to fetch user location from Firebase for user: ${userIdStr}`);
        
        const { getUserLocationFromFirebase } = await import('./firebaseTrackingService.js');
        userLocationFromFirebase = await getUserLocationFromFirebase(userIdStr);
        
        if (userLocationFromFirebase) {
          console.log('✅ User location fetched from Firebase successfully:', {
            lat: userLocationFromFirebase.lat,
            lng: userLocationFromFirebase.lng,
            city: userLocationFromFirebase.city
          });
        } else {
          console.log('ℹ️ User location not available in Firebase, will use deliveryAddress');
        }
      } catch (firebaseError) {
        // Continue with deliveryAddress if Firebase fails
        console.warn('⚠️ Failed to get user location from Firebase:', firebaseError.message);
        console.warn('Stack trace:', firebaseError.stack);
      }
    } else {
      
    }

    // Use Firebase location if available (priority), otherwise use deliveryAddress
    let effectiveDeliveryAddress = deliveryAddress;
    if (userLocationFromFirebase) {
      // Create effective delivery address from Firebase location (Firebase has priority)
      console.log('📍 Using Firebase location for order calculation');
      effectiveDeliveryAddress = {
        ...(deliveryAddress || {}), // Keep other deliveryAddress fields if present
        location: {
          type: 'Point',
          coordinates: [userLocationFromFirebase.lng, userLocationFromFirebase.lat]
        },
        latitude: userLocationFromFirebase.lat,
        longitude: userLocationFromFirebase.lng,
        address: userLocationFromFirebase.address || deliveryAddress?.address || null,
        city: userLocationFromFirebase.city || deliveryAddress?.city || null,
        state: userLocationFromFirebase.state || deliveryAddress?.state || null,
        area: userLocationFromFirebase.area || deliveryAddress?.area || null,
        formattedAddress: userLocationFromFirebase.formattedAddress || deliveryAddress?.formattedAddress || null,
        postalCode: userLocationFromFirebase.postalCode || deliveryAddress?.postalCode || null
      };
    } else if (deliveryAddress) {
      
    } else {
      console.warn('⚠️ No location available (neither Firebase nor deliveryAddress)');
    }
    
    // Get restaurant details
    let restaurant = null;
    if (restaurantId) {
      if (mongoose.Types.ObjectId.isValid(restaurantId) && restaurantId.length === 24) {
        restaurant = await Restaurant.findById(restaurantId).lean();
      }
      if (!restaurant) {
        restaurant = await Restaurant.findOne({
          $or: [
            { restaurantId: restaurantId },
            { slug: restaurantId }
          ]
        }).lean();
      }
    }
    
    // Calculate coupon / promo discount
    let discount = 0; // Restaurant-funded dish discount
    let adminOfferDiscount = 0; // Admin-funded promo code discount (does not reduce restaurant profit)
    let adminOfferName = null;
    let adminOfferPercent = 0;
    let appliedCoupon = null;
    
    if (couponCode) {
      try {
        const normalizedCouponCode = String(couponCode).trim().toUpperCase();

        // 1. Check Restaurant Dish Offers first if restaurant is present
        if (restaurant) {
          let restaurantObjectId = restaurant._id;
          if (!restaurantObjectId && mongoose.Types.ObjectId.isValid(restaurantId) && restaurantId.length === 24) {
            restaurantObjectId = new mongoose.Types.ObjectId(restaurantId);
          }

          if (restaurantObjectId) {
            const now = new Date();
            const offer = await Offer.findOne({
              restaurant: restaurantObjectId,
              status: 'active',
              'items.couponCode': normalizedCouponCode,
              startDate: { $lte: now },
              $or: [
                { endDate: { $gte: now } },
                { endDate: null }
              ]
            }).lean();

            if (offer) {
              const couponItem = offer.items.find(item => item.couponCode.toUpperCase() === normalizedCouponCode);
              if (couponItem) {
                const cartItemIds = items.map(item => item.itemId);
                const isValidForCart = couponItem.itemId && cartItemIds.includes(couponItem.itemId);
                const minOrderMet = !offer.minOrderValue || subtotal >= offer.minOrderValue;
                
                if (isValidForCart && minOrderMet) {
                  const itemInCart = items.find(item => item.itemId === couponItem.itemId);
                  if (itemInCart) {
                    const itemQuantity = itemInCart.quantity || 1;
                    // Offer prices are stored at restaurant price; customer sees them marked up
                    const pct = await RestaurantCommission.getMarkupPercent(restaurantObjectId);
                    const discountPerItem =
                      applyMarkup(couponItem.originalPrice, pct) - applyMarkup(couponItem.discountedPrice, pct);
                    discount = Math.round(discountPerItem * itemQuantity);
                    const itemSubtotal = (itemInCart.price || 0) * itemQuantity;
                    discount = Math.min(discount, itemSubtotal);
                  }
                  
                  appliedCoupon = {
                    code: normalizedCouponCode,
                    discount: discount,
                    discountPercentage: couponItem.discountPercentage,
                    minOrder: offer.minOrderValue || 0,
                    type: offer.discountType === 'percentage' ? 'percentage' : 'flat',
                    itemId: couponItem.itemId,
                    itemName: couponItem.itemName,
                    originalPrice: couponItem.originalPrice,
                    discountedPrice: couponItem.discountedPrice,
                    isAdminPromo: false,
                  };
                }
              }
            }
          }
        }

        // 2. If no restaurant dish offer matched, check Admin Promo Codes
        if (!appliedCoupon) {
          const promo = await AdminPromoCode.findOne({
            code: normalizedCouponCode,
          });

          if (promo) {
            const rId = restaurant?._id || restaurantId || null;
            const evalResult = promo.evaluateValidity({
              orderAmount: subtotal,
              currentDate: new Date(),
              restaurantId: rId ? rId.toString() : null,
            });

            if (evalResult.isValid && evalResult.discountAmount > 0) {
              adminOfferDiscount = evalResult.discountAmount;
              adminOfferName = promo.code;
              adminOfferPercent = promo.discountType === "percentage" ? promo.discountValue : 0;

              appliedCoupon = {
                code: promo.code,
                discount: adminOfferDiscount,
                discountPercentage: promo.discountType === "percentage" ? promo.discountValue : 0,
                minOrder: promo.minOrderAmount || 0,
                type: promo.discountType,
                title: promo.title,
                isAdminPromo: true,
              };
            }
          }
        }
      } catch (error) {
        console.error(`Error fetching coupon from database: ${error.message}`);
      }
    }
    
    // Calculate delivery fee (use effective delivery address)
    const deliveryFee = await calculateDeliveryFee(
      subtotal,
      restaurant,
      effectiveDeliveryAddress
    );
    
    // Apply free delivery from coupon
    const finalDeliveryFee = appliedCoupon?.freeDelivery ? 0 : deliveryFee;
    
    // Calculate distance for platform fee (use effective delivery address)
    let distanceInKm = null;
    if (effectiveDeliveryAddress?.location?.coordinates && restaurant?.location?.coordinates) {
      distanceInKm = calculateDistance(
        restaurant.location.coordinates,
        effectiveDeliveryAddress.location.coordinates
      );
    } else if (effectiveDeliveryAddress?.latitude && effectiveDeliveryAddress?.longitude && 
               restaurant?.location?.latitude && restaurant?.location?.longitude) {
      const restaurantCoords = [
        restaurant.location.longitude || restaurant.location.coordinates?.[0],
        restaurant.location.latitude || restaurant.location.coordinates?.[1]
      ];
      const deliveryCoords = [
        effectiveDeliveryAddress.longitude || effectiveDeliveryAddress.coordinates?.[0],
        effectiveDeliveryAddress.latitude || effectiveDeliveryAddress.coordinates?.[1]
      ];
      if (restaurantCoords[0] && restaurantCoords[1] && deliveryCoords[0] && deliveryCoords[1]) {
        distanceInKm = calculateDistance(restaurantCoords, deliveryCoords);
      }
    }
    
    // Calculate platform fee based on distance
    const platformFee = await calculatePlatformFee(distanceInKm);
    
    // Calculate GST on subtotal after restaurant discount
    const gst = await calculateGST(subtotal, discount);
    
    // Calculate total: User pays subtotal - restaurant discount - admin promo discount + fees
    const total = Math.max(0, subtotal - discount - adminOfferDiscount + finalDeliveryFee + platformFee + gst);
    
    // Calculate savings
    const savings = discount + adminOfferDiscount + (deliveryFee > finalDeliveryFee ? deliveryFee - finalDeliveryFee : 0);

    // Calculate dynamic ETA (Food preparation time + Distance delivery time)
    let dynamicETA = null;
    try {
      dynamicETA = await etaCalculationService.calculateDynamicETA({
        items,
        restaurantId: restaurant?._id || restaurantId,
        distanceKm: distanceInKm,
        restaurantLocation: restaurant?.location ? {
          latitude: restaurant.location.latitude || restaurant.location.coordinates?.[1],
          longitude: restaurant.location.longitude || restaurant.location.coordinates?.[0]
        } : null,
        userLocation: effectiveDeliveryAddress ? {
          latitude: effectiveDeliveryAddress.latitude || effectiveDeliveryAddress.location?.coordinates?.[1],
          longitude: effectiveDeliveryAddress.longitude || effectiveDeliveryAddress.location?.coordinates?.[0]
        } : null
      });
    } catch (etaErr) {
      console.warn("⚠️ Failed to calculate dynamic ETA in orderCalculationService:", etaErr.message);
    }
    
    return {
      subtotal: Math.round(subtotal),
      discount: Math.round(discount), // Restaurant dish discount
      adminOfferDiscount: Math.round(adminOfferDiscount), // Admin promo discount (absorbed by platform)
      adminOfferName: adminOfferName,
      adminOfferPercent: adminOfferPercent,
      deliveryFee: Math.round(finalDeliveryFee),
      platformFee: Math.round(platformFee),
      tax: gst,
      total: Math.round(total),
      savings: Math.round(savings),
      eta: dynamicETA,
      appliedCoupon: appliedCoupon ? {
        code: appliedCoupon.code,
        discount: appliedCoupon.discount,
        isAdminPromo: appliedCoupon.isAdminPromo || false,
        freeDelivery: appliedCoupon.freeDelivery || false
      } : null,
      breakdown: {
        itemTotal: Math.round(subtotal),
        discountAmount: Math.round(discount),
        adminPromoDiscount: Math.round(adminOfferDiscount),
        deliveryFee: Math.round(finalDeliveryFee),
        platformFee: Math.round(platformFee),
        gst: gst,
        total: Math.round(total)
      }
    };
  } catch (error) {
    throw new Error(`Failed to calculate order pricing: ${error.message}`);
  }
};

