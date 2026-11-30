import { useEffect, useRef } from "react"
import { useLocation, useNavigate } from "react-router-dom"

export default function UserPreventRedirect({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const hasPreventedRedirect = useRef(false)
  const initialPathRef = useRef(location.pathname)

  useEffect(() => {
    // Store initial pathname on mount
    if (!initialPathRef.current) {
      initialPathRef.current = location.pathname
    }

    // Generic last-route handling is done globally, so we avoid any extra navigation here.
    const nav = performance.getEntriesByType?.("navigation")?.[0]
    const isReload = nav?.type === "reload" || nav?.type === "navigate"
    
    if (isReload && !hasPreventedRedirect.current) {
      const currentPath = location.pathname
      if (currentPath === "/" || currentPath === "/user" || currentPath.startsWith("/user/restaurants")) {
        hasPreventedRedirect.current = true
      }
    }

    // Store last food screen path for optional restoration logic elsewhere
    const handleBeforeUnload = () => {
      const currentPath = window.location.pathname
      if (currentPath === "/" || currentPath === "/user") {
        sessionStorage.setItem("user_lastPath", currentPath)
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload)

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
    }
  }, [location.pathname, navigate])

  return children
}
