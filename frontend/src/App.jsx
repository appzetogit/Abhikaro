import { Routes, Route, Navigate, useLocation, useNavigate, Outlet } from "react-router-dom"
import ProtectedRoute from "@/components/ProtectedRoute"
import AuthRedirect from "@/components/AuthRedirect"
import NetworkStatusBanner from "@/components/NetworkStatusBanner"
import { NetworkStatusProvider } from "@/lib/context/NetworkStatusContext.jsx"

import { Suspense, lazy, useEffect, useState, useRef } from "react"
import Loader from "@/components/Loader"
import MetaPixel from "@/components/MetaPixel"
import { restoreModuleSession, isModuleAuthenticated, getModuleToken } from "@/lib/utils/auth.js"
import { registerFcmToken, registerNativeFcmToken } from "@/lib/fcmService.js"
import { API_ENDPOINTS } from "@/lib/api/config"

// Lazy Loading Components
const UserRouter = lazy(() => import("@/module/user/components/UserRouter"))
const HotelMenuLanding = lazy(() => import("@/module/user/pages/HotelMenuLanding"))
const PublicLegalPage = lazy(() => import("@/components/PublicLegalPage"))

// Hotel Router
const HotelRouter = lazy(() => import("@/module/hotel/components/HotelRouter"))

// Admin Module
const AdminRouter = lazy(() => import("@/module/admin/components/AdminRouter"))
const AdminLogin = lazy(() => import("@/module/admin/pages/auth/AdminLogin"))
const AdminSignup = lazy(() => import("@/module/admin/pages/auth/AdminSignup"))
const AdminForgotPassword = lazy(() => import("@/module/admin/pages/auth/AdminForgotPassword"))


function UserPathRedirect() {
  const location = useLocation()
  const newPath = location.pathname.replace(/^\/user/, "") || "/"
  return <Navigate to={newPath} replace />
}

function UserReloadHandler({ children, sessionRestored }) {
  const location = useLocation();
  const navigate = useNavigate();

  const hasRestored = useRef(false);
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  useEffect(() => {
    if (!sessionRestored || hasRestored.current) return;

    let timerId = null;

    try {
      const nav = performance.getEntriesByType?.("navigation")?.[0];
      const isReload = nav?.type === "reload" || nav?.type === "navigate";

      // Mark as restored regardless of whether we actually navigate, 
      // to prevent this effect from blocking future SPA navigations.
      hasRestored.current = true;

      if (!isReload) return;

      const currentPath = pathnameRef.current;
      const isUserPath =
        currentPath === "/" ||
        currentPath.startsWith("/cart") ||
        currentPath.startsWith("/thankyou") ||
        currentPath.startsWith("/thank-you") ||
        currentPath.startsWith("/orders") ||
        currentPath.startsWith("/profile") ||
        currentPath.startsWith("/offers") ||
        currentPath.startsWith("/wallet") ||
        currentPath.startsWith("/help") ||
        currentPath.startsWith("/notifications") ||
        currentPath.startsWith("/collections") ||
        currentPath.startsWith("/gift-card") ||
        currentPath.startsWith("/complaints");

      if (!isUserPath) return;

      const storedRoute = sessionStorage.getItem("user_lastRoute");
      const storedScroll = sessionStorage.getItem("user_lastScrollY");
      const fullCurrent =
        window.location.pathname + window.location.search + window.location.hash;

      const routeWithoutQuery = (storedRoute || "").split("?")[0];
      const isPublicProfileRoute =
        routeWithoutQuery.startsWith("/profile/contact-us") ||
        routeWithoutQuery.startsWith("/profile/about") ||
        routeWithoutQuery.startsWith("/profile/terms") ||
        routeWithoutQuery.startsWith("/profile/privacy") ||
        routeWithoutQuery.startsWith("/profile/refund") ||
        routeWithoutQuery.startsWith("/profile/shipping") ||
        routeWithoutQuery.startsWith("/profile/cancellation");

      const isProtectedUserRoute =
        (!isPublicProfileRoute && routeWithoutQuery.startsWith("/profile")) ||
        routeWithoutQuery.startsWith("/cart") ||
        routeWithoutQuery.startsWith("/thankyou") ||
        routeWithoutQuery.startsWith("/thank-you") ||
        routeWithoutQuery.startsWith("/orders") ||
        routeWithoutQuery.startsWith("/wallet") ||
        routeWithoutQuery.startsWith("/notifications") ||
        routeWithoutQuery.startsWith("/complaints");
      const isAuthenticatedUser = isModuleAuthenticated("user");

      // Do not restore protected routes for logged-out users on app open/reload.
      if (!isAuthenticatedUser && isProtectedUserRoute) {
        sessionStorage.removeItem("user_lastRoute");
        if (storedScroll) sessionStorage.removeItem("user_lastScrollY");
        return;
      }

      if (storedRoute && storedRoute !== fullCurrent) {
        navigate(storedRoute, { replace: true });
        timerId = setTimeout(() => {
          const scrollY = storedScroll ? Number(storedScroll) || 0 : 0;
          window.scrollTo(0, scrollY);
        }, 100);
      } else if (storedScroll) {
        const scrollY = Number(storedScroll) || 0;
        window.scrollTo(0, scrollY);
      }
    } catch {
      // ignore errors
    }

    return () => {
      if (timerId) clearTimeout(timerId);
    };
  }, [sessionRestored, navigate]); // Removed location.pathname to avoid repeated runs

  return children;
}

export default function App() {
  const [sessionRestored, setSessionRestored] = useState(false)

  // Flutter InAppWebView bridge: allow native wrapper to register native FCM token via web context.
  useEffect(() => {
    try {
      window.__ABHIKARO_REGISTER_NATIVE_FCM__ = async (args = {}) => {
        const {
          accessToken: providedAccessToken,
          fcmToken,
          platform = "android",
          deviceId = null,
        } = args || {}

        const accessToken =
          providedAccessToken ||
          getModuleToken("hotel") ||
          getModuleToken("restaurant") ||
          getModuleToken("delivery") ||
          getModuleToken("user") ||
          null

        return registerNativeFcmToken(accessToken, fcmToken, { platform, deviceId })
      }

      return () => {
        if (window.__ABHIKARO_REGISTER_NATIVE_FCM__) {
          delete window.__ABHIKARO_REGISTER_NATIVE_FCM__
        }
      }
    } catch {
      return undefined
    }
  }, [])

  useEffect(() => {
    // On initial app mount, try to restore session using refresh token cookie.
    const path = window.location.pathname;

    let moduleToRestore = 'user';
    if (path.startsWith('/admin')) {
      moduleToRestore = 'admin';
    } else if (path.startsWith('/delivery')) {
      moduleToRestore = 'delivery';
    } else if (path.startsWith('/hotel')) {
      moduleToRestore = 'hotel';
    }

    restoreModuleSession(moduleToRestore)
      .catch(() => { })
      .finally(() => {
        setSessionRestored(true)
      });
  }, []);

  // Sync FCM token automatically for authenticated users on app mount
  useEffect(() => {
    if (sessionRestored) {
      const syncFcmToken = async () => {
        try {
          // Check all modules for authentication
          const modules = ['admin', 'restaurant', 'delivery', 'user', 'hotel'];
          for (const module of modules) {
            if (isModuleAuthenticated(module)) {
              const token = getModuleToken(module);
              if (token) {
                // Background registration (no welcome notification)
                registerFcmToken(token, { sendWelcome: false, sendLoginAlert: false });
              }
            }
          }
        } catch (error) {
          console.warn('⚠️ [App] Failed to auto-sync FCM token:', error.message);
        }
      };

      // Short delay so session tokens are stable; FCM should register soon after login
      const timer = setTimeout(syncFcmToken, 600);
      return () => clearTimeout(timer);
    }
  }, [sessionRestored]);



  return (
    <Suspense fallback={<Loader />}>
      <NetworkStatusProvider>
        <NetworkStatusBanner />
        {!sessionRestored ? (
          <Loader />
        ) : (
          <UserReloadHandler sessionRestored={sessionRestored}>
            <MetaPixel />
            <Routes>
              <Route path="/user" element={<Navigate to="/" replace />} />
              <Route path="/user/*" element={<UserPathRedirect />} />

              {/* Hotel QR Menu Landing - Protected route for QR code scanning */}
              <Route
                path="/hotel-menu"
                element={
                  <ProtectedRoute requiredRole="user" loginPath="/user/auth/sign-in">
                    <HotelMenuLanding />
                  </ProtectedRoute>
                }
              />

              {/* Removed /routes route - Home should be accessed through UserRouter */}
              {/* Restaurant panel moved to the abhikarorestaurant mobile app */}
              <Route path="/restaurant/*" element={<Navigate to="/" replace />} />
              {/* Delivery panel moved to the abhikarodelivery mobile app; only its legal pages stay public on web */}
              <Route path="/delivery/legal/terms" element={<PublicLegalPage endpoint={API_ENDPOINTS.ADMIN.DELIVERY_TERMS_PUBLIC} fallbackTitle="Delivery Partner Terms and Conditions" />} />
              <Route path="/delivery/legal/privacy" element={<PublicLegalPage endpoint={API_ENDPOINTS.ADMIN.DELIVERY_PRIVACY_PUBLIC} fallbackTitle="Delivery Partner Privacy Policy" />} />
              <Route path="/delivery/*" element={<Navigate to="/" replace />} />

              {/* Hotel Routes */}
              <Route path="/hotel/*" element={<HotelRouter />} />


              {/* Admin Public Routes */}
              <Route path="/admin/login" element={<AuthRedirect module="admin"><AdminLogin /></AuthRedirect>} />
              <Route path="/admin/signup" element={<AuthRedirect module="admin"><AdminSignup /></AuthRedirect>} />
              <Route path="/admin/forgot-password" element={<AuthRedirect module="admin"><AdminForgotPassword /></AuthRedirect>} />

              {/* Admin Protected Routes */}
              <Route
                path="/admin/*"
                element={
                  <ProtectedRoute requiredRole="admin" loginPath="/admin/login">
                    <AdminRouter />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/*"
                element={<UserRouter />}
              />
            </Routes>
          </UserReloadHandler>
        )}
      </NetworkStatusProvider>
    </Suspense>
  )
}
