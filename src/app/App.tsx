import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AuthGate } from "@/features/auth/AuthGate";
import { CartSessionBinder, RegisterPage } from "@/features/cart";
import { CategoriesPage } from "@/features/categories";
import { ProductFormPage, StockPage } from "@/features/products";
import { SettingsPage } from "@/features/settings";
import { AppShell } from "./AppShell";
import { SignedInHome } from "./SignedInHome";

// The router sits outside AuthGate: nothing below it renders without an active session.
export default function App() {
  return (
    <BrowserRouter>
      <AuthGate>
        {(profile) => (
          <>
            <CartSessionBinder userId={profile.id} />
            <Routes>
              <Route element={<AppShell profile={profile} />}>
                <Route index element={<SignedInHome profile={profile} />} />
                <Route
                  path="sell"
                  element={<RegisterPage userId={profile.id} />}
                />
                <Route
                  path="settings"
                  element={<SettingsPage profile={profile} />}
                />
                <Route path="stock" element={<StockPage />} />
                <Route path="stock/new" element={<ProductFormPage />} />
                <Route path="stock/categories" element={<CategoriesPage />} />
                <Route path="stock/:productId" element={<ProductFormPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </>
        )}
      </AuthGate>
    </BrowserRouter>
  );
}
