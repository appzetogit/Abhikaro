import { asyncHandler } from '../../../shared/middleware/asyncHandler.js';
import { successResponse, errorResponse } from '../../../shared/utils/response.js';
import Menu from '../../restaurant/models/Menu.js';
import Restaurant from '../../restaurant/models/Restaurant.js';
import RestaurantCommission, { markupMenu, applyMarkup } from '../models/RestaurantCommission.js';
import { invalidateCachePattern } from '../../../shared/utils/cache.js';
import mongoose from 'mongoose';
import winston from 'winston';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.json(),
  transports: [
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

const listedRestaurants = { isDeleted: { $ne: true }, approvedAt: { $exists: true, $ne: null } };
const restaurantName = (r) => r.onboarding?.step1?.restaurantName || r.name || 'Unknown Restaurant';
const allItems = (menu) => (menu?.sections || []).flatMap((s) => [
  ...(s.items || []).map((item) => ({ item, section: s })),
  ...(s.subsections || []).flatMap((ss) => (ss.items || []).map((item) => ({ item, section: s }))),
]);

/**
 * All live addons across restaurants in one query (admin Addons list)
 * GET /api/admin/menu-catalog
 * Same filters + customer (marked-up) prices as the public per-restaurant addons endpoint.
 */
export const getMenuCatalog = asyncHandler(async (req, res) => {
  const restaurants = await Restaurant.find(listedRestaurants).select('name').lean();
  const byId = new Map(restaurants.map((r) => [String(r._id), r]));

  const menus = await Menu.find({ restaurant: { $in: restaurants.map((r) => r._id) } })
    .select('restaurant addons')
    .lean();
  const pctMap = await RestaurantCommission.getMarkupPercentMap(menus.map((m) => m.restaurant));

  const addons = [];
  for (const raw of menus) {
    const r = byId.get(String(raw.restaurant));
    const menu = markupMenu(raw, pctMap.get(String(raw.restaurant)));
    for (const a of menu.addons || []) {
      if (a.approvalStatus !== 'approved' || a.isAvailable === false) continue;
      addons.push({
        id: a.id, _id: a._id, name: a.name, image: a.image || a.images?.[0] || '',
        price: a.price || 0, description: a.description || '', restaurantId: String(r._id), restaurantName: r.name || 'Unknown Restaurant',
      });
    }
  }

  return successResponse(res, 200, 'Menu catalog retrieved successfully', { addons });
});

/**
 * Restaurants for the admin Foods dropdown, with their admin markup % and item count
 * GET /api/admin/menu-catalog/restaurants
 */
export const getCatalogRestaurants = asyncHandler(async (req, res) => {
  const restaurants = await Restaurant.find(listedRestaurants)
    .select('name isActive onboarding.step1.restaurantName')
    .lean();
  const ids = restaurants.map((r) => r._id);
  const [counts, pctMap] = await Promise.all([
    Menu.find({ restaurant: { $in: ids } }).select('restaurant sections.items.id sections.subsections.items.id').lean(),
    RestaurantCommission.getMarkupPercentMap(ids),
  ]);
  const countById = new Map(counts.map((m) => [String(m.restaurant), allItems(m).length]));

  const list = restaurants
    .map((r) => ({
      _id: String(r._id),
      name: restaurantName(r),
      isActive: r.isActive !== false,
      markupPercent: pctMap.get(String(r._id)) || 0,
      itemCount: countById.get(String(r._id)) || 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return successResponse(res, 200, 'Restaurants retrieved successfully', { restaurants: list });
});

const loadRestaurantMenu = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return {};
  const restaurant = await Restaurant.findOne({ _id: id, ...listedRestaurants })
    .select('name restaurantId slug onboarding.step1.restaurantName')
    .lean();
  if (!restaurant) return {};
  const pct = await RestaurantCommission.getMarkupPercent(restaurant._id);
  return { restaurant, pct };
};

const catalogItems = (menu, pct) => allItems(menu).map(({ item, section }) => ({
  id: item.id,
  name: item.name,
  image: item.image || item.images?.[0] || '',
  sectionName: section.name || '',
  price: Number(item.price) || 0, // restaurant's own price (what the bulk % changes)
  customerPrice: applyMarkup(Number(item.price) || 0, pct), // what customers pay
  isAvailable: item.isAvailable !== false,
  approvalStatus: item.approvalStatus || 'approved',
}));

/**
 * Every item of one restaurant's menu (any status), restaurant price + customer price
 * GET /api/admin/menu-catalog/restaurants/:id
 */
export const getCatalogRestaurantMenu = asyncHandler(async (req, res) => {
  const { restaurant, pct } = await loadRestaurantMenu(req.params.id);
  if (!restaurant) return errorResponse(res, 404, 'Restaurant not found');
  const menu = await Menu.findOne({ restaurant: restaurant._id }).select('sections').lean();
  return successResponse(res, 200, 'Menu retrieved successfully', {
    restaurant: { _id: String(restaurant._id), name: restaurantName(restaurant), markupPercent: pct },
    items: catalogItems(menu, pct),
  });
});

// Whole rupees on purpose: removeMarkup() is exact only for whole-rupee restaurant prices.
export const scalePrice = (value, factor) => {
  const n = Number(value);
  return n > 0 ? Math.max(1, Math.round(n * factor)) : value;
};

/**
 * Shift every item price of one restaurant's menu by its commission %. Commission % itself stays.
 * remove: price / (1 + pct) → customer pays the old restaurant price (₹100 at 30% → ₹77, customer ₹100)
 * add:    price × (1 + pct) → reverses remove (₹77 → ₹100, customer ₹130)
 * POST /api/admin/menu-catalog/restaurants/:id/remove-commission | add-commission
 * Only the live menu changes: past orders keep their own item prices (Order.items.price /
 * restaurantPrice), so old settlements and finance numbers are untouched.
 * Not idempotent: each run shifts prices again.
 */
const shiftMenuPricesByCommission = (mode) => asyncHandler(async (req, res) => {
  const { restaurant, pct } = await loadRestaurantMenu(req.params.id);
  if (!restaurant) return errorResponse(res, 404, 'Restaurant not found');
  if (!(pct > 0)) return errorResponse(res, 400, 'This restaurant has no commission set');
  const menu = await Menu.findOne({ restaurant: restaurant._id });
  if (!menu) return errorResponse(res, 404, 'Menu not found');

  const factor = mode === 'add' ? 1 + pct / 100 : 1 / (1 + pct / 100);
  const entries = allItems(menu);
  for (const { item } of entries) {
    item.price = scalePrice(item.price, factor);
    if (item.originalPrice > 0) item.originalPrice = scalePrice(item.originalPrice, factor);
    // Same fields markupItem() treats as prices
    if (item.discountType === 'Fixed' && item.discountAmount > 0) item.discountAmount = scalePrice(item.discountAmount, factor);
    for (const v of item.variations || []) v.price = scalePrice(v.price, factor);
  }
  menu.markModified('sections');
  await menu.save();

  // Public menu is cached under whichever id the client used (_id, restaurantId or slug)
  await Promise.all(
    [restaurant._id, restaurant.restaurantId, restaurant.slug]
      .filter(Boolean)
      .map((key) => invalidateCachePattern(`menu:${key}*`)),
  );

  logger.info(`Admin ${mode === 'add' ? 'added' : 'removed'} ${pct}% commission to menu prices for restaurant ${restaurant._id}`, {
    adminId: String(req.user?._id || ''),
    items: entries.length,
  });

  return successResponse(res, 200, `Prices updated for ${entries.length} items`, {
    updated: entries.length,
    items: catalogItems(menu.toObject(), pct),
  });
});

export const removeCommissionFromMenuPrices = shiftMenuPricesByCommission('remove');
export const addCommissionToMenuPrices = shiftMenuPricesByCommission('add');

/**
 * Get all pending food approval requests
 * GET /api/admin/food-approvals
 */
export const getPendingFoodApprovals = asyncHandler(async (req, res) => {
  try {
    const menus = await Menu.find({ isActive: true })
      .populate('restaurant', 'name restaurantId onboarding')
      .lean();

    const pendingRequests = [];

    // Iterate through all menus and extract pending items
    for (const menu of menus) {
      if (!menu.restaurant) continue;

      // Fix restaurant name: Prefer onboarding.step1.restaurantName if available
      const restaurantName = menu.restaurant.onboarding?.step1?.restaurantName || menu.restaurant.name || 'Restaurant';

      // Check items in sections
      for (const section of menu.sections || []) {
        for (const item of section.items || []) {
          if (item.approvalStatus === 'pending') {
            pendingRequests.push({
              _id: item.id,
              id: item.id,
              itemName: item.name,
              category: item.category || '',
              restaurantId: menu.restaurant.restaurantId,
              restaurantName: restaurantName,
              restaurantMongoId: menu.restaurant._id,
              sectionName: section.name,
              sectionId: section.id,
              price: item.price,
              foodType: item.foodType,
              description: item.description,
              image: item.image || (item.images && item.images[0]) || '',
              images: Array.isArray(item.images) && item.images.length > 0 
                ? item.images.filter(img => img && typeof img === 'string' && img.trim() !== '')
                : [],
              requestedAt: item.requestedAt || menu.createdAt,
              item: item // Full item data
            });
          }
        }

        // Check items in subsections
        for (const subsection of section.subsections || []) {
          for (const item of subsection.items || []) {
            if (item.approvalStatus === 'pending') {
              pendingRequests.push({
                _id: item.id,
                id: item.id,
                itemName: item.name,
                category: item.category || '',
                restaurantId: menu.restaurant.restaurantId,
                restaurantName: restaurantName,
                restaurantMongoId: menu.restaurant._id,
                sectionName: section.name,
                sectionId: section.id,
                subsectionName: subsection.name,
                subsectionId: subsection.id,
                price: item.price,
                foodType: item.foodType,
                description: item.description,
                image: item.image || (item.images && item.images[0]) || '',
                images: Array.isArray(item.images) && item.images.length > 0 
                  ? item.images.filter(img => img && typeof img === 'string' && img.trim() !== '')
                  : [],
                requestedAt: item.requestedAt || menu.createdAt,
                item: item // Full item data
              });
            }
          }
        }
      }

      // Check add-ons
      for (const addon of menu.addons || []) {
        if (addon.approvalStatus === 'pending') {
          pendingRequests.push({
            _id: addon.id,
            id: addon.id,
            itemName: addon.name,
            category: 'Add-on',
            type: 'addon', // Mark as addon
            restaurantId: menu.restaurant.restaurantId,
            restaurantName: restaurantName,
            restaurantMongoId: menu.restaurant._id,
            price: addon.price,
            description: addon.description,
            image: addon.image || (addon.images && addon.images[0]) || '',
            images: Array.isArray(addon.images) && addon.images.length > 0 
              ? addon.images.filter(img => img && typeof img === 'string' && img.trim() !== '')
              : [],
            requestedAt: addon.requestedAt || menu.createdAt,
            item: addon // Full addon data
          });
        }
      }
    }

    // Sort by requested date (newest first)
    pendingRequests.sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));

    logger.info(`Fetched ${pendingRequests.length} pending food approval requests`);

    return successResponse(res, 200, 'Pending food approvals retrieved successfully', {
      requests: pendingRequests,
      total: pendingRequests.length
    });
  } catch (error) {
    logger.error(`Error fetching pending food approvals: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to fetch pending food approvals');
  }
});

/**
 * Approve a food item
 * POST /api/admin/food-approvals/:id/approve
 */
export const approveFoodItem = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const adminId = req.user._id;

    const menus = await Menu.find({ isActive: true }).lean();
    let foundItem = null;
    let foundMenu = null;
    let foundSection = null;
    let foundSubsection = null;
    let itemIndex = -1;
    let isAddon = false; // Flag to track if this is an addon

    // Search for the item/addon across all menus
    for (const menu of menus) {
      // Check add-ons first
      itemIndex = (menu.addons || []).findIndex(addon => addon.id === id);
      if (itemIndex !== -1) {
        foundItem = menu.addons[itemIndex];
        foundMenu = menu;
        isAddon = true;
        break;
      }

      // Check items in sections
      for (const section of menu.sections || []) {
        // Check items in section
        itemIndex = section.items.findIndex(item => item.id === id);
        if (itemIndex !== -1) {
          foundItem = section.items[itemIndex];
          foundMenu = menu;
          foundSection = section;
          break;
        }

        // Check items in subsections
        for (const subsection of section.subsections || []) {
          itemIndex = subsection.items.findIndex(item => item.id === id);
          if (itemIndex !== -1) {
            foundItem = subsection.items[itemIndex];
            foundMenu = menu;
            foundSection = section;
            foundSubsection = subsection;
            break;
          }
        }
        if (foundItem) break;
      }
      if (foundItem) break;
    }

    if (!foundItem) {
      return errorResponse(res, 404, 'Food item or add-on not found');
    }

    if (foundItem.approvalStatus === 'approved') {
      return errorResponse(res, 400, 'Food item is already approved');
    }

    // Update the item's approval status - Use direct document update for reliability
    console.log(`[APPROVE] ==========================================`);
    console.log(`[APPROVE] Approving item ${id} in menu ${foundMenu._id}`);
    console.log(`[APPROVE] Found in section: ${foundSection?.name} (id: ${foundSection?.id})`);
    console.log(`[APPROVE] Found in subsection: ${foundSubsection?.name || 'none'} (id: ${foundSubsection?.id || 'none'})`);
    console.log(`[APPROVE] Item name: ${foundItem.name}`);
    console.log(`[APPROVE] Current status: ${foundItem.approvalStatus}`);

    // Get the actual Mongoose document (not lean) and update directly
    console.log(`[APPROVE] Fetching menu document for direct update...`);
    const menu = await Menu.findById(foundMenu._id);
    if (!menu) {
      console.error(`[APPROVE] ❌ Menu not found: ${foundMenu._id}`);
      return errorResponse(res, 404, 'Menu not found');
    }

    console.log(`[APPROVE] Menu document found, sections count: ${menu.sections?.length || 0}, addons count: ${menu.addons?.length || 0}`);

    // Handle add-on approval
    if (isAddon) {
      const addonIndex = menu.addons.findIndex(a => String(a.id) === String(id));
      if (addonIndex !== -1) {
        const addon = menu.addons[addonIndex];
        console.log(`[APPROVE] Found addon at index ${addonIndex}`);
        console.log(`[APPROVE] Addon before update:`, {
          id: addon.id,
          name: addon.name,
          approvalStatus: addon.approvalStatus
        });
        
        addon.approvalStatus = 'approved';
        addon.approvedAt = new Date();
        addon.approvedBy = adminId;
        addon.rejectionReason = '';
        
        console.log(`[APPROVE] Addon after update:`, {
          id: addon.id,
          name: addon.name,
          approvalStatus: addon.approvalStatus,
          approvedAt: addon.approvedAt
        });
        
        menu.markModified(`addons.${addonIndex}`);
        menu.markModified('addons');
        
        await menu.save();
        
        console.log(`[APPROVE] ✅ Addon approved and saved successfully`);
        
        return successResponse(res, 200, 'Add-on approved successfully', {
          addon: {
            id: addon.id,
            name: addon.name,
            approvalStatus: addon.approvalStatus,
            approvedAt: addon.approvedAt
          }
        });
      }
      return errorResponse(res, 404, 'Add-on not found in menu');
    }

    // Find and update the item directly in the document
    let itemUpdated = false;
    
    for (let sectionIndex = 0; sectionIndex < menu.sections.length; sectionIndex++) {
      const section = menu.sections[sectionIndex];
      
      // Check if this is the correct section
      if (String(section.id) !== String(foundSection.id)) {
        continue;
      }
      
      console.log(`[APPROVE] Checking section ${sectionIndex}: ${section.name} (id: ${section.id})`);
      
      if (foundSubsection) {
        // Item is in a subsection
        const subsectionIndex = section.subsections.findIndex(s => String(s.id) === String(foundSubsection.id));
        if (subsectionIndex !== -1) {
          const subsection = section.subsections[subsectionIndex];
          const itemIndex = subsection.items.findIndex(i => String(i.id) === String(id));
          if (itemIndex !== -1) {
            const item = subsection.items[itemIndex];
            console.log(`[APPROVE] Found item in subsection ${subsectionIndex}, item index ${itemIndex}`);
            console.log(`[APPROVE] Item before update:`, {
              id: item.id,
              name: item.name,
              approvalStatus: item.approvalStatus
            });
            
            // Update the item directly
            item.approvalStatus = 'approved';
            item.approvedAt = new Date();
            item.approvedBy = adminId;
            item.rejectionReason = '';
            
            itemUpdated = true;
            
            console.log(`[APPROVE] Item after update:`, {
              id: item.id,
              name: item.name,
              approvalStatus: item.approvalStatus,
              approvedAt: item.approvedAt
            });
            
            // Mark all nested paths as modified - CRITICAL for Mongoose
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}.items.${itemIndex}`);
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}.items`);
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}`);
            menu.markModified(`sections.${sectionIndex}.subsections`);
            menu.markModified(`sections.${sectionIndex}`);
            menu.markModified('sections');
            
            console.log(`[APPROVE] Marked all nested paths as modified`);
            break;
          }
        }
      } else {
        // Item is directly in section
        const itemIndex = section.items.findIndex(i => String(i.id) === String(id));
        if (itemIndex !== -1) {
          const item = section.items[itemIndex];
          console.log(`[APPROVE] Found item in section, item index ${itemIndex}`);
          console.log(`[APPROVE] Item before update:`, {
            id: item.id,
            name: item.name,
            approvalStatus: item.approvalStatus
          });
          
          // Update the item directly
          item.approvalStatus = 'approved';
          item.approvedAt = new Date();
          item.approvedBy = adminId;
          item.rejectionReason = '';
          
          itemUpdated = true;
          
          console.log(`[APPROVE] Item after update:`, {
            id: item.id,
            name: item.name,
            approvalStatus: item.approvalStatus,
            approvedAt: item.approvedAt
          });
          
          // Mark all nested paths as modified - CRITICAL for Mongoose
          menu.markModified(`sections.${sectionIndex}.items.${itemIndex}`);
          menu.markModified(`sections.${sectionIndex}.items`);
          menu.markModified(`sections.${sectionIndex}`);
          menu.markModified('sections');
          
          console.log(`[APPROVE] Marked all nested paths as modified`);
          break;
        }
      }
    }

    if (!itemUpdated) {
      console.error(`[APPROVE] ❌ Failed to find item ${id} in menu for update`);
      console.error(`[APPROVE] Menu sections:`, menu.sections.map(s => ({ id: s.id, name: s.name, itemsCount: s.items?.length || 0 })));
      return errorResponse(res, 404, 'Food item not found in menu');
    }

    // Save the menu - this is the CRITICAL step
    console.log(`[APPROVE] Saving menu to database...`);
    await menu.save();
    console.log(`[APPROVE] ✅ Menu saved successfully`);
    
    // Force a fresh query to verify the save
    console.log(`[APPROVE] Verifying save by querying database...`);
    const savedMenu = await Menu.findById(foundMenu._id).lean();
    const savedItem = savedMenu.sections
      .flatMap(s => [
        ...(s.items || []),
        ...(s.subsections || []).flatMap(sub => sub.items || [])
      ])
      .find(i => String(i.id) === String(id));
    
    if (savedItem) {
      console.log(`[APPROVE] ✅ Verification: Item ${id} (${savedItem.name}) status in DB: ${savedItem.approvalStatus}`);
      console.log(`[APPROVE] ✅ Approved at: ${savedItem.approvedAt}`);
      console.log(`[APPROVE] ✅ Approved by: ${savedItem.approvedBy}`);
      
      if (savedItem.approvalStatus !== 'approved') {
        console.error(`[APPROVE] ❌ ERROR: Item status is ${savedItem.approvalStatus}, expected 'approved'`);
        return errorResponse(res, 500, 'Failed to update approval status in database');
      }
    } else {
      console.error(`[APPROVE] ❌ ERROR: Item ${id} not found in saved menu`);
      return errorResponse(res, 404, 'Food item not found after update');
    }
    
    console.log(`[APPROVE] ==========================================`);

    logger.info(`Food item approved: ${id}`, {
      approvedBy: adminId,
      itemName: foundItem.name,
      restaurantId: foundMenu.restaurant
    });

    return successResponse(res, 200, 'Food item approved successfully', {
      itemId: id,
      itemName: savedItem.name,
      approvalStatus: savedItem.approvalStatus,
      approvedAt: savedItem.approvedAt,
      approvedBy: savedItem.approvedBy,
      restaurantId: foundMenu.restaurant,
      message: 'Food item has been approved and is now visible to users (if toggle is ON)'
    });
  } catch (error) {
    logger.error(`Error approving food item: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to approve food item');
  }
});

/**
 * Reject a food item
 * POST /api/admin/food-approvals/:id/reject
 */
export const rejectFoodItem = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const adminId = req.user._id;

    if (!reason || !reason.trim()) {
      return errorResponse(res, 400, 'Rejection reason is required');
    }

    const menus = await Menu.find({ isActive: true }).lean();
    let foundItem = null;
    let foundMenu = null;
    let foundSection = null;
    let foundSubsection = null;
    let isAddon = false; // Flag to track if this is an addon

    // Search for the item/addon across all menus
    for (const menu of menus) {
      // Check add-ons first
      const addonIndex = (menu.addons || []).findIndex(addon => addon.id === id);
      if (addonIndex !== -1) {
        foundItem = menu.addons[addonIndex];
        foundMenu = menu;
        isAddon = true;
        break;
      }

      // Check items in sections
      for (const section of menu.sections || []) {
        // Check items in section
        const itemIndex = section.items.findIndex(item => item.id === id);
        if (itemIndex !== -1) {
          foundItem = section.items[itemIndex];
          foundMenu = menu;
          foundSection = section;
          break;
        }

        // Check items in subsections
        for (const subsection of section.subsections || []) {
          const itemIndex = subsection.items.findIndex(item => item.id === id);
          if (itemIndex !== -1) {
            foundItem = subsection.items[itemIndex];
            foundMenu = menu;
            foundSection = section;
            foundSubsection = subsection;
            break;
          }
        }
        if (foundItem) break;
      }
      if (foundItem) break;
    }

    if (!foundItem) {
      return errorResponse(res, 404, 'Food item or add-on not found');
    }

    if (foundItem.approvalStatus === 'rejected') {
      return errorResponse(res, 400, 'Food item is already rejected');
    }

    // Update the item's approval status - Use direct document update for reliability
    console.log(`[REJECT] ==========================================`);
    console.log(`[REJECT] Rejecting item ${id} in menu ${foundMenu._id}`);
    console.log(`[REJECT] Found in section: ${foundSection?.name} (id: ${foundSection?.id})`);
    console.log(`[REJECT] Found in subsection: ${foundSubsection?.name || 'none'} (id: ${foundSubsection?.id || 'none'})`);
    console.log(`[REJECT] Item name: ${foundItem.name}`);
    console.log(`[REJECT] Current status: ${foundItem.approvalStatus}`);
    console.log(`[REJECT] Rejection reason: ${reason}`);

    // Get the actual Mongoose document (not lean) and update directly
    console.log(`[REJECT] Fetching menu document for direct update...`);
    const menu = await Menu.findById(foundMenu._id);
    if (!menu) {
      console.error(`[REJECT] ❌ Menu not found: ${foundMenu._id}`);
      return errorResponse(res, 404, 'Menu not found');
    }

    console.log(`[REJECT] Menu document found, sections count: ${menu.sections?.length || 0}, addons count: ${menu.addons?.length || 0}`);
    console.log(`[REJECT] Is addon: ${isAddon}`);

    // Handle add-on rejection
    if (isAddon) {
      const addonIndex = menu.addons.findIndex(a => String(a.id) === String(id));
      if (addonIndex !== -1) {
        const addon = menu.addons[addonIndex];
        console.log(`[REJECT] Found addon at index ${addonIndex}`);
        console.log(`[REJECT] Addon before update:`, {
          id: addon.id,
          name: addon.name,
          approvalStatus: addon.approvalStatus
        });
        
        addon.approvalStatus = 'rejected';
        addon.rejectionReason = reason.trim();
        addon.rejectedAt = new Date();
        addon.approvedBy = adminId;
        addon.approvedAt = null;
        
        console.log(`[REJECT] Addon after update:`, {
          id: addon.id,
          name: addon.name,
          approvalStatus: addon.approvalStatus,
          rejectedAt: addon.rejectedAt
        });
        
        menu.markModified(`addons.${addonIndex}`);
        menu.markModified('addons');
        
        await menu.save();
        
        console.log(`[REJECT] ✅ Addon rejected and saved successfully`);
        
        return successResponse(res, 200, 'Add-on rejected successfully', {
          addon: {
            id: addon.id,
            name: addon.name,
            approvalStatus: addon.approvalStatus,
            rejectedAt: addon.rejectedAt,
            rejectionReason: addon.rejectionReason
          }
        });
      }
      return errorResponse(res, 404, 'Add-on not found in menu');
    }

    // Find and update the item directly in the document
    let itemUpdated = false;
    
    for (let sectionIndex = 0; sectionIndex < menu.sections.length; sectionIndex++) {
      const section = menu.sections[sectionIndex];
      
      // Check if this is the correct section
      if (String(section.id) !== String(foundSection.id)) {
        continue;
      }
      
      console.log(`[REJECT] Checking section ${sectionIndex}: ${section.name} (id: ${section.id})`);
      
      if (foundSubsection) {
        // Item is in a subsection
        const subsectionIndex = section.subsections.findIndex(s => String(s.id) === String(foundSubsection.id));
        if (subsectionIndex !== -1) {
          const subsection = section.subsections[subsectionIndex];
          const itemIndex = subsection.items.findIndex(i => String(i.id) === String(id));
          if (itemIndex !== -1) {
            const item = subsection.items[itemIndex];
            console.log(`[REJECT] Found item in subsection ${subsectionIndex}, item index ${itemIndex}`);
            console.log(`[REJECT] Item before update:`, {
              id: item.id,
              name: item.name,
              approvalStatus: item.approvalStatus
            });
            
            // Update the item directly
            item.approvalStatus = 'rejected';
            item.rejectionReason = reason.trim();
            item.rejectedAt = new Date();
            item.approvedBy = adminId;
            item.approvedAt = null;
            
            itemUpdated = true;
            
            console.log(`[REJECT] Item after update:`, {
              id: item.id,
              name: item.name,
              approvalStatus: item.approvalStatus,
              rejectedAt: item.rejectedAt
            });
            
            // Mark all nested paths as modified - CRITICAL for Mongoose
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}.items.${itemIndex}`);
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}.items`);
            menu.markModified(`sections.${sectionIndex}.subsections.${subsectionIndex}`);
            menu.markModified(`sections.${sectionIndex}.subsections`);
            menu.markModified(`sections.${sectionIndex}`);
            menu.markModified('sections');
            
            console.log(`[REJECT] Marked all nested paths as modified`);
            break;
          }
        }
      } else {
        // Item is directly in section
        const itemIndex = section.items.findIndex(i => String(i.id) === String(id));
        if (itemIndex !== -1) {
          const item = section.items[itemIndex];
          console.log(`[REJECT] Found item in section, item index ${itemIndex}`);
          console.log(`[REJECT] Item before update:`, {
            id: item.id,
            name: item.name,
            approvalStatus: item.approvalStatus
          });
          
          // Update the item directly
          item.approvalStatus = 'rejected';
          item.rejectionReason = reason.trim();
          item.rejectedAt = new Date();
          item.approvedBy = adminId;
          item.approvedAt = null;
          
          itemUpdated = true;
          
          console.log(`[REJECT] Item after update:`, {
            id: item.id,
            name: item.name,
            approvalStatus: item.approvalStatus,
            rejectedAt: item.rejectedAt
          });
          
          // Mark all nested paths as modified - CRITICAL for Mongoose
          menu.markModified(`sections.${sectionIndex}.items.${itemIndex}`);
          menu.markModified(`sections.${sectionIndex}.items`);
          menu.markModified(`sections.${sectionIndex}`);
          menu.markModified('sections');
          
          console.log(`[REJECT] Marked all nested paths as modified`);
          break;
        }
      }
    }

    if (!itemUpdated) {
      console.error(`[REJECT] ❌ Failed to find item ${id} in menu for update`);
      console.error(`[REJECT] Menu sections:`, menu.sections.map(s => ({ id: s.id, name: s.name, itemsCount: s.items?.length || 0 })));
      return errorResponse(res, 404, 'Food item not found in menu');
    }

    // Save the menu - this is the CRITICAL step
    console.log(`[REJECT] Saving menu to database...`);
    await menu.save();
    console.log(`[REJECT] ✅ Menu saved successfully`);
    
    // Force a fresh query to verify the save
    console.log(`[REJECT] Verifying save by querying database...`);
    const savedMenu = await Menu.findById(foundMenu._id).lean();
    const savedItem = savedMenu.sections
      .flatMap(s => [
        ...(s.items || []),
        ...(s.subsections || []).flatMap(sub => sub.items || [])
      ])
      .find(i => String(i.id) === String(id));
    
    if (savedItem) {
      console.log(`[REJECT] ✅ Verification: Item ${id} (${savedItem.name}) status in DB: ${savedItem.approvalStatus}`);
      console.log(`[REJECT] ✅ Rejected at: ${savedItem.rejectedAt}`);
      console.log(`[REJECT] ✅ Rejection reason: ${savedItem.rejectionReason}`);
      
      if (savedItem.approvalStatus !== 'rejected') {
        console.error(`[REJECT] ❌ ERROR: Item status is ${savedItem.approvalStatus}, expected 'rejected'`);
        return errorResponse(res, 500, 'Failed to update rejection status in database');
      }
    } else {
      console.error(`[REJECT] ❌ ERROR: Item ${id} not found in saved menu`);
      return errorResponse(res, 404, 'Food item not found after update');
    }
    
    console.log(`[REJECT] ==========================================`);

    logger.info(`Food item rejected: ${id}`, {
      rejectedBy: adminId,
      itemName: foundItem.name,
      reason: reason.trim(),
      restaurantId: foundMenu.restaurant
    });

    return successResponse(res, 200, 'Food item rejected successfully', {
      itemId: id,
      itemName: savedItem.name,
      approvalStatus: savedItem.approvalStatus,
      rejectionReason: savedItem.rejectionReason,
      rejectedAt: savedItem.rejectedAt,
      restaurantId: foundMenu.restaurant,
      message: 'Food item has been rejected and will not be visible to users'
    });
  } catch (error) {
    logger.error(`Error rejecting food item: ${error.message}`, { error: error.stack });
    return errorResponse(res, 500, 'Failed to reject food item');
  }
});

