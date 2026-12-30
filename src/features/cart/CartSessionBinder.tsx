import { useEffect } from "react";
import { storeScope, useActiveStore } from "@/shared/lib/activeStore";
import { useCheckoutStore } from "./checkoutStore";
import { adoptLegacyScope } from "./legacyScope";
import { useCartStore } from "./store";

// Mounted only while signed in AND inside a Store. Binds the cart and the checkout lifecycle to the
// signed-in user + active Store and unbinds on sign-out, account switch or Store switch (the subtree
// remounts), so neither is ever shown to another user or Store. Storage is keyed per user and Store, so
// unbinding only isolates; it does not delete (StrictMode remounts too). Checkout binds after the cart
// so it can lock a restored unconfirmed sale.
export function CartSessionBinder({ userId }: { userId: string }) {
  const { storeId, storeCount } = useActiveStore();
  const onlyStore = storeCount === 1;
  const bindCart = useCartStore((s) => s.bind);
  const bindCheckout = useCheckoutStore((s) => s.bind);
  useEffect(() => {
    const scope = storeScope(userId, storeId);
    if (onlyStore) adoptLegacyScope(userId, storeId, scope);
    bindCart(scope);
    bindCheckout(scope);
    return () => {
      bindCheckout(null);
      bindCart(null);
    };
  }, [bindCart, bindCheckout, userId, storeId, onlyStore]);
  return null;
}
