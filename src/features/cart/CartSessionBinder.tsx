import { useEffect } from "react";
import { useCartStore } from "./store";

// Mounted only while signed in. Binds the cart to the signed-in user and unbinds on sign-out or account
// switch (the AuthGate subtree unmounts), so the in-memory cart is never shown to the next user.
// Storage is keyed per user, so unbinding only isolates; it does not delete (StrictMode remounts too).
export function CartSessionBinder({ userId }: { userId: string }) {
  const bind = useCartStore((s) => s.bind);
  useEffect(() => {
    bind(userId);
    return () => bind(null);
  }, [bind, userId]);
  return null;
}
