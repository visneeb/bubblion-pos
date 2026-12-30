import { useGSAP } from "@gsap/react";
import { House, Package, ShoppingCart } from "@phosphor-icons/react";
import gsap from "gsap";
import { useRef, type ComponentType } from "react";
import { NavLink } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { prefersReducedMotion } from "@/shared/hooks/useEnter";
import { cn } from "@/shared/lib/utils";
import { AccountMenu } from "./AccountMenu";

// Bottom tabs on phones, side rail from md up (Stitch tablet reference). Only screens that exist are listed.
const ITEMS = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/sell", label: "Sell", icon: ShoppingCart, end: false },
  { to: "/stock", label: "Stock", icon: Package, end: false },
] as const;

type IconType = ComponentType<{
  className?: string;
  weight?: "regular" | "fill";
  "aria-hidden"?: boolean;
}>;

// Fill and outline are different shapes, so they crossfade (the filled one also pops in) instead of morphing.
function NavIcon({ icon: Icon, active }: { icon: IconType; active: boolean }) {
  const outline = useRef<HTMLSpanElement>(null);
  const filled = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useGSAP(
    () => {
      const duration = first.current || prefersReducedMotion() ? 0 : 0.22;
      first.current = false;
      gsap.to(outline.current, { opacity: active ? 0 : 1, duration });
      gsap.to(filled.current, {
        opacity: active ? 1 : 0,
        scale: active ? 1 : 0.7,
        duration,
        ease: "back.out(2)",
      });
    },
    { dependencies: [active] },
  );
  return (
    <span className="relative size-5">
      <span ref={outline} className="absolute inset-0">
        <Icon className="size-5" weight="regular" aria-hidden />
      </span>
      <span ref={filled} className="absolute inset-0 opacity-0">
        <Icon className="size-5" weight="fill" aria-hidden />
      </span>
    </span>
  );
}

export function NavBar({ profile }: { profile: Profile }) {
  return (
    <nav
      aria-label="Main"
      className="glass shadow-ambient fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 gap-1 px-2 py-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:inset-x-auto md:inset-y-0 md:left-0 md:flex md:w-20 md:flex-col md:justify-between md:px-2 md:py-4"
    >
      <div className="contents md:flex md:flex-col md:gap-2 md:pt-1">
        {ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex min-h-13 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors duration-200 motion-reduce:transition-none",
                isActive
                  ? "bg-primary-container text-primary-container-foreground"
                  : "text-muted-foreground hover:bg-accent",
              )
            }
          >
            {({ isActive }) => (
              <>
                <NavIcon icon={Icon} active={isActive} />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </div>
      <AccountMenu profile={profile} />
    </nav>
  );
}
