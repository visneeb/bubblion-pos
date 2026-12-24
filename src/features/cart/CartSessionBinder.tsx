import { useEffect } from "react";
import { useCheckoutStore } from "./checkoutStore";
import { useCartStore } from "./store";

// Mounted only while signed in. Binds the cart and the checkout lifecycle to the signed-in user and
// unbinds on sign-out or account switch (the AuthGate subtree unmounts), so neither is ever shown to
// the next user. Storage is keyed per user, so unbinding only isolates; it does not delete
// (StrictMode remounts too). Checkout binds after the cart so it can lock a restored unconfirmed sale.
export function CartSessionBinder({ userId }: { userId: string }) {
  const bindCart = useCartStore((s) => s.bind);
  const bindCheckout = useCheckoutStore((s) => s.bind);
  useEffect(() => {
    bindCart(userId);
    bindCheckout(userId);
    return () => {
      bindCheckout(null);
      bindCart(null);
    };
  }, [bindCart, bindCheckout, userId]);
  return null;
}
