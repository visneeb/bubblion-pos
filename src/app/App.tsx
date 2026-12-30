import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AuthGate } from "@/features/auth/AuthGate";
import { useSignOut } from "@/features/auth/api/useSignOut";
import {
  CartSessionBinder,
  RegisterPage,
  useStoreSwitchBlocked,
} from "@/features/cart";
import { CategoriesPage } from "@/features/categories";
import { ProductFormPage, StockPage } from "@/features/products";
import { SettingsPage } from "@/features/settings";
import { CreateStorePage, StoreGate } from "@/features/stores";
import { Button } from "@/shared/ui/Button";
import { AppShell } from "./AppShell";
import { SignedInHome } from "./SignedInHome";

function SwitchSeller() {
  const signOut = useSignOut();
  return (
    <Button
      variant="secondary"
      onClick={() => signOut.mutate()}
      disabled={signOut.isPending}
    >
      Switch seller
    </Button>
  );
}

// The router sits outside AuthGate and StoreGate: nothing below them renders without an active session
// AND a Store the database listed for this user. A sale in progress blocks switching Store.
export default function App() {
  const switchBlocked = useStoreSwitchBlocked();
  return (
    <BrowserRouter>
      <AuthGate>
        {(profile) => (
          <StoreGate
            userId={profile.id}
            switchBlocked={switchBlocked}
            switchAccount={<SwitchSeller />}
          >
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
                <Route path="stores/new" element={<CreateStorePage userId={profile.id} />} />
                <Route path="stock" element={<StockPage />} />
                <Route path="stock/new" element={<ProductFormPage />} />
                <Route path="stock/categories" element={<CategoriesPage />} />
                <Route path="stock/:productId" element={<ProductFormPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </StoreGate>
        )}
      </AuthGate>
    </BrowserRouter>
  );
}
