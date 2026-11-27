import SupportPage from "@/pages/SupportPage";
import AdminSupportPage from "@/pages/admin/AdminSupportPage";
import { createBrowserRouter } from "react-router-dom";
import { RootLayout } from "@/components/layout";

// Pages
import HomePage from "@/pages/HomePage";
import { LoginPage, OAuthCallbackPage } from "@/pages/auth";
import UploadPage from "@/pages/UploadPage";
import PreviewPage from "@/pages/PreviewPage";
import PaymentPage from "@/pages/PaymentPage";
import PrintingStatusPage from "@/pages/PrintingStatusPage";
import ContactPage from "@/pages/ContactPage";
import KioskRedirectPage from "@/pages/KioskRedirectPage";
import NotFoundPage from "@/pages/NotFoundPage";

// Admin Contexts & Pages
import { AdminAuthProvider } from "@/contexts/AdminAuthContext";
import { AdminSocketProvider } from "@/contexts/AdminSocketContext";
import { AdminLayout } from "@/pages/admin/AdminLayout";
import AdminLoginPage from "@/pages/admin/AdminLoginPage";
import AdminSignupPage from "@/pages/admin/AdminSignupPage";
import AdminDashboardPage from "@/pages/admin/AdminDashboardPage";
import AdminRegionPage from "@/pages/admin/AdminRegionPage";
import AdminKioskDetailPage from "@/pages/admin/AdminKioskDetailPage";
import AdminAccountsPage from "@/pages/admin/AdminAccountsPage";

/**
 * Application Route Configuration
 *
 * Public routes (no auth required):
 * - /              → Home page
 * - /upload        → File upload (kiosk flow — no auth needed)
 * - /contact       → Contact page
 * - /kioskRedirect → QR scan redirect (no auth needed)
 *
 * Auth routes:
 * - /auth          → Google OAuth login page
 * - /oauth-callback → OAuth callback handler
 */
export const router = createBrowserRouter([
    {
        path: "/",
        element: <RootLayout />,
        children: [
            { index: true, element: <HomePage /> },
            { path: "auth", element: <LoginPage /> },
            { path: "upload", element: <UploadPage /> },
            { path: "preview", element: <PreviewPage /> },
            { path: "payment", element: <PaymentPage /> },
            { path: "printing", element: <PrintingStatusPage /> },
            { path: "contact", element: <ContactPage /> },
            { path: "error", element: <NotFoundPage /> },
            { path: "*", element: <NotFoundPage /> },
        ],
    },
    { path: "/support", element: <SupportPage /> },
    // Routes outside the main layout (no Navbar/Footer)
    { path: "/kioskRedirect", element: <KioskRedirectPage /> },
    { path: "/kisokRedirect", element: <KioskRedirectPage /> },
    { path: "/oauth-callback", element: <OAuthCallbackPage /> },

    // Admin Routes
    { path: "/admin/login", element: <AdminAuthProvider><AdminLoginPage /></AdminAuthProvider> },
    { path: "/admin/signup", element: <AdminSignupPage /> },
    {
        path: "/admin",
        element: (
            <AdminAuthProvider>
                <AdminSocketProvider>
                    <AdminLayout />
                </AdminSocketProvider>
            </AdminAuthProvider>
        ),
        children: [
            { index: true, element: <AdminDashboardPage /> },
            { path: "regions", element: <AdminDashboardPage /> }, // Region index is part of dashboard for now
            { path: "regions/:regionName", element: <AdminRegionPage /> },
            { path: "kiosk/:kioskId", element: <AdminKioskDetailPage /> },
            { path: "support-tickets", element: <AdminSupportPage /> },
            { path: "support-tickets/:id", element: <AdminSupportPage /> },
            { path: "accounts", element: <AdminAccountsPage /> }
        ]
    }
]);
