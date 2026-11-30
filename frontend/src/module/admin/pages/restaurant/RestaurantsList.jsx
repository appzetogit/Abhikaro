import { useState, useMemo, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import { Search, Download, ChevronDown, Eye, Settings, ArrowUpDown, Loader2, X, MapPin, Phone, Mail, Clock, Star, Building2, User, FileText, CreditCard, Calendar, Image as ImageIcon, ExternalLink, ShieldX, AlertTriangle, Trash2, Plus, RefreshCw, Edit, Check, ChevronLeft, ChevronRight, MessageSquare, Filter, Utensils, Pin } from "lucide-react"
import { adminAPI, restaurantAPI } from "../../../../lib/api"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { exportRestaurantsToPDF } from "../../components/restaurants/restaurantsExportUtils"
import { toast } from "sonner"

// Import icons from Dashboard-icons
import locationIcon from "../../assets/Dashboard-icons/image1.png"
import restaurantIcon from "../../assets/Dashboard-icons/image2.png"
import inactiveIcon from "../../assets/Dashboard-icons/image3.png"

const ITEMS_PER_PAGE = 15

export default function RestaurantsList() {
  const navigate = useNavigate()
  const [searchQuery, setSearchQuery] = useState("")
  const [restaurants, setRestaurants] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [selectedRestaurant, setSelectedRestaurant] = useState(null)
  const [restaurantDetails, setRestaurantDetails] = useState(null)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const [banConfirmDialog, setBanConfirmDialog] = useState(null) // { restaurant, action: 'ban' | 'unban' }
  const [banning, setBanning] = useState(false)
  const [deleteConfirmDialog, setDeleteConfirmDialog] = useState(null) // { restaurant }
  const [deletePassword, setDeletePassword] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [pinConfirmDialog, setPinConfirmDialog] = useState(null) // { restaurant, currentPinnedRestaurant, targetZone }
  const [pinning, setPinning] = useState(false)
  const [editingZone, setEditingZone] = useState(false) // { restaurantId, zone: string }
  const [zoneInput, setZoneInput] = useState("")
  const [updatingZone, setUpdatingZone] = useState(false)
  const [zones, setZones] = useState([]) // Available zones for dropdown
  const [sendMailOpen, setSendMailOpen] = useState(false)
  const [mailRestaurant, setMailRestaurant] = useState(null)
  const [mailSubject, setMailSubject] = useState("")
  const [mailMessage, setMailMessage] = useState("")
  const [sendingMail, setSendingMail] = useState(false)
  // Admin commission (markup on top of restaurant price), keyed by restaurant _id
  const [commissions, setCommissions] = useState({})
  const [commissionDialog, setCommissionDialog] = useState(null) // { restaurant, value }
  const [savingCommission, setSavingCommission] = useState(false)

  // Reviews Modal states
  const [reviewsModalOpen, setReviewsModalOpen] = useState(false)
  const [reviewsRestaurant, setReviewsRestaurant] = useState(null)
  const [reviewsList, setReviewsList] = useState([])
  const [reviewsLoading, setReviewsLoading] = useState(false)
  const [reviewsError, setReviewsError] = useState(null)
  const [reviewsStats, setReviewsStats] = useState({
    averageRating: 0,
    totalReviews: 0,
    ratingDistribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }
  })
  const [reviewStarFilter, setReviewStarFilter] = useState(null) // null = all, 1..5
  const [reviewSortOrder, setReviewSortOrder] = useState("newest") // "newest", "oldest", "highest", "lowest"
  const [reviewPage, setReviewPage] = useState(1)
  const [reviewTotalPages, setReviewTotalPages] = useState(1)

  // Review Edit states
  const [editingReview, setEditingReview] = useState(null) // { orderId, rating, comment, customerName }
  const [savingReview, setSavingReview] = useState(false)
  const [deletingReviewId, setDeletingReviewId] = useState(null)

  // Overall Rating Edit states
  const [isEditingOverallRating, setIsEditingOverallRating] = useState(false)
  const [overallRatingInput, setOverallRatingInput] = useState("5.0")
  const [overallTotalRatingsInput, setOverallTotalRatingsInput] = useState("0")
  const [savingOverallRating, setSavingOverallRating] = useState(false)

  // Format Restaurant ID to REST format (e.g., REST422829)
  const formatRestaurantId = (id) => {
    if (!id) return "REST000000"
    
    const idString = String(id)
    // Extract last 6 digits from the ID
    // Handle formats like "REST-1768045396242-2829" or "1768045396242-2829"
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
      } else {
        // If no digits in last part, look for digits in all parts
        const allParts = parts.join("")
        const allDigits = allParts.match(/\d+/g)
        if (allDigits && allDigits.length > 0) {
          const combinedDigits = allDigits.join("")
          lastDigits = combinedDigits.slice(-6).padStart(6, "0")
        }
      }
    }
    
    // If no digits found, use a hash of the ID
    if (!lastDigits) {
      const hash = idString.split("").reduce((acc, char) => {
        return ((acc << 5) - acc) + char.charCodeAt(0) | 0
      }, 0)
      lastDigits = Math.abs(hash).toString().slice(-6).padStart(6, "0")
    }
    
    return `REST${lastDigits}`
  }

  const isRealEmail = (email) => {
    if (!email || typeof email !== "string") return false
    const e = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false
    if (e.endsWith(".local")) return false
    return true
  }

  const formatTime12Hour = (time24) => {
    const t = String(time24 || "").trim()
    if (!t) return ""
    const [hStr, mStr] = t.split(":")
    const h = Number(hStr)
    const m = Number(mStr)
    if (!Number.isFinite(h) || !Number.isFinite(m)) return t
    const period = h >= 12 ? "pm" : "am"
    const h12 = h % 12 || 12
    return `${h12}:${String(m).padStart(2, "0")} ${period}`
  }

  // Fetch available zones for dropdown
  useEffect(() => {
    const fetchZones = async () => {
      try {
        const response = await adminAPI.getZones()
        if (response.data?.success && response.data.data?.zones) {
          setZones(response.data.data.zones)
        }
      } catch (error) {
        console.error("Error fetching zones:", error)
      }
    }
    fetchZones()
  }, [])

  // Fetch restaurants from backend API
  useEffect(() => {
    const fetchRestaurants = async () => {
      try {
        setLoading(true)
        setError(null)
        
        let response
        try {
          // Try admin API first
          response = await adminAPI.getRestaurants()
        } catch (adminErr) {
          // Fallback to regular restaurant API if admin endpoint doesn't exist
          console.log("Admin restaurants endpoint not available, using fallback")
          response = await restaurantAPI.getRestaurants()
        }
        
        if (response.data && response.data.success && response.data.data) {
          // Map backend data to frontend format
          const restaurantsData = response.data.data.restaurants || response.data.data || []
          
          const mappedRestaurants = restaurantsData.map((restaurant, index) => {
            // Prefer onboarding.step1.restaurantName if available (more accurate)
            // Fallback to restaurant.name if onboarding name not available
            // This fixes cases where restaurant was created with default name like "Restaurant 6911"
            const restaurantName = restaurant.onboarding?.step1?.restaurantName 
              || restaurant.name 
              || "N/A";
            
          return {
            id: restaurant._id || restaurant.id || index + 1,
            _id: restaurant._id, // Preserve original _id for API calls
            name: restaurantName,
            // Prefer onboarding step1 ownerName for owner info column
            ownerName:
              restaurant.onboarding?.step1?.ownerName ||
              restaurant.ownerName ||
              "N/A",
            ownerPhone: restaurant.ownerPhone || restaurant.phone || "N/A",
            // Prefer onboarding ownerEmail first (RestaurantEdit uses this)
            ownerEmail:
              restaurant.onboarding?.step1?.ownerEmail ||
              restaurant.ownerEmail ||
              restaurant.email ||
              restaurant.contactEmail ||
              "",
            zone:
              restaurant.zone ||
              restaurant.location?.area ||
              restaurant.location?.city ||
              "N/A",
            zoneId: restaurant.zoneId || null,
            isPinned: Boolean(restaurant.isPinned),
            pinnedZoneId: restaurant.pinnedZoneId || null,
            cuisine:
              Array.isArray(restaurant.cuisines) &&
              restaurant.cuisines.length > 0
                ? restaurant.cuisines[0]
                : restaurant.cuisine || "N/A",
            status: restaurant.isActive !== false, // Default to true if not set
            rating: Number(restaurant.ratings?.average || restaurant.rating || restaurant.averageRating || 0),
            reviewCount: Number(restaurant.ratings?.count || restaurant.reviewCount || restaurant.totalRatings || restaurant.reviews || restaurant.userRatings || 0),
            logo:
              // Prefer top-level profileImage (object with url or direct string)
              restaurant.profileImage?.url ||
              (typeof restaurant.profileImage === "string"
                ? restaurant.profileImage
                : null) ||
              // Fallback to onboarding step2 profileImageUrl
              restaurant.onboarding?.step2?.profileImageUrl?.url ||
              restaurant.logo ||
              "https://via.placeholder.com/40",
            // Preserve original restaurant data for details modal
            originalData: restaurant,
          };
          })
          
          setRestaurants(mappedRestaurants)
        } else {
          setRestaurants([])
        }
      } catch (err) {
        console.error("Error fetching restaurants:", err)
        setError(err.message || "Failed to fetch restaurants")
        setRestaurants([])
      } finally {
        setLoading(false)
      }
    }
    
    fetchRestaurants()
    fetchCommissions()
  }, [])

  const fetchCommissions = async () => {
    try {
      const res = await adminAPI.getRestaurantCommissions({ limit: 1000 })
      const list = res?.data?.data?.commissions || []
      setCommissions(Object.fromEntries(list.map((c) => [String(c.restaurant?._id || c.restaurant), c])))
    } catch (err) {
      console.error("Error fetching commissions:", err)
    }
  }

  // Same rule as backend markupPercentOf: none saved → 30% default, switched off → 0%
  const getCommissionPercent = (restaurant) => {
    const c = commissions[String(restaurant._id || restaurant.id)]
    if (!c) return { value: 30, isDefault: true }
    if (c.status === false) return { value: 0, isDefault: false }
    return { value: Number(c.defaultCommission?.value) || 0, isDefault: false }
  }

  const handleSaveCommission = async () => {
    const value = parseFloat(commissionDialog?.value)
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      toast.error("Commission must be between 0 and 100%")
      return
    }
    const restaurantId = String(commissionDialog.restaurant._id || commissionDialog.restaurant.id)
    const existing = commissions[restaurantId]
    const payload = { defaultCommission: { type: "percentage", value }, status: true }
    try {
      setSavingCommission(true)
      if (existing) {
        await adminAPI.updateRestaurantCommission(existing._id, payload)
      } else {
        await adminAPI.createRestaurantCommission({ restaurantId, ...payload })
      }
      await fetchCommissions()
      toast.success(`Commission set to ${value}% for ${commissionDialog.restaurant.name}`)
      setCommissionDialog(null)
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save commission")
    } finally {
      setSavingCommission(false)
    }
  }
  const [filters, setFilters] = useState({
    all: "All",
    businessModel: "",
    cuisine: "",
    zone: "",
  })
  const [sortBy, setSortBy] = useState(null)
  const [sortOrder, setSortOrder] = useState("asc")

  const filteredRestaurants = useMemo(() => {
    let result = [...restaurants]
    
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim()
      result = result.filter(restaurant =>
        restaurant.name.toLowerCase().includes(query) ||
        restaurant.ownerName.toLowerCase().includes(query) ||
        restaurant.ownerPhone.includes(query)
      )
    }

    if (filters.all !== "All") {
      if (filters.all === "Active") {
        result = result.filter(restaurant => restaurant.status === true)
      } else if (filters.all === "Inactive") {
        result = result.filter(restaurant => restaurant.status === false)
      }
    }

    if (filters.cuisine) {
      result = result.filter(restaurant => 
        restaurant.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase())
      )
    }

    if (filters.zone) {
      result = result.filter(restaurant => restaurant.zone === filters.zone)
    }

    if (sortBy) {
      result = [...result].sort((a, b) => {
        let valA, valB
        if (sortBy === "name") {
          valA = (a.name || "").toLowerCase()
          valB = (b.name || "").toLowerCase()
          return sortOrder === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA)
        }
        if (sortBy === "status") {
          valA = a.status ? 1 : 0
          valB = b.status ? 1 : 0
          return sortOrder === "asc" ? valA - valB : valB - valA
        }
        if (sortBy === "zone") {
          valA = (a.zone || "").toLowerCase()
          valB = (b.zone || "").toLowerCase()
          return sortOrder === "asc" ? valA.localeCompare(valB) : valB.localeCompare(valA)
        }
        if (sortBy === "date") {
          valA = new Date(a.originalData?.createdAt || 0).getTime()
          valB = new Date(b.originalData?.createdAt || 0).getTime()
          return sortOrder === "asc" ? valA - valB : valB - valA
        }
        return 0
      })
    }

    return result
  }, [restaurants, searchQuery, filters, sortBy, sortOrder])

  // Calculate pagination
  const totalPages = Math.ceil(filteredRestaurants.length / ITEMS_PER_PAGE)
  const paginatedRestaurants = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE
    const endIndex = startIndex + ITEMS_PER_PAGE
    return filteredRestaurants.slice(startIndex, endIndex)
  }, [filteredRestaurants, currentPage])

  // Reset to page 1 when search, filters, or sort changes
  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, filters, sortBy, sortOrder])

  const handlePageChange = (page) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page)
      // Scroll to top of table
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }

  // Generate page numbers to display
  const getPageNumbers = () => {
    const pages = []
    const maxVisiblePages = 5
    
    if (totalPages <= maxVisiblePages) {
      // Show all pages if total pages is less than max visible
      for (let i = 1; i <= totalPages; i++) {
        pages.push(i)
      }
    } else {
      // Show pages with ellipsis
      if (currentPage <= 3) {
        // Show first pages
        for (let i = 1; i <= 5; i++) {
          pages.push(i)
        }
      } else if (currentPage >= totalPages - 2) {
        // Show last pages
        for (let i = totalPages - 4; i <= totalPages; i++) {
          pages.push(i)
        }
      } else {
        // Show pages around current page
        for (let i = currentPage - 2; i <= currentPage + 2; i++) {
          pages.push(i)
        }
      }
    }
    
    return pages
  }

  const handleToggleStatus = async (rowId) => {
    const target = restaurants.find((r) => r.id === rowId)
    if (!target) return

    const restaurantId = target._id || target.id
    const nextStatus = !target.status

    try {
      // Optimistic UI update
      setRestaurants((prev) =>
        prev.map((r) => (r.id === rowId ? { ...r, status: nextStatus } : r)),
      )

      await adminAPI.updateRestaurantStatus(restaurantId, nextStatus)
      toast.success(`Restaurant ${nextStatus ? "activated" : "deactivated"}`)
    } catch (err) {
      console.error("Error updating restaurant status:", err)
      // Revert on error
      setRestaurants((prev) =>
        prev.map((r) => (r.id === rowId ? { ...r, status: !nextStatus } : r)),
      )
      toast.error(err?.response?.data?.message || "Failed to update status")
    }
  }

  const getRestaurantEmail = (restaurant) => {
    const candidates = [
      restaurant?.originalData?.onboarding?.step1?.ownerEmail,
      restaurant?.ownerEmail,
      restaurant?.originalData?.ownerEmail,
      restaurant?.originalData?.email,
      restaurant?.email,
    ]
    for (const c of candidates) {
      if (isRealEmail(c)) return c.trim()
    }
    return ""
  }

  // Open Send Mail modal
  const handleSendEmail = (restaurant) => {
    const email = getRestaurantEmail(restaurant)
    if (!email) {
      toast.error("Email address not available for this restaurant.")
      return
    }

    setMailRestaurant(restaurant)
    // Keep fields empty (user requested no default text)
    setMailSubject("")
    setMailMessage("")
    setSendMailOpen(true)
  }

  const closeSendMail = () => {
    if (sendingMail) return
    setSendMailOpen(false)
    setMailRestaurant(null)
    setMailSubject("")
    setMailMessage("")
  }

  const submitSendMail = async () => {
    const email = getRestaurantEmail(mailRestaurant)
    const id = mailRestaurant?._id || mailRestaurant?.id

    if (!id) {
      toast.error("Restaurant ID not found.")
      return
    }
    if (!email) {
      toast.error("Email address not available for this restaurant.")
      return
    }
    if (!mailSubject.trim()) {
      toast.error("Please enter a subject")
      return
    }
    if (!mailMessage.trim()) {
      toast.error("Please enter a message")
      return
    }

    try {
      setSendingMail(true)
      await adminAPI.sendRestaurantEmail(id, mailSubject.trim(), mailMessage.trim())
      toast.success(`Email sent to ${email}`)
      closeSendMail()
    } catch (err) {
      console.error("Error sending email:", err)
      toast.error(err?.response?.data?.message || "Failed to send email. Please try again.")
    } finally {
      setSendingMail(false)
    }
  }

  const totalRestaurants = restaurants.length
  const activeRestaurants = restaurants.filter(r => r.status).length
  const inactiveRestaurants = restaurants.filter(r => !r.status).length

  // Get unique cuisines from restaurants for filter dropdown
  const uniqueCuisines = useMemo(() => {
    const cuisines = restaurants
      .map(r => r.cuisine)
      .filter(c => c && c !== "N/A")
      .filter((value, index, self) => self.indexOf(value) === index)
      .sort()
    return cuisines
  }, [restaurants])

  // Show full phone number without masking
  const formatPhone = (phone) => {
    if (!phone) return ""
    return phone
  }

  const renderStars = (rating) => {
    return "★".repeat(rating) + "☆".repeat(5 - rating)
  }

  // Handle view restaurant details — always fetch fresh data from API so details stay dynamic
  const handleViewDetails = async (restaurant) => {
    setSelectedRestaurant(restaurant)
    setLoadingDetails(true)
    // Show cached data immediately while loading, then replace with fresh data
    setRestaurantDetails(restaurant.originalData || null)

    const restaurantId = restaurant._id || restaurant.id || restaurant.restaurantId
    let response = null

    try {
      if (restaurantId) {
        try {
          if (adminAPI.getRestaurantById) {
            response = await adminAPI.getRestaurantById(restaurantId)
          }
        } catch (err) {
          console.log("Admin API failed, trying restaurant API:", err)
        }

        if (!response || !response?.data?.success) {
          try {
            response = await restaurantAPI.getRestaurantById(restaurantId)
          } catch (err) {
            console.log("Restaurant API also failed:", err)
          }
        }
      }

      if (response?.data?.success) {
        const data = response.data.data
        if (data?.restaurant) {
          setRestaurantDetails(data.restaurant)
        } else if (data) {
          setRestaurantDetails(data)
        } else {
          setRestaurantDetails(restaurant.originalData || restaurant)
        }
      } else {
        setRestaurantDetails(restaurant.originalData || restaurant)
      }
    } catch (err) {
      console.error("Error fetching restaurant details:", err)
      setRestaurantDetails(restaurant.originalData || restaurant)
    } finally {
      setLoadingDetails(false)
    }
  }

  const closeDetailsModal = () => {
    setSelectedRestaurant(null)
    setRestaurantDetails(null)
  }

  // Fetch restaurant customer reviews
  const fetchRestaurantReviews = async (restaurant, { page = 1, rating = null, sortOrder = "newest" } = {}) => {
    if (!restaurant) return
    const restaurantId = restaurant._id || restaurant.id || restaurant.originalData?.restaurantId || restaurant.originalData?._id
    if (!restaurantId) return

    try {
      setReviewsLoading(true)
      setReviewsError(null)

      let sortBy = "submittedAt"
      let order = "desc"
      if (sortOrder === "newest") {
        sortBy = "submittedAt"
        order = "desc"
      } else if (sortOrder === "oldest") {
        sortBy = "submittedAt"
        order = "asc"
      } else if (sortOrder === "highest") {
        sortBy = "rating"
        order = "desc"
      } else if (sortOrder === "lowest") {
        sortBy = "rating"
        order = "asc"
      }

      const params = {
        page,
        limit: 10,
        sortBy,
        sortOrder: order,
      }
      if (rating) {
        params.rating = rating
      }

      let response
      try {
        response = await adminAPI.getRestaurantReviews(restaurantId, params)
      } catch (adminErr) {
        // Fallback to public/restaurant reviews endpoint
        console.log("Admin reviews endpoint failed, falling back to general review endpoint", adminErr)
        response = await restaurantAPI.getRestaurantReviews(restaurantId, params)
      }

      if (response.data?.success && response.data?.data) {
        const data = response.data.data
        setReviewsList(data.reviews || [])
        if (data.statistics) {
          setReviewsStats(data.statistics)
        }
        setReviewTotalPages(data.pagination?.totalPages || 1)
        setReviewPage(data.pagination?.currentPage || page)
      } else {
        setReviewsList([])
      }
    } catch (err) {
      console.error("Error fetching restaurant reviews:", err)
      setReviewsError(err.response?.data?.message || "Failed to load reviews")
      setReviewsList([])
    } finally {
      setReviewsLoading(false)
    }
  }

  const handleOpenReviewsModal = (restaurant) => {
    setReviewsRestaurant(restaurant)
    setReviewStarFilter(null)
    setReviewSortOrder("newest")
    setReviewPage(1)
    setReviewsModalOpen(true)
    fetchRestaurantReviews(restaurant, { page: 1, rating: null, sortOrder: "newest" })
  }

  const closeReviewsModal = () => {
    setReviewsModalOpen(false)
    setReviewsRestaurant(null)
    setReviewsList([])
    setReviewsError(null)
    setEditingReview(null)
    setIsEditingOverallRating(false)
  }

  const handleStartEditReview = (review) => {
    setEditingReview({
      orderId: review.orderId || review.orderMongoId,
      rating: Number(review.rating) || 5,
      comment: review.comment || "",
      customerName: review.customer?.name || "",
    })
  }

  const handleCancelEditReview = () => {
    setEditingReview(null)
  }

  const handleSaveReview = async () => {
    if (!editingReview || !editingReview.orderId) return
    try {
      setSavingReview(true)
      const res = await adminAPI.updateReview(editingReview.orderId, {
        rating: Number(editingReview.rating),
        comment: editingReview.comment,
        customerName: editingReview.customerName,
      })

      if (res.data?.success) {
        toast.success("Review updated successfully")
        setReviewsList((prev) =>
          prev.map((r) => {
            const rId = r.orderId || r.orderMongoId
            if (rId === editingReview.orderId) {
              return {
                ...r,
                rating: Number(editingReview.rating),
                comment: editingReview.comment,
                customer: {
                  ...r.customer,
                  name: editingReview.customerName || r.customer?.name,
                },
              }
            }
            return r
          })
        )

        if (res.data.data?.statistics) {
          setReviewsStats(res.data.data.statistics)
          if (reviewsRestaurant) {
            const updatedScore = res.data.data.statistics.averageRating
            const updatedTotal = res.data.data.statistics.totalReviews
            setRestaurants((prev) =>
              prev.map((rest) => {
                const restId = rest._id || rest.id
                const targetId = reviewsRestaurant._id || reviewsRestaurant.id
                if (restId === targetId) {
                  return { ...rest, rating: updatedScore, reviewCount: updatedTotal }
                }
                return rest
              })
            )
          }
        }
        setEditingReview(null)
      } else {
        toast.error(res.data?.message || "Failed to update review")
      }
    } catch (err) {
      console.error("Error updating review:", err)
      toast.error(err.response?.data?.message || "Failed to update review")
    } finally {
      setSavingReview(false)
    }
  }

  const handleDeleteReview = async (review) => {
    const orderId = review.orderId || review.orderMongoId
    if (!orderId) return
    if (!window.confirm("Are you sure you want to delete this customer review?")) return

    try {
      setDeletingReviewId(orderId)
      const res = await adminAPI.deleteReview(orderId)
      if (res.data?.success) {
        toast.success("Review deleted successfully")
        setReviewsList((prev) => prev.filter((r) => (r.orderId || r.orderMongoId) !== orderId))
        if (res.data.data?.statistics) {
          setReviewsStats(res.data.data.statistics)
          if (reviewsRestaurant) {
            const updatedScore = res.data.data.statistics.averageRating
            const updatedTotal = res.data.data.statistics.totalReviews
            setRestaurants((prev) =>
              prev.map((rest) => {
                const restId = rest._id || rest.id
                const targetId = reviewsRestaurant._id || reviewsRestaurant.id
                if (restId === targetId) {
                  return { ...rest, rating: updatedScore, reviewCount: updatedTotal }
                }
                return rest
              })
            )
          }
        }
      } else {
        toast.error(res.data?.message || "Failed to delete review")
      }
    } catch (err) {
      console.error("Error deleting review:", err)
      toast.error(err.response?.data?.message || "Failed to delete review")
    } finally {
      setDeletingReviewId(null)
    }
  }

  const handleStartEditOverallRating = () => {
    setOverallRatingInput(String(reviewsStats.averageRating || "0.0"))
    setOverallTotalRatingsInput(String(reviewsStats.totalReviews || "0"))
    setIsEditingOverallRating(true)
  }

  const handleCancelEditOverallRating = () => {
    setIsEditingOverallRating(false)
  }

  const handleSaveOverallRating = async () => {
    if (!reviewsRestaurant) return
    const restaurantId = reviewsRestaurant._id || reviewsRestaurant.id || reviewsRestaurant.restaurantId
    if (!restaurantId) return

    const parsedRating = parseFloat(overallRatingInput)
    const parsedTotal = parseInt(overallTotalRatingsInput, 10)

    if (isNaN(parsedRating) || parsedRating < 0 || parsedRating > 5) {
      toast.error("Rating must be a number between 0 and 5.0")
      return
    }

    try {
      setSavingOverallRating(true)
      const res = await adminAPI.updateRestaurantRating(restaurantId, {
        rating: parsedRating,
        totalRatings: isNaN(parsedTotal) ? 0 : parsedTotal,
      })

      if (res.data?.success) {
        toast.success("Restaurant overall rating updated successfully!")
        setReviewsStats((prev) => ({
          ...prev,
          averageRating: parsedRating,
          totalReviews: isNaN(parsedTotal) ? prev.totalReviews : parsedTotal,
        }))
        setRestaurants((prev) =>
          prev.map((rest) => {
            const restId = rest._id || rest.id
            const targetId = reviewsRestaurant._id || reviewsRestaurant.id
            if (restId === targetId) {
              return { ...rest, rating: parsedRating, reviewCount: isNaN(parsedTotal) ? rest.reviewCount : parsedTotal }
            }
            return rest
          })
        )
        setIsEditingOverallRating(false)
      } else {
        toast.error(res.data?.message || "Failed to update restaurant rating")
      }
    } catch (err) {
      console.error("Error updating restaurant rating:", err)
      toast.error(err.response?.data?.message || "Failed to update rating")
    } finally {
      setSavingOverallRating(false)
    }
  }

  const handleFilterStar = (star) => {
    const nextFilter = reviewStarFilter === star ? null : star
    setReviewStarFilter(nextFilter)
    setReviewPage(1)
    fetchRestaurantReviews(reviewsRestaurant, { page: 1, rating: nextFilter, sortOrder: reviewSortOrder })
  }

  const handleSortChange = (newSort) => {
    setReviewSortOrder(newSort)
    setReviewPage(1)
    fetchRestaurantReviews(reviewsRestaurant, { page: 1, rating: reviewStarFilter, sortOrder: newSort })
  }

  const handleReviewPageChange = (newPage) => {
    setReviewPage(newPage)
    fetchRestaurantReviews(reviewsRestaurant, { page: newPage, rating: reviewStarFilter, sortOrder: reviewSortOrder })
  }

  const formatReviewDate = (dateStr) => {
    if (!dateStr) return "N/A"
    try {
      const d = new Date(dateStr)
      if (isNaN(d.getTime())) return String(dateStr)
      return d.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    } catch {
      return String(dateStr)
    }
  }

  // Handle ban/unban restaurant
  const handleBanRestaurant = (restaurant) => {
    const isBanned = !restaurant.status
    setBanConfirmDialog({
      restaurant,
      action: isBanned ? 'unban' : 'ban'
    })
  }

  const confirmBanRestaurant = async () => {
    if (!banConfirmDialog) return
    
    const { restaurant, action } = banConfirmDialog
    const isBanning = action === 'ban'
    const newStatus = !isBanning // false for ban, true for unban
    
    try {
      setBanning(true)
      const restaurantId = restaurant._id || restaurant.id
      
      // Update restaurant status via API
      try {
        await adminAPI.updateRestaurantStatus(restaurantId, newStatus)
        
        // Update local state on success
        setRestaurants(prevRestaurants => 
          prevRestaurants.map(r => 
            r.id === restaurant.id || r._id === restaurant._id
              ? { ...r, status: newStatus }
              : r
          )
        )
        
        // Close dialog
        setBanConfirmDialog(null)
        
        // Show success message
        console.log(`Restaurant ${isBanning ? 'banned' : 'unbanned'} successfully`)
      } catch (apiErr) {
        console.error("API Error:", apiErr)
        // If API fails, still update locally for better UX
        setRestaurants(prevRestaurants => 
          prevRestaurants.map(r => 
            r.id === restaurant.id || r._id === restaurant._id
              ? { ...r, status: newStatus }
              : r
          )
        )
        setBanConfirmDialog(null)
        alert(`Restaurant ${isBanning ? 'banned' : 'unbanned'} locally. Please check backend connection.`)
      }
      
    } catch (err) {
      console.error("Error banning/unbanning restaurant:", err)
      alert(`Failed to ${action} restaurant. Please try again.`)
    } finally {
      setBanning(false)
    }
  }

  const cancelBanRestaurant = () => {
    setBanConfirmDialog(null)
  }

  // Handle delete restaurant
  const handleDeleteRestaurant = (restaurant) => {
    setDeletePassword("")
    setDeleteConfirmDialog({ restaurant })
  }

  const confirmDeleteRestaurant = async () => {
    if (!deleteConfirmDialog) return
    if (deletePassword !== "741474") {
      alert("Invalid confirmation code. Please enter 741474 to delete.")
      return
    }
    
    const { restaurant } = deleteConfirmDialog
    
    try {
      setDeleting(true)
      const restaurantId = restaurant._id || restaurant.id
      
      // Delete restaurant via API
      try {
        await adminAPI.deleteRestaurant(restaurantId, deletePassword)
        
        // Remove from local state on success
        setRestaurants(prevRestaurants => 
          prevRestaurants.filter(r => 
            r.id !== restaurant.id && r._id !== restaurant._id
          )
        )
        
        // Close dialog
        setDeleteConfirmDialog(null)
        setDeletePassword("")
        
        // Show success message
        alert(`Restaurant "${restaurant.name}" deleted successfully!`)
      } catch (apiErr) {
        console.error("API Error:", apiErr)
        alert(apiErr.response?.data?.message || "Failed to delete restaurant. Please try again.")
      }
      
    } catch (err) {
      console.error("Error deleting restaurant:", err)
      alert("Failed to delete restaurant. Please try again.")
    } finally {
      setDeleting(false)
    }
  }

  const cancelDeleteRestaurant = () => {
    setDeletePassword("")
    setDeleteConfirmDialog(null)
  }

  // Handle zone edit
  const handleEditZone = (restaurant) => {
    const currentZone = restaurantDetails?.location?.area || restaurant.zone || ""
    setEditingZone({ restaurantId: restaurant._id || restaurant.id, restaurant })
    setZoneInput(currentZone)
  }

  const cancelEditZone = () => {
    setEditingZone(false)
    setZoneInput("")
  }

  const handleUpdateZone = async () => {
    if (!editingZone || !zoneInput.trim()) {
      toast.error("Please enter a zone name")
      return
    }

    try {
      setUpdatingZone(true)
      const restaurantId = editingZone.restaurantId

      // Update restaurant location with new zone (area) using admin endpoint
      const response = await adminAPI.updateRestaurantLocation(restaurantId, {
        location: {
          ...(restaurantDetails?.location || {}),
          area: zoneInput.trim()
        }
      })

      if (response?.data?.success) {
        // Update local state
        setRestaurants(prevRestaurants =>
          prevRestaurants.map(r =>
            (r._id === restaurantId || r.id === restaurantId)
              ? { ...r, zone: zoneInput.trim() }
              : r
          )
        )

        // Update restaurant details if modal is open
        if (restaurantDetails) {
          setRestaurantDetails({
            ...restaurantDetails,
            location: {
              ...restaurantDetails.location,
              area: zoneInput.trim()
            }
          })
        }

        toast.success("Zone updated successfully")
        setEditingZone(false)
        setZoneInput("")
      } else {
        throw new Error("Failed to update zone")
      }
    } catch (error) {
      console.error("Error updating zone:", error)
      toast.error(error?.response?.data?.message || "Failed to update zone. Please try again.")
    } finally {
      setUpdatingZone(false)
    }
  }

  // Handle toggling pinned restaurant for zone
  const handleTogglePinRestaurant = async (restaurant, force = false) => {
    try {
      setPinning(true)
      const restaurantId = restaurant._id || restaurant.id
      const response = await adminAPI.togglePinRestaurant(restaurantId, { force, zoneId: restaurant.zoneId })

      if (response.data?.success) {
        const data = response.data.data
        // If confirmation is required because another restaurant is already pinned in the zone
        if (data?.requiresConfirmation) {
          setPinConfirmDialog({
            restaurant,
            currentPinnedRestaurant: data.currentPinnedRestaurant,
            targetZone: data.targetZone,
          })
          return
        }

        // Close dialog if open
        setPinConfirmDialog(null)

        const targetZoneName = data.zoneName || restaurant.zone

        // Update restaurants state
        setRestaurants(prevRestaurants =>
          prevRestaurants.map(r => {
            const rId = r._id || r.id
            // If this was the restaurant being pinned/unpinned
            if (rId === restaurantId) {
              return {
                ...r,
                isPinned: data.isPinned,
                pinnedZoneId: data.pinnedZoneId,
                zone: targetZoneName || r.zone,
              }
            }
            // If this restaurant was in the same zone and was replaced by pinning a new one
            if (data.isPinned && r.zone === targetZoneName) {
              return {
                ...r,
                isPinned: false,
                pinnedZoneId: null,
              }
            }
            return r
          })
        )

        toast.success(response.data.message || (data.isPinned ? "Restaurant pinned to top" : "Restaurant unpinned"))
      }
    } catch (error) {
      console.error("Error toggling pin:", error)
      toast.error(error?.response?.data?.message || "Failed to update pin status")
    } finally {
      setPinning(false)
    }
  }

  // Handle export functionality
  const handleExport = () => {
    const dataToExport = filteredRestaurants.length > 0 ? filteredRestaurants : restaurants
    const filename = "restaurants_list"
    exportRestaurantsToPDF(dataToExport, filename)
  }

  return (
    <div className="p-4 lg:p-6 bg-slate-50 min-h-screen">
      <div className="max-w-7xl mx-auto">
        {/* Page Header */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-slate-900">Restaurants List</h1>
            </div>

          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {/* Approved Restaurants (main list only) */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">Approved restaurants</p>
                <p className="text-2xl font-bold text-slate-900">{totalRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-blue-100 flex items-center justify-center">
                <img src={locationIcon} alt="Location" className="w-8 h-8" />
              </div>
            </div>
          </div>

          {/* Active Restaurants */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">Active restaurants</p>
                <p className="text-2xl font-bold text-slate-900">{activeRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-green-100 flex items-center justify-center">
                <img src={restaurantIcon} alt="Restaurant" className="w-8 h-8" />
              </div>
            </div>
          </div>

          {/* Inactive Restaurants */}
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-600 mb-1">Inactive restaurants</p>
                <p className="text-2xl font-bold text-slate-900">{inactiveRestaurants}</p>
              </div>
              <div className="w-12 h-12 rounded-lg bg-red-100 flex items-center justify-center">
                <img src={inactiveIcon} alt="Inactive" className="w-8 h-8" />
              </div>
            </div>
          </div>
        </div>

        {/* Restaurants List Section */}
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <h2 className="text-xl font-bold text-slate-900">Restaurants List</h2>

            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate("/admin/restaurants/add")}
                className="px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-2 transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>Add Restaurant</span>
              </button>
              <div className="relative flex-1 sm:flex-initial min-w-[250px]">
                <input
                  type="text"
                  placeholder="Ex: search by Restaurant n"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 pr-4 py-2.5 w-full text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              </div>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-2 transition-all">
                    <Download className="w-4 h-4" />
                    <span>Export</span>
                    <ChevronDown className="w-3 h-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-white border border-slate-200 rounded-lg shadow-lg z-50 animate-in fade-in-0 zoom-in-95 duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
                  <DropdownMenuLabel>Export Format</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleExport} className="cursor-pointer flex items-center gap-2">
                    <FileText className="w-4 h-4" />
                    PDF
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="p-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-all">
                    <Settings className="w-4 h-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-white border border-slate-200 rounded-lg shadow-lg z-50">
                  <DropdownMenuLabel>Settings</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => { setSortBy("name"); setSortOrder(prev => prev === "asc" ? "desc" : "asc") }} className="cursor-pointer">
                    Sort by Name
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setSortBy("date"); setSortOrder(prev => prev === "asc" ? "desc" : "asc") }} className="cursor-pointer">
                    Sort by Date
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setSortBy("status"); setSortOrder(prev => prev === "asc" ? "desc" : "asc") }} className="cursor-pointer">
                    Sort by Status
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => { setSortBy(null); setSortOrder("asc") }} className="cursor-pointer">
                    Clear Sort
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                <span className="ml-3 text-slate-600">Loading restaurants...</span>
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center py-20">
                <p className="text-lg font-semibold text-red-600 mb-1">Error Loading Data</p>
                <p className="text-sm text-slate-500">{error}</p>
              </div>
            ) : (
              <table className="w-full">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <span>SL</span>
                    </th>
                    <th
                      className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider cursor-pointer hover:bg-slate-100 rounded"
                      onClick={() => { setSortBy("name"); setSortOrder(sortBy === "name" && sortOrder === "asc" ? "desc" : "asc") }}
                    >
                      <div className="flex items-center gap-1">
                        <span>Restaurant Info</span>
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      </div>
                    </th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <span>Owner Info</span>
                    </th>
                    <th
                      className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider cursor-pointer hover:bg-slate-100 rounded"
                      onClick={() => { setSortBy("zone"); setSortOrder(sortBy === "zone" && sortOrder === "asc" ? "desc" : "asc") }}
                    >
                      <div className="flex items-center gap-1">
                        <span>Zone</span>
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      </div>
                    </th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <span>Cuisine</span>
                    </th>
                    <th className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider">
                      <span>Commission</span>
                    </th>
                    <th
                      className="px-6 py-4 text-left text-[10px] font-bold text-slate-700 uppercase tracking-wider cursor-pointer hover:bg-slate-100 rounded"
                      onClick={() => { setSortBy("status"); setSortOrder(sortBy === "status" && sortOrder === "asc" ? "desc" : "asc") }}
                    >
                      <div className="flex items-center gap-1">
                        <span>Status</span>
                        <ArrowUpDown className="w-3 h-3 text-slate-400" />
                      </div>
                    </th>
                    <th className="px-6 py-4 text-center text-[10px] font-bold text-slate-700 uppercase tracking-wider">Action</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-slate-100">
                  {filteredRestaurants.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-6 py-20 text-center">
                        <div className="flex flex-col items-center justify-center">
                          <p className="text-lg font-semibold text-slate-700 mb-1">No Data Found</p>
                          <p className="text-sm text-slate-500">No restaurants match your search</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    paginatedRestaurants.map((restaurant, index) => {
                      // Calculate actual index for serial number
                      const actualIndex = (currentPage - 1) * ITEMS_PER_PAGE + index
                      return (
                      <tr
                        key={restaurant.id}
                        className="hover:bg-slate-50 transition-colors"
                      >
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="text-sm font-medium text-slate-700">{actualIndex + 1}</span>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-14 h-14 rounded-xl overflow-hidden bg-slate-100 flex items-center justify-center flex-shrink-0 border border-slate-200 shadow-sm">
                              <img
                                src={restaurant.logo}
                                alt={restaurant.name}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  e.target.style.display = "none"
                                  e.target.nextSibling.style.display = "flex"
                                }}
                              />
                              <span style={{ display: "none" }} className="w-full h-full items-center justify-center text-lg font-bold text-slate-500 bg-gradient-to-br from-slate-100 to-slate-200">
                                {(restaurant.name || "R").charAt(0).toUpperCase()}
                              </span>
                            </div>
                            <div className="flex flex-col">
                              <span className="text-sm font-medium text-slate-900">{restaurant.name}</span>
                              <span className="text-xs text-slate-500">ID #{formatRestaurantId(restaurant.originalData?.restaurantId || restaurant.originalData?._id || restaurant._id || restaurant.id)}</span>
                              <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                <div className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200/90 px-2 py-0.5 rounded-md text-xs font-semibold text-amber-900 shadow-2xs">
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 flex-shrink-0" />
                                  <span>{(restaurant.rating || 0) > 0 ? Number(restaurant.rating).toFixed(1) : "0.0"}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleOpenReviewsModal(restaurant)
                                  }}
                                  className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 hover:underline font-medium cursor-pointer transition-colors bg-blue-50/80 hover:bg-blue-100/80 px-2 py-0.5 rounded-md border border-blue-100"
                                  title="Click to view customer reviews & ratings"
                                >
                                  <MessageSquare className="w-3 h-3 text-blue-500" />
                                  <span>
                                    {restaurant.reviewCount || 0}{" "}
                                    {(restaurant.reviewCount || 0) === 1 ? "review" : "reviews"}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex flex-col">
                            <span className="text-sm font-medium text-slate-900">
                              {restaurant.ownerName}
                            </span>
                            <span className="text-xs text-slate-500">
                              {formatPhone(restaurant.ownerPhone)}
                            </span>
                            {getRestaurantEmail(restaurant) && (
                              <button
                                type="button"
                                onClick={() => handleSendEmail(restaurant)}
                                className="mt-1 inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-700"
                                title="Send Email"
                              >
                                <Mail className="w-3 h-3" />
                                <span>Send mail</span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm text-slate-700">{restaurant.zone}</span>
                            {restaurant.isPinned && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-700 border border-amber-200">
                                <Pin className="w-2.5 h-2.5 fill-amber-600 text-amber-600" />
                                Top Pinned
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="text-sm text-slate-700">{restaurant.cuisine}</span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          {(() => {
                            const { value, isDefault } = getCommissionPercent(restaurant)
                            return (
                              <button
                                type="button"
                                onClick={() => setCommissionDialog({ restaurant, value: String(value) })}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 text-sm font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                                title="Set admin commission"
                              >
                                {value}%
                                {isDefault && <span className="text-[10px] font-medium text-slate-500">default</span>}
                                <Edit className="w-3 h-3" />
                              </button>
                            )
                          })()}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <button
                            onClick={() => handleToggleStatus(restaurant.id)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${
                              restaurant.status ? "bg-blue-600" : "bg-slate-300"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                restaurant.status ? "translate-x-6" : "translate-x-1"
                              }`}
                            />
                          </button>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => handleViewDetails(restaurant)}
                              className="p-1.5 rounded text-blue-600 hover:bg-blue-50 transition-colors"
                              title="View Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleOpenReviewsModal(restaurant)}
                              className="p-1.5 rounded text-amber-600 hover:bg-amber-50 transition-colors"
                              title="View Customer Reviews & Ratings"
                            >
                              <Star className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleTogglePinRestaurant(restaurant)}
                              disabled={pinning}
                              className={`p-1.5 rounded transition-all ${
                                restaurant.isPinned
                                  ? "text-amber-600 bg-amber-50 hover:bg-amber-100 ring-1 ring-amber-300 shadow-sm"
                                  : "text-slate-400 hover:text-amber-600 hover:bg-amber-50"
                              }`}
                              title={
                                restaurant.isPinned
                                  ? `Pinned to top of ${restaurant.zone} - Click to unpin`
                                  : `Pin to top of ${restaurant.zone && restaurant.zone !== "N/A" ? restaurant.zone : "zone"}`
                              }
                            >
                              <Pin className={`w-4 h-4 ${restaurant.isPinned ? "fill-amber-500 text-amber-600" : ""}`} />
                            </button>
                            <button
                              onClick={() =>
                                navigate(
                                  `/admin/restaurants/${restaurant._id || restaurant.id}/edit`,
                                )
                              }
                              className="p-1.5 rounded text-indigo-600 hover:bg-indigo-50 transition-colors"
                              title="Edit Restaurant"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleSendEmail(restaurant)}
                              className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                              title="Send Email"
                              disabled={!getRestaurantEmail(restaurant)}
                            >
                              <Mail className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleBanRestaurant(restaurant)}
                              className={`p-1.5 rounded transition-colors ${
                                !restaurant.status
                                  ? "text-green-600 hover:bg-green-50"
                                  : "text-red-600 hover:bg-red-50"
                              }`}
                              title={!restaurant.status ? "Unban Restaurant" : "Ban Restaurant"}
                            >
                              <ShieldX className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteRestaurant(restaurant)}
                              className="p-1.5 rounded text-red-600 hover:bg-red-50 transition-colors"
                              title="Delete Restaurant"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination Controls */}
          {filteredRestaurants.length > 0 && totalPages > 1 && (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                {/* Page Info */}
                <div className="text-sm text-slate-600">
                  Showing {(currentPage - 1) * ITEMS_PER_PAGE + 1} to{" "}
                  {Math.min(currentPage * ITEMS_PER_PAGE, filteredRestaurants.length)} of{" "}
                  {filteredRestaurants.length} restaurants
                </div>

                {/* Pagination Buttons */}
                <div className="flex items-center gap-2">
                  {/* Previous Button */}
                  <button
                    onClick={() => handlePageChange(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Previous
                  </button>

                  {/* Page Numbers */}
                  <div className="flex items-center gap-1">
                    {getPageNumbers().map((pageNum) => (
                      <button
                        key={pageNum}
                        onClick={() => handlePageChange(pageNum)}
                        className={`min-w-[40px] px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                          currentPage === pageNum
                            ? "bg-blue-600 hover:bg-blue-700 text-white"
                            : "border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                        }`}
                      >
                        {pageNum}
                      </button>
                    ))}
                  </div>

                  {/* Next Button */}
                  <button
                    onClick={() => handlePageChange(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="px-3 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Restaurant Details Modal */}
      {selectedRestaurant && (
        <div className="fixed inset-0 bg-slate-900/30 z-50 flex items-center justify-center p-4" onClick={closeDetailsModal}>
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto" style={{ backgroundColor: "#fff" }} onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="sticky top-0 bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between">
              <h2 className="text-2xl font-bold text-slate-900">Restaurant Details</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => selectedRestaurant && handleViewDetails(selectedRestaurant)}
                  disabled={loadingDetails}
                  className="p-2 rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-50"
                  title="Refresh details"
                >
                  <RefreshCw className={`w-5 h-5 text-slate-600 ${loadingDetails ? "animate-spin" : ""}`} />
                </button>
                <button
                  onClick={closeDetailsModal}
                  className="p-2 rounded-lg hover:bg-slate-100 transition-colors"
                >
                  <X className="w-5 h-5 text-slate-600" />
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="p-6">
              {loadingDetails && (
                <div className="flex items-center justify-center py-20">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
                  <span className="ml-3 text-slate-600">Loading details...</span>
                </div>
              )}
              {!loadingDetails && (restaurantDetails || selectedRestaurant) && (
                <div className="space-y-6">
                  {/* Restaurant Basic Info */}
                  <div className="flex items-start gap-6 pb-6 border-b border-slate-200">
                    <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 flex-shrink-0">
                      <img
                        src={restaurantDetails?.profileImage?.url || restaurantDetails?.logo || selectedRestaurant?.logo || selectedRestaurant?.originalData?.profileImage?.url || "https://via.placeholder.com/96"}
                        alt={restaurantDetails?.name || selectedRestaurant?.name || "Restaurant"}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.target.src = "https://via.placeholder.com/96"
                        }}
                      />
                    </div>
                    <div className="flex-1">
                      <h3 className="text-2xl font-bold text-slate-900 mb-2">
                        {restaurantDetails?.onboarding?.step1?.restaurantName ||
                          restaurantDetails?.name ||
                          selectedRestaurant?.name ||
                          "N/A"}
                      </h3>
                      <div className="flex items-center gap-4 flex-wrap">
                        {(restaurantDetails?.ratings?.average || selectedRestaurant?.originalData?.ratings?.average) && (
                          <div className="flex items-center gap-1">
                            <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                            <span className="text-sm font-medium text-slate-700">
                              {(restaurantDetails?.ratings?.average || selectedRestaurant?.originalData?.ratings?.average || 0).toFixed(1)} ({(restaurantDetails?.ratings?.count || selectedRestaurant?.originalData?.ratings?.count || 0)} reviews)
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-1 text-slate-600">
                          <Building2 className="w-4 h-4" />
                          <span className="text-sm">{formatRestaurantId(restaurantDetails?.restaurantId || restaurantDetails?._id || selectedRestaurant?.id || selectedRestaurant?._id)}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Owner Information */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Owner Information</h4>
                      <div className="space-y-3">
                        <div className="flex items-center gap-3">
                          <User className="w-5 h-5 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Owner Name</p>
                            <p className="text-sm font-medium text-slate-900">
                              {/* Prefer onboarding step1 ownerName, then current ownerName */}
                              {restaurantDetails?.onboarding?.step1?.ownerName ||
                                restaurantDetails?.ownerName ||
                                selectedRestaurant?.ownerName ||
                                selectedRestaurant?.originalData?.ownerName ||
                                "N/A"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <Phone className="w-5 h-5 text-slate-400" />
                          <div>
                            <p className="text-xs text-slate-500">Phone</p>
                            <p className="text-sm font-medium text-slate-900">
                              {restaurantDetails?.ownerPhone || restaurantDetails?.phone || selectedRestaurant?.ownerPhone || selectedRestaurant?.originalData?.ownerPhone || selectedRestaurant?.originalData?.phone || "N/A"}
                            </p>
                          </div>
                        </div>
                        {(restaurantDetails?.ownerEmail ||
                          restaurantDetails?.onboarding?.step1?.ownerEmail ||
                          selectedRestaurant?.originalData?.ownerEmail) && (
                          <div className="flex items-center gap-3">
                            <Mail className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Email</p>
                              <p className="text-sm font-medium text-slate-900">
                                {/* Prefer onboarding ownerEmail if it's a real email (not auto-generated phone-based) */}
                                {restaurantDetails?.onboarding?.step1?.ownerEmail ||
                                  restaurantDetails?.ownerEmail ||
                                  selectedRestaurant?.originalData?.ownerEmail ||
                                  ""}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Location & Contact */}
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Location & Contact</h4>
                      <div className="space-y-3">
                        {restaurantDetails?.location && (
                          <div className="flex items-start gap-3">
                            <MapPin className="w-5 h-5 text-slate-400 mt-0.5" />
                            <div className="flex-1">
                              <div className="flex items-center justify-between mb-1">
                                <p className="text-xs text-slate-500">Address</p>
                              </div>
                              {editingZone && editingZone.restaurantId === (restaurantDetails._id || selectedRestaurant._id || selectedRestaurant.id) ? (
                                <div className="flex items-center gap-2">
                                  <select
                                    value={zoneInput}
                                    onChange={(e) => setZoneInput(e.target.value)}
                                    className="flex-1 px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    disabled={updatingZone}
                                  >
                                    <option value="">Select Zone</option>
                                    {zones.map((zone) => (
                                      <option key={zone._id || zone.id} value={zone.name || zone.zoneName}>
                                        {zone.name || zone.zoneName}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    value={zoneInput}
                                    onChange={(e) => setZoneInput(e.target.value)}
                                    placeholder="Or enter custom zone"
                                    className="flex-1 px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                                    disabled={updatingZone}
                                  />
                                  <button
                                    onClick={handleUpdateZone}
                                    disabled={updatingZone || !zoneInput.trim()}
                                    className="p-1.5 text-green-600 hover:text-green-700 hover:bg-green-50 rounded transition-colors disabled:opacity-50"
                                    title="Save Zone"
                                  >
                                    {updatingZone ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <Check className="w-4 h-4" />
                                    )}
                                  </button>
                                  <button
                                    onClick={cancelEditZone}
                                    disabled={updatingZone}
                                    className="p-1.5 text-red-600 hover:text-red-700 hover:bg-red-50 rounded transition-colors disabled:opacity-50"
                                    title="Cancel"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <p className="text-sm font-medium text-slate-900">
                                  {(() => {
                                    const loc =
                                      restaurantDetails?.location ||
                                      restaurantDetails?.onboarding?.step1?.location ||
                                      selectedRestaurant?.originalData?.location ||
                                      selectedRestaurant?.originalData?.onboarding?.step1?.location ||
                                      null

                                    const formatted =
                                      (typeof loc?.formattedAddress === "string" && loc.formattedAddress.trim()) ||
                                      (typeof loc?.address === "string" && loc.address.trim()) ||
                                      ""

                                    if (formatted) return formatted

                                    const parts = []
                                    if (loc?.addressLine1) parts.push(loc.addressLine1)
                                    if (loc?.addressLine2) parts.push(loc.addressLine2)
                                    if (loc?.area) parts.push(loc.area)
                                    if (loc?.city) parts.push(loc.city)
                                    if (loc?.state) parts.push(loc.state)
                                    const joined = parts.filter(Boolean).join(", ")
                                    if (joined) return joined

                                    const zoneFallback =
                                      restaurantDetails?.location?.area ||
                                      restaurantDetails?.location?.city ||
                                      selectedRestaurant?.zone ||
                                      ""
                                    return zoneFallback || "N/A"
                                  })()}
                                </p>
                              )}
                              {restaurantDetails.location.area && (
                                <p className="text-xs text-slate-500 mt-1">
                                  Zone: <span className="font-medium">{restaurantDetails.location.area}</span>
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.primaryContactNumber && (
                          <div className="flex items-center gap-3">
                            <Phone className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Primary Contact</p>
                              <p className="text-sm font-medium text-slate-900">{restaurantDetails.primaryContactNumber}</p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.email && (
                          <div className="flex items-center gap-3">
                            <Mail className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Restaurant Email</p>
                              <p className="text-sm font-medium text-slate-900">{restaurantDetails.email}</p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Cuisine & Timings */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Cuisine & Details</h4>
                      <div className="space-y-3">
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Cuisines</p>
                          <div className="flex flex-wrap gap-2">
                            {(() => {
                              const arr =
                                (Array.isArray(restaurantDetails?.cuisines) && restaurantDetails.cuisines.length > 0
                                  ? restaurantDetails.cuisines
                                  : null) ||
                                (Array.isArray(restaurantDetails?.onboarding?.step2?.cuisines) && restaurantDetails.onboarding.step2.cuisines.length > 0
                                  ? restaurantDetails.onboarding.step2.cuisines
                                  : null) ||
                                (Array.isArray(selectedRestaurant?.originalData?.cuisines) && selectedRestaurant.originalData.cuisines.length > 0
                                  ? selectedRestaurant.originalData.cuisines
                                  : null) ||
                                (Array.isArray(selectedRestaurant?.originalData?.onboarding?.step2?.cuisines) && selectedRestaurant.originalData.onboarding.step2.cuisines.length > 0
                                  ? selectedRestaurant.originalData.onboarding.step2.cuisines
                                  : null) ||
                                null

                              if (arr) {
                                return arr.map((cuisine, idx) => (
                                  <span key={idx} className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-medium">
                                    {cuisine}
                                  </span>
                                ))
                              }
                              return (
                                <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-medium">
                                  {restaurantDetails?.cuisine || selectedRestaurant.cuisine || "N/A"}
                                </span>
                              )
                            })()}
                          </div>
                        </div>
                        {restaurantDetails?.offer && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Current Offer</p>
                            <p className="text-sm font-medium text-green-600">{restaurantDetails.offer}</p>
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Timings & Status</h4>
                      <div className="space-y-3">
                        {restaurantDetails?.deliveryTimings && (
                          <div className="flex items-center gap-3">
                            <Clock className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500">Delivery Timings</p>
                              <p className="text-sm font-medium text-slate-900">
                                {restaurantDetails.deliveryTimings.openingTime
                                  ? formatTime12Hour(restaurantDetails.deliveryTimings.openingTime)
                                  : "N/A"}{" "}
                                -{" "}
                                {restaurantDetails.deliveryTimings.closingTime
                                  ? formatTime12Hour(restaurantDetails.deliveryTimings.closingTime)
                                  : "N/A"}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails?.estimatedDeliveryTime && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Estimated Delivery Time</p>
                            <p className="text-sm font-medium text-slate-900">{restaurantDetails.estimatedDeliveryTime}</p>
                          </div>
                        )}
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Status</p>
                          <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${
                            (restaurantDetails?.isActive !== false) ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                          }`}>
                            {(restaurantDetails?.isActive !== false) ? "Active" : "Inactive"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Registration Information */}
                  {(restaurantDetails?.createdAt || restaurantDetails?.updatedAt) && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Information</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.createdAt && (
                          <div className="flex items-center gap-3">
                            <Calendar className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Registration Date & Time</p>
                              <p className="font-medium text-slate-900">
                                {new Date(restaurantDetails.createdAt).toLocaleString('en-IN', {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.updatedAt && (
                          <div className="flex items-center gap-3">
                            <Calendar className="w-5 h-5 text-slate-400" />
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Last Updated</p>
                              <p className="font-medium text-slate-900">
                                {new Date(restaurantDetails.updatedAt).toLocaleString('en-IN', {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.restaurantId && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant ID</p>
                            <p className="font-medium text-slate-900">{formatRestaurantId(restaurantDetails.restaurantId)}</p>
                          </div>
                        )}
                        {restaurantDetails.slug && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Slug</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.slug}</p>
                          </div>
                        )}
                        {restaurantDetails.phoneVerified !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Phone Verified</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.phoneVerified ? "Yes" : "No"}</p>
                          </div>
                        )}
                        {restaurantDetails.signupMethod && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Signup Method</p>
                            <p className="font-medium text-slate-900 capitalize">{restaurantDetails.signupMethod}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 1 Details */}
                  {restaurantDetails?.onboarding?.step1 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 1 Details</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.onboarding.step1.restaurantName && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant Name (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.restaurantName}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerName && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Name (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.ownerName}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerEmail && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Email (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.ownerEmail}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.ownerPhone && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Owner Phone (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.ownerPhone}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.primaryContactNumber && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Primary Contact (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step1.primaryContactNumber}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step1.location && (
                          <div className="md:col-span-2">
                            <p className="text-xs text-slate-500 mb-1">Location (at registration)</p>
                            <p className="font-medium text-slate-900">
                              {restaurantDetails.onboarding.step1.location.addressLine1 || ""}
                              {restaurantDetails.onboarding.step1.location.addressLine2 && `, ${restaurantDetails.onboarding.step1.location.addressLine2}`}
                              {restaurantDetails.onboarding.step1.location.area && `, ${restaurantDetails.onboarding.step1.location.area}`}
                              {restaurantDetails.onboarding.step1.location.city && `, ${restaurantDetails.onboarding.step1.location.city}`}
                              {restaurantDetails.onboarding.step1.location.landmark && `, ${restaurantDetails.onboarding.step1.location.landmark}`}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 2 Details */}
                  {restaurantDetails?.onboarding?.step2 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 2 Details</h4>
                      <div className="space-y-4">
                        {restaurantDetails.onboarding.step2.cuisines && Array.isArray(restaurantDetails.onboarding.step2.cuisines) && restaurantDetails.onboarding.step2.cuisines.length > 0 && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Cuisines (at registration)</p>
                            <div className="flex flex-wrap gap-2">
                              {restaurantDetails.onboarding.step2.cuisines.map((cuisine, idx) => (
                                <span key={idx} className="px-3 py-1 bg-purple-100 text-purple-700 rounded-full text-sm font-medium">
                                  {cuisine}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.deliveryTimings && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Opening Time (at registration)</p>
                              <p className="font-medium text-slate-900">
                                {restaurantDetails.onboarding.step2.deliveryTimings.openingTime
                                  ? formatTime12Hour(restaurantDetails.onboarding.step2.deliveryTimings.openingTime)
                                  : "N/A"}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500 mb-1">Closing Time (at registration)</p>
                              <p className="font-medium text-slate-900">
                                {restaurantDetails.onboarding.step2.deliveryTimings.closingTime
                                  ? formatTime12Hour(restaurantDetails.onboarding.step2.deliveryTimings.closingTime)
                                  : "N/A"}
                              </p>
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.openDays && Array.isArray(restaurantDetails.onboarding.step2.openDays) && restaurantDetails.onboarding.step2.openDays.length > 0 && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Open Days (at registration)</p>
                            <div className="flex flex-wrap gap-2">
                              {restaurantDetails.onboarding.step2.openDays.map((day, idx) => (
                                <span key={idx} className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full text-sm font-medium capitalize">
                                  {day}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step2.profileImageUrl?.url && (
                          <div>
                            <p className="text-xs text-slate-500 mb-2">Profile Image (at registration)</p>
                            <a
                              href={restaurantDetails.onboarding.step2.profileImageUrl.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block"
                            >
                              <img
                                src={restaurantDetails.onboarding.step2.profileImageUrl.url}
                                alt="Profile"
                                className="w-32 h-32 rounded-lg object-cover border border-slate-200 hover:border-blue-500 transition-colors"
                                onError={(e) => {
                                  e.target.src = "https://via.placeholder.com/128"
                                }}
                              />
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Registration Documents - Step 3: PAN, GST, FSSAI, Bank */}
                  {restaurantDetails?.onboarding?.step3 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 3 - Documents (PAN/GST/FSSAI/Bank)</h4>
                      <div className="space-y-6">
                        {/* PAN Details */}
                        {restaurantDetails.onboarding.step3.pan && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              PAN Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.pan.panNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">PAN Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.pan.panNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.pan.nameOnPan && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Name on PAN</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.pan.nameOnPan}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.pan.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">PAN Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.pan.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View PAN Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* GST Details */}
                        {restaurantDetails.onboarding.step3.gst && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              GST Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              <div>
                                <p className="text-xs text-slate-500 mb-1">GST Registered</p>
                                <p className="font-medium text-slate-900">
                                  {restaurantDetails.onboarding.step3.gst.isRegistered ? "Yes" : "No"}
                                </p>
                              </div>
                              {restaurantDetails.onboarding.step3.gst.gstNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">GST Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.gstNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.legalName && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Legal Name</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.legalName}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.address && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">GST Address</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.gst.address}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.gst.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">GST Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.gst.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View GST Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* FSSAI Details */}
                        {restaurantDetails.onboarding.step3.fssai && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <FileText className="w-4 h-4" />
                              FSSAI Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.fssai.registrationNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">FSSAI Registration Number</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.fssai.registrationNumber}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.fssai.expiryDate && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">FSSAI Expiry Date</p>
                                  <p className="font-medium text-slate-900">
                                    {new Date(restaurantDetails.onboarding.step3.fssai.expiryDate).toLocaleDateString('en-IN', {
                                      year: 'numeric',
                                      month: 'long',
                                      day: 'numeric'
                                    })}
                                  </p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.fssai.image?.url && (
                                <div className="md:col-span-2">
                                  <p className="text-xs text-slate-500 mb-2">FSSAI Document</p>
                                  <a
                                    href={restaurantDetails.onboarding.step3.fssai.image.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
                                  >
                                    <ImageIcon className="w-4 h-4" />
                                    <span>View FSSAI Document</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Bank Details */}
                        {restaurantDetails.onboarding.step3.bank && (
                          <div className="bg-slate-50 rounded-lg p-4">
                            <h5 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                              <CreditCard className="w-4 h-4" />
                              Bank Details
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                              {restaurantDetails.onboarding.step3.bank.accountNumber && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Number</p>
                                  <p className="font-medium text-slate-900">
                                    {restaurantDetails.onboarding.step3.bank.accountNumber}
                                  </p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.ifscCode && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">IFSC Code</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.bank.ifscCode}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.accountHolderName && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Holder Name</p>
                                  <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step3.bank.accountHolderName}</p>
                                </div>
                              )}
                              {restaurantDetails.onboarding.step3.bank.accountType && (
                                <div>
                                  <p className="text-xs text-slate-500 mb-1">Account Type</p>
                                  <p className="font-medium text-slate-900 capitalize">{restaurantDetails.onboarding.step3.bank.accountType}</p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Onboarding Step 4 Details */}
                  {restaurantDetails?.onboarding?.step4 && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Registration Step 4 Details</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {restaurantDetails.onboarding.step4.estimatedDeliveryTime && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Estimated Delivery Time (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.estimatedDeliveryTime}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.distance && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Distance (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.distance}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.featuredDish && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Featured Dish (at registration)</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.step4.featuredDish}</p>
                          </div>
                        )}
                        {restaurantDetails.onboarding.step4.offer && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Offer (at registration)</p>
                            <p className="font-medium text-green-600">{restaurantDetails.onboarding.step4.offer}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Additional Information */}
                  {(restaurantDetails?.slug || restaurantDetails?.restaurantId || restaurantDetails?.phoneVerified !== undefined || restaurantDetails?.signupMethod) && (
                    <div className="pt-6 border-t border-slate-200">
                      <h4 className="text-lg font-semibold text-slate-900 mb-4">Additional Information</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        {(restaurantDetails?.slug || restaurantDetails?.name) && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Slug</p>
                            <p className="font-medium text-slate-900">
                              {restaurantDetails.slug || (restaurantDetails.name || "").toLowerCase().replace(/\s+/g, "-")}
                            </p>
                          </div>
                        )}
                        {restaurantDetails?.restaurantId && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Restaurant ID</p>
                            <p className="font-medium text-slate-900">{formatRestaurantId(restaurantDetails.restaurantId)}</p>
                          </div>
                        )}
                        {restaurantDetails?.phoneVerified !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Phone Verified</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.phoneVerified ? "Yes" : "No"}</p>
                          </div>
                        )}
                        {restaurantDetails?.signupMethod && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Signup Method</p>
                            <p className="font-medium text-slate-900 capitalize">{restaurantDetails.signupMethod}</p>
                          </div>
                        )}
                        {restaurantDetails?.onboarding?.completedSteps !== undefined && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Onboarding Steps Completed</p>
                            <p className="font-medium text-slate-900">{restaurantDetails.onboarding.completedSteps} / 4</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {!loadingDetails && !restaurantDetails && !selectedRestaurant && (
                <div className="flex flex-col items-center justify-center py-20">
                  <p className="text-lg font-semibold text-slate-700 mb-2">No Details Available</p>
                  <p className="text-sm text-slate-500">Unable to load restaurant details</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ban/Unban Confirmation Dialog */}
      {banConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={cancelBanRestaurant}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                  banConfirmDialog.action === 'ban' ? 'bg-red-100' : 'bg-green-100'
                }`}>
                  <AlertTriangle className={`w-6 h-6 ${
                    banConfirmDialog.action === 'ban' ? 'text-red-600' : 'text-green-600'
                  }`} />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {banConfirmDialog.action === 'ban' ? 'Ban Restaurant' : 'Unban Restaurant'}
                  </h3>
                  <p className="text-sm text-slate-600">
                    {banConfirmDialog.restaurant.name}
                  </p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-6">
                {banConfirmDialog.action === 'ban' 
                  ? 'Are you sure you want to ban this restaurant? They will not be able to receive orders or access their account.'
                  : 'Are you sure you want to unban this restaurant? They will be able to receive orders and access their account again.'
                }
              </p>

              <div className="flex items-center gap-3">
                <button
                  onClick={cancelBanRestaurant}
                  disabled={banning}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmBanRestaurant}
                  disabled={banning}
                  className={`flex-1 px-4 py-2.5 text-sm font-medium rounded-lg text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    banConfirmDialog.action === 'ban'
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-green-600 hover:bg-green-700'
                  }`}
                >
                  {banning ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {banConfirmDialog.action === 'ban' ? 'Banning...' : 'Unbanning...'}
                    </span>
                  ) : (
                    banConfirmDialog.action === 'ban' ? 'Ban Restaurant' : 'Unban Restaurant'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pin Replace Confirmation Dialog */}
      {pinConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={() => setPinConfirmDialog(null)}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center">
                  <Pin className="w-6 h-6 text-amber-600 fill-amber-500" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Replace Pinned Restaurant?</h3>
                  <p className="text-sm text-slate-600">
                    Zone: {pinConfirmDialog.targetZone?.name || pinConfirmDialog.restaurant?.zone}
                  </p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-3">
                This zone already has a restaurant pinned to the top:
              </p>

              <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 mb-4 text-sm font-medium text-amber-900 flex items-center gap-2">
                <Pin className="w-4 h-4 fill-amber-600 text-amber-600 shrink-0" />
                <span>Currently Pinned: <strong>{pinConfirmDialog.currentPinnedRestaurant?.name}</strong></span>
              </div>

              <p className="text-sm text-slate-600 mb-6">
                Pinning <strong>{pinConfirmDialog.restaurant?.name}</strong> will unpin the current restaurant. Only <strong>1 restaurant</strong> can be pinned per zone.
              </p>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setPinConfirmDialog(null)}
                  disabled={pinning}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleTogglePinRestaurant(pinConfirmDialog.restaurant, true)}
                  disabled={pinning}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {pinning && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Replace & Pin</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4" onClick={cancelDeleteRestaurant}>
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center">
                  <Trash2 className="w-6 h-6 text-red-600" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900">Delete Restaurant</h3>
                  <p className="text-sm text-slate-600">
                    {deleteConfirmDialog.restaurant.name}
                  </p>
                </div>
              </div>
              
              <p className="text-sm text-slate-700 mb-4">
                Are you sure you want to delete this restaurant? This action cannot be undone and will permanently remove all restaurant data, including orders, menu items, and settings.
              </p>

              <div className="mb-6">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Enter confirmation code <span className="font-bold text-red-600">741474</span> to delete:
                </label>
                <input
                  type="text"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter 741474"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={cancelDeleteRestaurant}
                  disabled={deleting}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={confirmDeleteRestaurant}
                  disabled={deleting || deletePassword !== "741474"}
                  className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {deleting ? (
                    <span className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Deleting...
                    </span>
                  ) : (
                    "Delete Restaurant"
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Send Mail Modal */}
      {/* Set Commission Dialog */}
      <Dialog open={!!commissionDialog} onOpenChange={(open) => !open && setCommissionDialog(null)}>
        <DialogContent className="w-[92vw] max-w-md p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900">Set Commission</DialogTitle>
            <DialogDescription className="text-xs md:text-sm text-slate-600">
              {commissionDialog?.restaurant?.name}
            </DialogDescription>
          </DialogHeader>
          {commissionDialog && (() => {
            const pct = parseFloat(commissionDialog.value) || 0
            return (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Admin commission (%)</label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={commissionDialog.value}
                    onChange={(e) => setCommissionDialog((d) => ({ ...d, value: e.target.value }))}
                    placeholder="e.g. 20"
                  />
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
                  <p>Added on top of the restaurant's price. Example for a ₹100 item:</p>
                  <p>Restaurant earns <span className="font-semibold text-slate-900">₹100</span> · Customer sees <span className="font-semibold text-slate-900">₹{Math.round(100 * (1 + pct / 100))}</span> · Admin earns <span className="font-semibold text-slate-900">₹{Math.round(100 * (1 + pct / 100)) - 100}</span> + GST/platform fee</p>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setCommissionDialog(null)} disabled={savingCommission}>Cancel</Button>
                  <Button onClick={handleSaveCommission} disabled={savingCommission} className="bg-blue-600 hover:bg-blue-700 text-white">
                    {savingCommission && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                    Save
                  </Button>
                </div>
              </div>
            )
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={sendMailOpen} onOpenChange={(open) => !open && closeSendMail()}>
        <DialogContent className="w-[92vw] max-w-lg p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-lg md:text-xl font-bold text-slate-900">
              Send Email
            </DialogTitle>
            <DialogDescription className="text-xs md:text-sm text-slate-600">
              To: <span className="font-medium text-slate-800">{getRestaurantEmail(mailRestaurant) || "N/A"}</span>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-slate-700">Subject</label>
              <Input
                value={mailSubject}
                onChange={(e) => setMailSubject(e.target.value)}
                placeholder="Enter subject"
                disabled={sendingMail}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-slate-700">Message</label>
              <Textarea
                value={mailMessage}
                onChange={(e) => setMailMessage(e.target.value)}
                placeholder="Write your message..."
                rows={8}
                className="w-full min-h-[180px] resize-none border border-slate-300 rounded-lg bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                disabled={sendingMail}
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="outline" type="button" onClick={closeSendMail} disabled={sendingMail}>
                Cancel
              </Button>
              <Button type="button" onClick={submitSendMail} disabled={sendingMail}>
                {sendingMail ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending...
                  </span>
                ) : (
                  "Send"
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Restaurant Customer Reviews Modal */}
      {reviewsModalOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4"
          onClick={closeReviewsModal}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200"
            style={{ backgroundColor: "#ffffff" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 sm:px-6 py-4 flex items-center justify-between z-10">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl overflow-hidden bg-slate-100 flex-shrink-0 border border-slate-200 shadow-2xs flex items-center justify-center">
                  <img
                    src={reviewsRestaurant?.logo || "https://via.placeholder.com/44"}
                    alt={reviewsRestaurant?.name || "Restaurant"}
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      e.target.style.display = "none"
                      e.target.nextSibling.style.display = "flex"
                    }}
                  />
                  <span
                    style={{ display: "none" }}
                    className="w-full h-full items-center justify-center text-base font-bold text-slate-500 bg-slate-100"
                  >
                    {(reviewsRestaurant?.name || "R").charAt(0).toUpperCase()}
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate">
                      {reviewsRestaurant?.name || "Restaurant Reviews"}
                    </h2>
                    <span className="text-xs font-semibold px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md border border-slate-200">
                      ID #{formatRestaurantId(reviewsRestaurant?.originalData?.restaurantId || reviewsRestaurant?.originalData?._id || reviewsRestaurant?._id || reviewsRestaurant?.id)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                    <span>{reviewsRestaurant?.zone && reviewsRestaurant.zone !== "N/A" ? reviewsRestaurant.zone : "Zone: N/A"}</span>
                    <span>•</span>
                    <span>{reviewsRestaurant?.cuisine || "Cuisine"}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  onClick={() => fetchRestaurantReviews(reviewsRestaurant, { page: reviewPage, rating: reviewStarFilter, sortOrder: reviewSortOrder })}
                  disabled={reviewsLoading}
                  className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors disabled:opacity-50"
                  title="Refresh reviews"
                >
                  <RefreshCw className={`w-4 h-4 ${reviewsLoading ? "animate-spin text-blue-600" : ""}`} />
                </button>
                <button
                  onClick={closeReviewsModal}
                  className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors"
                  title="Close modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body - Scrollable */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {/* Rating Overview Summary Banner */}
              <div className="bg-gradient-to-br from-amber-50/70 via-slate-50 to-orange-50/40 rounded-xl p-5 border border-amber-200/70 shadow-2xs">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                  {/* Left: Big Score & Stars */}
                  <div className="sm:col-span-5 flex flex-col items-center sm:items-start text-center sm:text-left sm:border-r sm:border-slate-200 sm:pr-4">
                    <div className="flex items-center justify-between w-full mb-1">
                      <span className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                        Overall Rating
                      </span>
                      {!isEditingOverallRating && (
                        <button
                          type="button"
                          onClick={handleStartEditOverallRating}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 hover:bg-blue-50 px-2 py-0.5 rounded transition-colors"
                          title="Edit restaurant overall rating"
                        >
                          <Edit className="w-3 h-3" /> Edit Rating
                        </button>
                      )}
                    </div>

                    {isEditingOverallRating ? (
                      <div className="w-full bg-white p-3 rounded-lg border border-amber-300 shadow-2xs space-y-2.5 my-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-800">Edit Overall Rating</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[11px] font-medium text-slate-600 block mb-1">Rating (0 - 5.0)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="5"
                              value={overallRatingInput}
                              onChange={(e) => setOverallRatingInput(e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-medium text-slate-600 block mb-1">Total Reviews</label>
                            <input
                              type="number"
                              min="0"
                              value={overallTotalRatingsInput}
                              onChange={(e) => setOverallTotalRatingsInput(e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={handleCancelEditOverallRating}
                            disabled={savingOverallRating}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveOverallRating}
                            disabled={savingOverallRating}
                            className="px-3 py-1 text-xs font-semibold rounded bg-amber-500 hover:bg-amber-600 text-white transition-colors flex items-center gap-1 shadow-2xs"
                          >
                            {savingOverallRating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-baseline gap-2">
                          <span className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight">
                            {reviewsStats.averageRating > 0 ? Number(reviewsStats.averageRating).toFixed(1) : "0.0"}
                          </span>
                          <span className="text-base font-semibold text-slate-400">/ 5.0</span>
                        </div>
                        <div className="flex items-center gap-1 my-1.5">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-5 h-5 ${
                                star <= Math.round(reviewsStats.averageRating || 0)
                                  ? "fill-amber-400 text-amber-400"
                                  : "fill-slate-200 text-slate-200"
                              }`}
                            />
                          ))}
                        </div>
                        <p className="text-xs text-slate-600 font-medium">
                          Based on <strong className="text-slate-900">{reviewsStats.totalReviews || 0}</strong> verified customer {(reviewsStats.totalReviews || 0) === 1 ? "review" : "reviews"}
                        </p>
                      </>
                    )}
                  </div>

                  {/* Right: Star Distribution Bars */}
                  <div className="sm:col-span-7 space-y-1.5">
                    {[5, 4, 3, 2, 1].map((star) => {
                      const count = reviewsStats.ratingDistribution?.[star] || 0
                      const total = reviewsStats.totalReviews || 1
                      const pct = Math.round((count / (reviewsStats.totalReviews || 1)) * 100)
                      const isSelected = reviewStarFilter === star

                      return (
                        <button
                          key={star}
                          type="button"
                          onClick={() => handleFilterStar(star)}
                          className={`w-full flex items-center gap-2 text-xs py-1 px-2 rounded-md transition-colors ${
                            isSelected ? "bg-amber-100/80 font-bold" : "hover:bg-amber-100/40"
                          }`}
                          title={`Filter by ${star} star reviews (${count})`}
                        >
                          <span className="w-8 flex items-center gap-1 font-medium text-slate-700 flex-shrink-0">
                            {star} <Star className="w-3 h-3 fill-amber-400 text-amber-400 inline" />
                          </span>
                          <div className="flex-1 h-2 bg-slate-200/80 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-amber-400 to-amber-500 rounded-full transition-all duration-300"
                              style={{ width: `${reviewsStats.totalReviews ? pct : 0}%` }}
                            />
                          </div>
                          <span className="w-12 text-right font-medium text-slate-600 flex-shrink-0">
                            {count} ({reviewsStats.totalReviews ? pct : 0}%)
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* Filter & Sort Bar */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
                {/* Star Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500 mr-1 flex items-center gap-1">
                    <Filter className="w-3 h-3" /> Filter:
                  </span>
                  <button
                    onClick={() => handleFilterStar(null)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                      reviewStarFilter === null
                        ? "bg-slate-900 text-white shadow-2xs"
                        : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                    }`}
                  >
                    All ({reviewsStats.totalReviews || 0})
                  </button>
                  {[5, 4, 3, 2, 1].map((s) => {
                    const count = reviewsStats.ratingDistribution?.[s] || 0
                    return (
                      <button
                        key={s}
                        onClick={() => handleFilterStar(s)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all flex items-center gap-1 ${
                          reviewStarFilter === s
                            ? "bg-amber-500 text-white shadow-2xs font-semibold"
                            : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                        }`}
                      >
                        <span>{s}</span>
                        <Star className={`w-3 h-3 ${reviewStarFilter === s ? "fill-white text-white" : "fill-amber-400 text-amber-400"}`} />
                        <span className="text-[11px] opacity-80">({count})</span>
                      </button>
                    )
                  })}
                </div>

                {/* Sort Selector */}
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <span className="text-xs font-medium text-slate-500">Sort:</span>
                  <select
                    value={reviewSortOrder}
                    onChange={(e) => handleSortChange(e.target.value)}
                    className="text-xs border border-slate-300 rounded-lg px-2.5 py-1 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 font-medium cursor-pointer"
                  >
                    <option value="newest">Newest First</option>
                    <option value="oldest">Oldest First</option>
                    <option value="highest">Highest Rating</option>
                    <option value="lowest">Lowest Rating</option>
                  </select>
                </div>
              </div>

              {/* Reviews List / Loading / Error / Empty States */}
              {reviewsLoading ? (
                <div className="flex flex-col items-center justify-center py-16 text-slate-500">
                  <Loader2 className="w-8 h-8 animate-spin text-amber-500 mb-3" />
                  <p className="text-sm font-medium">Loading customer reviews...</p>
                </div>
              ) : reviewsError ? (
                <div className="flex flex-col items-center justify-center py-12 text-center p-4 bg-red-50 rounded-xl border border-red-200">
                  <AlertTriangle className="w-8 h-8 text-red-500 mb-2" />
                  <p className="text-sm font-semibold text-red-700">{reviewsError}</p>
                  <button
                    onClick={() => fetchRestaurantReviews(reviewsRestaurant, { page: reviewPage, rating: reviewStarFilter, sortOrder: reviewSortOrder })}
                    className="mt-3 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    Try Again
                  </button>
                </div>
              ) : reviewsList.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="w-16 h-16 rounded-full bg-amber-50 border border-amber-200/60 flex items-center justify-center mb-3">
                    <MessageSquare className="w-8 h-8 text-amber-400" />
                  </div>
                  <h3 className="text-base font-bold text-slate-800 mb-1">
                    {reviewStarFilter ? `No ${reviewStarFilter}-Star Reviews Found` : "No Customer Reviews Yet"}
                  </h3>
                  <p className="text-xs text-slate-500 max-w-sm">
                    {reviewStarFilter
                      ? `No customers have left a ${reviewStarFilter}-star review for this restaurant yet.`
                      : "This restaurant hasn't received any order reviews or feedback from users yet."}
                  </p>
                  {reviewStarFilter !== null && (
                    <button
                      onClick={() => handleFilterStar(null)}
                      className="mt-3 text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline"
                    >
                      Clear star filter & view all
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {reviewsList.map((review, rIdx) => {
                    const reviewKey = review.orderId || review.orderMongoId || rIdx
                    const isEditingThis = editingReview && editingReview.orderId === (review.orderId || review.orderMongoId)
                    const isDeletingThis = deletingReviewId === (review.orderId || review.orderMongoId)
                    const customerName = review.customer?.name || "Verified Customer"
                    const customerPhone = review.customer?.phone
                    const customerEmail = review.customer?.email
                    const ratingScore = Number(review.rating || 0)
                    const commentText = review.comment?.trim()

                    if (isEditingThis) {
                      return (
                        <div
                          key={reviewKey}
                          className="bg-amber-50/40 rounded-xl border-2 border-amber-400 p-4 sm:p-5 transition-all shadow-sm space-y-4"
                        >
                          <div className="flex items-center justify-between border-b border-amber-200/80 pb-2.5">
                            <span className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                              <Edit className="w-3.5 h-3.5 text-amber-600" /> Edit Customer Review
                            </span>
                            {review.orderId && (
                              <span className="text-[11px] font-medium text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">
                                Order ID: #{review.orderId}
                              </span>
                            )}
                          </div>

                          {/* Star Rating Picker */}
                          <div>
                            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                              Customer Rating ({editingReview.rating} Stars)
                            </label>
                            <div className="flex items-center gap-2">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                  key={star}
                                  type="button"
                                  onClick={() => setEditingReview((prev) => ({ ...prev, rating: star }))}
                                  className="p-1 rounded hover:scale-110 transition-transform focus:outline-none"
                                  title={`Set to ${star} stars`}
                                >
                                  <Star
                                    className={`w-6 h-6 ${
                                      star <= editingReview.rating
                                        ? "fill-amber-400 text-amber-500"
                                        : "fill-slate-200 text-slate-300"
                                    }`}
                                  />
                                </button>
                              ))}
                              <span className="ml-2 text-xs font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                                {editingReview.rating}.0 / 5.0
                              </span>
                            </div>
                          </div>

                          {/* Customer Name */}
                          <div>
                            <label className="text-xs font-semibold text-slate-700 block mb-1">
                              Customer Name
                            </label>
                            <input
                              type="text"
                              value={editingReview.customerName}
                              onChange={(e) => setEditingReview((prev) => ({ ...prev, customerName: e.target.value }))}
                              placeholder="Enter customer name"
                              className="w-full px-3 py-1.5 text-xs sm:text-sm border border-slate-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 text-slate-800"
                            />
                          </div>

                          {/* Comment Textarea */}
                          <div>
                            <label className="text-xs font-semibold text-slate-700 block mb-1">
                              Review / Feedback Comment
                            </label>
                            <textarea
                              rows={3}
                              value={editingReview.comment}
                              onChange={(e) => setEditingReview((prev) => ({ ...prev, comment: e.target.value }))}
                              placeholder="Write customer feedback or review comment..."
                              className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 text-slate-800"
                            />
                          </div>

                          {/* Save & Cancel Buttons */}
                          <div className="flex items-center justify-end gap-2 pt-2 border-t border-amber-200/80">
                            <button
                              type="button"
                              onClick={handleCancelEditReview}
                              disabled={savingReview}
                              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveReview}
                              disabled={savingReview}
                              className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-600 text-white transition-colors flex items-center gap-1.5 shadow-2xs"
                            >
                              {savingReview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                              Save Changes
                            </button>
                          </div>
                        </div>
                      )
                    }

                    return (
                      <div
                        key={reviewKey}
                        className="bg-white rounded-xl border border-slate-200 hover:border-slate-300 p-4 sm:p-5 transition-all shadow-2xs"
                      >
                        {/* Customer Header */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-bold flex items-center justify-center text-sm shadow-2xs flex-shrink-0">
                              {customerName.charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-slate-900">
                                  {customerName}
                                </span>
                                <span className="text-[10px] font-semibold px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded-full border border-emerald-200">
                                  Verified Order
                                </span>
                              </div>
                              <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5 flex-wrap">
                                {customerPhone && (
                                  <span className="flex items-center gap-1">
                                    <Phone className="w-3 h-3 text-slate-400" />
                                    {customerPhone}
                                  </span>
                                )}
                                {customerEmail && (
                                  <span className="flex items-center gap-1">
                                    <Mail className="w-3 h-3 text-slate-400" />
                                    {customerEmail}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Right: Rating, Date & Admin Action Buttons */}
                          <div className="flex flex-col items-end flex-shrink-0">
                            <div className="flex items-center gap-2">
                              <div className="inline-flex items-center gap-1 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg text-xs font-bold text-amber-900 shadow-2xs">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                <span>{ratingScore.toFixed(1)}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditReview(review)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-600 text-slate-600 transition-colors"
                                  title="Edit review & rating"
                                >
                                  <Edit className="w-3 h-3" /> Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteReview(review)}
                                  disabled={isDeletingThis}
                                  className="p-1 text-xs rounded-md border border-slate-200 bg-slate-50 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 transition-colors disabled:opacity-50"
                                  title="Delete review"
                                >
                                  {isDeletingThis ? <Loader2 className="w-3 h-3 animate-spin text-red-500" /> : <Trash2 className="w-3 h-3" />}
                                </button>
                              </div>
                            </div>
                            <span className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {formatReviewDate(review.submittedAt || review.createdAt)}
                            </span>
                          </div>
                        </div>

                        {/* Order ID reference badge */}
                        {review.orderId && (
                          <div className="mt-2.5 flex items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                              Order ID: <span className="font-semibold text-slate-800">#{review.orderId}</span>
                            </span>
                          </div>
                        )}

                        {/* Review Comment Bubble */}
                        {commentText ? (
                          <div className="mt-3 bg-slate-50/90 rounded-lg p-3 border border-slate-200/80 text-sm text-slate-800 leading-relaxed font-normal">
                            <p className="italic">"{commentText}"</p>
                          </div>
                        ) : (
                          <p className="mt-2.5 text-xs italic text-slate-400">
                            Customer rated {ratingScore} {ratingScore === 1 ? "star" : "stars"} without a written review.
                          </p>
                        )}

                        {/* Ordered Items List (if available) */}
                        {Array.isArray(review.items) && review.items.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-slate-100">
                            <p className="text-[11px] font-semibold text-slate-500 mb-1.5 flex items-center gap-1">
                              <Utensils className="w-3 h-3 text-slate-400" /> Ordered Items:
                            </p>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {review.items.map((item, iIdx) => (
                                <span
                                  key={iIdx}
                                  className="inline-flex items-center gap-1 text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-md border border-slate-200"
                                >
                                  <span className="font-medium">{item.name}</span>
                                  {item.quantity > 1 && (
                                    <span className="text-slate-500 font-semibold">x{item.quantity}</span>
                                  )}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer / Pagination */}
            <div className="sticky bottom-0 bg-slate-50 border-t border-slate-200 px-5 sm:px-6 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="text-xs text-slate-600">
                Total <span className="font-bold text-slate-900">{reviewsStats.totalReviews || 0}</span> reviews for this restaurant
              </div>

              {reviewTotalPages > 1 && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleReviewPageChange(reviewPage - 1)}
                    disabled={reviewPage <= 1 || reviewsLoading}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    Previous
                  </button>
                  <span className="text-xs font-medium text-slate-700 px-2">
                    Page {reviewPage} of {reviewTotalPages}
                  </span>
                  <button
                    onClick={() => handleReviewPageChange(reviewPage + 1)}
                    disabled={reviewPage >= reviewTotalPages || reviewsLoading}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    Next
                  </button>
                </div>
              )}

              <Button
                variant="outline"
                type="button"
                onClick={closeReviewsModal}
                className="text-xs h-8 px-4"
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
