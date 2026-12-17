import { useState, useMemo, useEffect } from "react"
import { Search, Trash2, Loader2, ChevronLeft, ChevronRight } from "lucide-react"
import { adminAPI, restaurantAPI } from "@/lib/api"
import apiClient from "@/lib/api"
import { toast } from "sonner"

export default function FoodsList() {
  const ITEMS_PER_PAGE = 15
  const [searchQuery, setSearchQuery] = useState("")
  const [restaurants, setRestaurants] = useState([])
  const [restaurantId, setRestaurantId] = useState("")
  const [foods, setFoods] = useState([])
  const [loading, setLoading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const [applying, setApplying] = useState(false)

  const selectedRestaurant = restaurants.find((r) => r._id === restaurantId)
  const markupPercent = selectedRestaurant?.markupPercent || 0

  const toFoods = (items) =>
    (items || []).map((item) => ({
      ...item,
      name: item.name || "Unnamed Item",
      image: item.image || "https://via.placeholder.com/40",
      restaurantId,
      restaurantName: selectedRestaurant?.name,
    }))

  useEffect(() => {
    adminAPI
      .getCatalogRestaurants()
      .then((res) => setRestaurants(res?.data?.data?.restaurants || []))
      .catch(() => toast.error("Failed to load restaurants"))
  }, [])

  // Load the selected restaurant's full menu
  useEffect(() => {
    setFoods([])
    setSearchQuery("")
    setCurrentPage(1)
    setLoading(false)
    if (!restaurantId) return
    let cancelled = false
    setLoading(true)
    adminAPI
      .getCatalogRestaurantMenu(restaurantId)
      .then((res) => {
        if (!cancelled) setFoods(toFoods(res?.data?.data?.items))
      })
      .catch(() => toast.error("Failed to load menu"))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [restaurantId])

  // Same math as backend: restaurant price ÷ or × (1 + commission%), whole rupees, never below ₹1
  const k = 1 + markupPercent / 100
  const shift = (price, mode) => (price > 0 ? Math.max(1, Math.round(mode === "add" ? price * k : price / k)) : price)
  const withMarkup = (price) => (price > 0 && markupPercent > 0 ? Math.round(price * k) : price)
  const colCount = 6

  const handleShiftCommission = async (mode) => {
    if (!selectedRestaurant || !(markupPercent > 0)) return
    const sample = foods.find((f) => f.price > 0)
    const example = sample
      ? `\n\nExample: ${sample.name}\nCustomer price ₹${sample.customerPrice} → ₹${withMarkup(shift(sample.price, mode))}\nRestaurant price ₹${sample.price} → ₹${shift(sample.price, mode)}`
      : ""
    const action = mode === "add" ? `Add ${markupPercent}% to` : `Remove ${markupPercent}% from`
    if (
      !window.confirm(
        `${action} the price of ALL ${foods.length} items of "${selectedRestaurant.name}"?${example}\n\nCommission stays ${markupPercent}%. Only new orders are affected.\nEach click changes prices again — click only once.`,
      )
    ) {
      return
    }
    try {
      setApplying(true)
      const res = await (mode === "add"
        ? adminAPI.addRestaurantMenuCommission(restaurantId)
        : adminAPI.removeRestaurantMenuCommission(restaurantId))
      setFoods(toFoods(res?.data?.data?.items))
      toast.success(res?.data?.message || "Prices updated")
    } catch (error) {
      toast.error(error?.response?.data?.message || "Failed to update prices")
    } finally {
      setApplying(false)
    }
  }

  // Format ID to FOOD format (e.g., FOOD519399)
  const formatFoodId = (id) => {
    if (!id) return "FOOD000000"
    
    const idString = String(id)
    // Extract last 6 digits from the ID
    // Handle formats like "1768285554154-0.703896654519399" or "item-1768285554154-0.703896654519399"
    const parts = idString.split(/[-.]/)
    let lastDigits = ""
    
    // Get the last part and extract digits
    if (parts.length > 0) {
      const lastPart = parts[parts.length - 1]
      // Extract only digits from the last part
      const digits = lastPart.match(/\d+/g)
      if (digits && digits.length > 0) {
        // Get last 6 digits from all digits found
        const allDigits = digits.join("")
        lastDigits = allDigits.slice(-6).padStart(6, "0")
      }
    }
    
    // If no digits found, use a hash of the ID
    if (!lastDigits) {
      const hash = idString.split("").reduce((acc, char) => {
        return ((acc << 5) - acc) + char.charCodeAt(0) | 0
      }, 0)
      lastDigits = Math.abs(hash).toString().slice(-6).padStart(6, "0")
    }
    
    return `FOOD${lastDigits}`
  }

  const formatPrice = (price) => {
    const numericPrice = Number(price)
    if (!Number.isFinite(numericPrice)) return "₹0.00"
    return `₹${numericPrice.toFixed(2)}`
  }

  const filteredFoods = useMemo(() => {
    let result = [...foods]
    
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim()
      result = result.filter(food =>
        food.name.toLowerCase().includes(query) ||
        food.id.toString().includes(query) ||
        food.restaurantName?.toLowerCase().includes(query)
      )
    }

    return result
  }, [foods, searchQuery])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredFoods.length / ITEMS_PER_PAGE))
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const startIndex = (safeCurrentPage - 1) * ITEMS_PER_PAGE
  const paginatedFoods = filteredFoods.slice(startIndex, startIndex + ITEMS_PER_PAGE)

  const handlePageChange = (nextPage) => {
    if (nextPage < 1 || nextPage > totalPages) return
    setCurrentPage(nextPage)
  }

  const handleDelete = async (id) => {
    const food = foods.find(f => f.id === id)
    if (!food) return

    if (!window.confirm(`Are you sure you want to delete "${food.name}"? This action cannot be undone.`)) {
      return
    }

    try {
      setDeleting(true)
      
      // Get the restaurant's menu
      const menuResponse = await restaurantAPI.getMenuByRestaurantId(food.restaurantId)
      const menu = menuResponse?.data?.data?.menu || menuResponse?.data?.menu
      
      if (!menu || !menu.sections) {
        throw new Error("Menu not found")
      }

      // Find and remove the item from the menu structure
      let itemRemoved = false
      const updatedSections = menu.sections.map(section => {
        // Check items in section
        if (section.items && Array.isArray(section.items)) {
          const itemIndex = section.items.findIndex(item => 
            String(item.id) === String(food.id) || 
            String(item.id) === String(food.originalItem?.id)
          )
          if (itemIndex !== -1) {
            section.items.splice(itemIndex, 1)
            itemRemoved = true
          }
        }
        
        // Check items in subsections
        if (section.subsections && Array.isArray(section.subsections)) {
          section.subsections = section.subsections.map(subsection => {
            if (subsection.items && Array.isArray(subsection.items)) {
              const itemIndex = subsection.items.findIndex(item => 
                String(item.id) === String(food.id) || 
                String(item.id) === String(food.originalItem?.id)
              )
              if (itemIndex !== -1) {
                subsection.items.splice(itemIndex, 1)
                itemRemoved = true
              }
            }
            return subsection
          })
        }
        
        return section
      })

      if (!itemRemoved) {
        throw new Error("Item not found in menu")
      }

      // Update menu in backend
      // Note: Since we're admin, we need to use a workaround
      // The restaurant menu update endpoint requires restaurant authentication
      // For now, we'll try using the restaurant endpoint directly
      // TODO: Create admin endpoint: PUT /api/admin/restaurants/:id/menu
      try {
        // Try using restaurant menu update endpoint
        // This might fail if backend doesn't allow admin to update restaurant menus
        const response = await apiClient.put(
          `/restaurant/menu`,
          { sections: updatedSections }
        )
        
        if (!response.data || !response.data.success) {
          throw new Error(response.data?.message || "Failed to update menu")
        }
      } catch (apiError) {
        // If direct API call fails, we need an admin endpoint
        // For now, show a helpful error message
        if (apiError.response?.status === 401 || apiError.response?.status === 403) {
          throw new Error("Admin cannot directly update restaurant menus. Please contact developer to add admin menu update endpoint.")
        }
        throw apiError
      }

      // Remove from local state
      setFoods(foods.filter(f => f.id !== id))
      toast.success("Food item deleted successfully")
    } catch (error) {
      console.error("Error deleting food:", error)
      toast.error(error?.response?.data?.message || "Failed to delete food item")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="p-4 lg:p-6 bg-slate-50 min-h-screen">
      {/* Header Section */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-orange-400 to-orange-600 flex items-center justify-center">
            <div className="grid grid-cols-2 gap-0.5">
              <div className="w-2 h-2 bg-white rounded-sm"></div>
              <div className="w-2 h-2 bg-white rounded-sm"></div>
              <div className="w-2 h-2 bg-white rounded-sm"></div>
              <div className="w-2 h-2 bg-white rounded-sm"></div>
            </div>
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Food</h1>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Food List</h2>
            <span className="px-3 py-1 rounded-full text-sm font-semibold bg-slate-100 text-slate-700">
              {filteredFoods.length}
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <select
              value={restaurantId}
              onChange={(e) => setRestaurantId(e.target.value)}
              className="px-3 py-2.5 min-w-[260px] max-w-full text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-slate-400"
            >
              <option value="">Select restaurant</option>
              {restaurants.map((r) => (
                <option key={r._id} value={r._id}>
                  {r.name} — {r.markupPercent}% commission · {r.itemCount} items{r.isActive ? "" : " (inactive)"}
                </option>
              ))}
            </select>
            <div className="relative flex-1 sm:flex-initial min-w-[200px]">
              <input
                type="text"
                placeholder="Ex : Foods"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={!restaurantId}
                className="pl-10 pr-4 py-2.5 w-full text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-slate-400 focus:border-slate-400 disabled:bg-slate-50"
              />
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            </div>
          </div>
        </div>

        {selectedRestaurant && (
          <div className="mt-5 pt-5 border-t border-slate-200 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
            <div className="text-sm text-slate-600">
              <p>
                <span className="font-semibold text-slate-900">{selectedRestaurant.name}</span> · Commission (markup):{" "}
                <span className="font-semibold text-slate-900">{markupPercent}%</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Remove: customers pay the old restaurant price (₹100 + {markupPercent || 30}% = ₹{Math.round(100 * (1 + (markupPercent || 30) / 100))} → ₹100). Add: raises prices by {markupPercent || 30}% (undoes a remove). Commission % stays the same. Past orders and settlements are not changed.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => handleShiftCommission("remove")}
                disabled={!(markupPercent > 0) || applying || loading || foods.length === 0}
                className="px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 whitespace-nowrap"
              >
                {applying && <Loader2 className="w-4 h-4 animate-spin" />}
                Remove {markupPercent}% from all prices
              </button>
              <button
                onClick={() => handleShiftCommission("add")}
                disabled={!(markupPercent > 0) || applying || loading || foods.length === 0}
                className="px-4 py-2.5 text-sm font-semibold rounded-lg border border-blue-600 text-blue-700 bg-white hover:bg-blue-50 disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2 whitespace-nowrap"
              >
                Add {markupPercent}% to all prices
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  SL
                </th>
                <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  Image
                </th>
                <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  Title
                </th>
                <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  Restaurant Price
                </th>
                <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  Customer Price
                </th>
                <th className="px-6 py-4 text-center text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-slate-100">
              {!restaurantId ? (
                <tr>
                  <td colSpan={colCount} className="px-6 py-20 text-center">
                    <p className="text-lg font-semibold text-slate-700 mb-1">Select a restaurant</p>
                    <p className="text-sm text-slate-500">Choose a restaurant from the dropdown above to see its menu</p>
                  </td>
                </tr>
              ) : loading ? (
                <tr>
                  <td colSpan={colCount} className="px-6 py-20 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <Loader2 className="w-8 h-8 animate-spin text-blue-600 mb-2" />
                      <p className="text-sm text-slate-500">Loading menu...</p>
                    </div>
                  </td>
                </tr>
              ) : filteredFoods.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-6 py-20 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <p className="text-lg font-semibold text-slate-700 mb-1">No Data Found</p>
                      <p className="text-sm text-slate-500">No food items match your search</p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedFoods.map((food, index) => (
                  <tr
                    key={food.id}
                    className="hover:bg-slate-50 transition-colors"
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-sm font-medium text-slate-700">{startIndex + index + 1}</span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 flex items-center justify-center">
                        <img
                          src={food.image}
                          alt={food.name}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.src = "https://via.placeholder.com/40"
                          }}
                        />
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex flex-col">
                        <span className="text-sm font-medium text-slate-900">{food.name}</span>
                        <span className="text-xs text-slate-500">ID #{formatFoodId(food.id)}</span>
                        <span className="text-xs text-slate-400 mt-0.5">
                          {food.sectionName}
                          {!food.isAvailable && <span className="ml-2 text-amber-600">Unavailable</span>}
                          {food.approvalStatus !== "approved" && (
                            <span className="ml-2 text-amber-600 capitalize">{food.approvalStatus}</span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-sm font-semibold text-slate-800">
                        {formatPrice(food.price)}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-sm text-slate-600">{formatPrice(food.customerPrice)}</span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      <button
                        onClick={() => handleDelete(food.id)}
                        disabled={deleting}
                        className="p-1.5 rounded text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Delete"
                      >
                        {deleting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {filteredFoods.length > 0 && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200">
            <p className="text-sm text-slate-600">
              Showing {startIndex + 1} to {Math.min(startIndex + ITEMS_PER_PAGE, filteredFoods.length)} of {filteredFoods.length} foods
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => handlePageChange(safeCurrentPage - 1)}
                disabled={safeCurrentPage === 1}
                className="px-3 py-1.5 text-sm rounded border border-slate-300 text-slate-600 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous
              </button>
              {Array.from({ length: Math.min(5, totalPages) }).map((_, idx) => {
                const pageNum = safeCurrentPage <= 3
                  ? idx + 1
                  : safeCurrentPage >= totalPages - 2
                    ? totalPages - 4 + idx
                    : safeCurrentPage - 2 + idx

                if (pageNum < 1 || pageNum > totalPages) return null

                return (
                  <button
                    key={pageNum}
                    onClick={() => handlePageChange(pageNum)}
                    className={`px-3 py-1.5 text-sm rounded border ${
                      safeCurrentPage === pageNum
                        ? "bg-blue-600 border-blue-600 text-white"
                        : "border-slate-300 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {pageNum}
                  </button>
                )
              })}
              <button
                onClick={() => handlePageChange(safeCurrentPage + 1)}
                disabled={safeCurrentPage === totalPages}
                className="px-3 py-1.5 text-sm rounded border border-slate-300 text-slate-600 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-50 inline-flex items-center gap-1"
              >
                Next
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
