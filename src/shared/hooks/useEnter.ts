import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import type { RefObject } from "react";

gsap.registerPlugin(useGSAP);

export const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Fade/slide an element in whenever `active` becomes true (mount, menu open, dialog open).
// Enter only: exit animations would have to delay unmounting. clearProps leaves no inline styles behind.
export function useEnter(
  ref: RefObject<HTMLElement | null>,
  active = true,
  from: gsap.TweenVars = {},
) {
  useGSAP(
    () => {
      if (!active || !ref.current || prefersReducedMotion()) return;
      gsap.from(ref.current, {
        opacity: 0,
        y: 8,
        duration: 0.22,
        ease: "power2.out",
        clearProps: "opacity,transform",
        ...from,
      });
    },
    { dependencies: [active] },
  );
}
