---
name: "Lavender Dream — Comic Square POS"
description: "Cute modern glassmorphism POS design system inspired by Japanese stationery aesthetics, built for fast, multi-seller comic merchandise booth sales across mobile and tablet in light and dark modes."
---

# Lavender Dream: main visual design reference

Implementation notes (not part of the original brief):
- Color tokens are implemented in `src/index.css` as shadcn variables (`--primary`, `--card`, ...) plus `--tertiary`, `--success`, `--warning`. Light is `:root`, dark is `.dark`.
- Fonts are self-hosted through `@fontsource-variable/*`: Nunito (headings), Commissioner (body) (SKUs and IDs use Commissioner with tabular-nums; no separate mono font).
- `glass` is a Tailwind utility for navigation and floating panels only.
- **Deviation:** the brief says "No login/password screens; sellers tap their profile". That conflicts with the approved security decision (Supabase Auth per seller, see ARCHITECTURE.md section 3). Each device signs in once with a persistent session. "Switch seller" signs out and returns to the (Lavender Dream styled) sign-in screen.
- The HTML sticker sheet is at `docs/components/sticker-sheet.html` (one combined sheet, not per-component files). It uses the Tailwind CDN and Google fonts for preview only; do not copy those into the app. Its tokens match `src/index.css`. Notes from it: buttons and badges are fully rounded pills (`rounded-full`), cards `rounded-lg` (20px), min 44px height on buttons and inputs, prices use Nunito with `tabular-nums`, SKUs use Commissioner with tabular-nums, stock badges: success container (in stock), warning container (low), solid error (out of stock). The file contains a large embedded base64 image; do not open it in full.

## Overview

Lavender Dream is the visual and interaction foundation for **Comic Square POS**, a multi-seller point-of-sale and inventory application for an independent comic merchandise booth. The aesthetic blends soft lavender pastels, subtle lilac gradients, and frosted glassmorphism with the crisp legibility and tactile precision of modern Japanese stationery.

Every decision serves speed and clarity during live event sales: sellers can identify their active profile at a glance, scan product prices in Thai Baht (`THB`) and stock counts without visual noise, and complete cash or QR bank transfer checkouts in minimal taps.

## Colors

The palette anchors on a calm, approachable lavender primary paired with a soft sakura-berry tertiary accent for active states and highlights. Light mode pairs airy lavender-tinted white grounds with deep plum text; dark mode uses deep plum surfaces with luminous lavender accents, never inverted light mode.

- **Primary:** core interactive actions, active navigation states, primary checkout buttons.
- **Secondary:** supporting controls, category pills, neutral-tinted containers.
- **Tertiary:** sakura accent for badges, selected seller rings, promotional highlights.
- **Status (`success`, `warning`, `error`):** strictly reserved for stock availability, payment verification, offline/sync alerts, and destructive confirmation states.

```yaml
colors:
  success: "#1B7A4E"
  on-success: "#FFFFFF"
  success-container: "#D8F5E5"
  on-success-container: "#0B462B"
  warning: "#9A5B00"
  on-warning: "#FFFFFF"
  warning-container: "#FFF0D6"
  on-warning-container: "#5C3400"
  light:
    primary: "#645789"
    on-primary: "#FDF7FF"
    primary-container: "#D1C1FA"
    on-primary-container: "#473A6A"
    secondary: "#625C71"
    on-secondary: "#FDF7FF"
    secondary-container: "#E8DEF8"
    on-secondary-container: "#554F63"
    tertiary: "#9D3D65"
    on-tertiary: "#FFF7F7"
    tertiary-container: "#FC8AB5"
    on-tertiary-container: "#5E0734"
    error: "#B81C44"
    on-error: "#FFF7F7"
    error-container: "#F95070"
    on-error-container: "#560018"
    background: "#FDF7FE"
    on-background: "#34313A"
    surface: "#FDF7FE"
    surface-dim: "#DED8E4"
    surface-bright: "#FDF7FE"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F8F2FA"
    surface-container: "#F2ECF5"
    surface-container-high: "#ECE6F0"
    surface-container-highest: "#E7E0EC"
    on-surface: "#34313A"
    surface-variant: "#E7E0EC"
    on-surface-variant: "#615D68"
    outline: "#7D7984"
    outline-variant: "#B5B0BB"
    inverse-surface: "#0F0D12"
    inverse-on-surface: "#A09BA1"
    inverse-primary: "#D1C1FA"
    shadow: "#000000"
    scrim: "#000000"
  dark:
    primary: "#CDC0EC"
    on-primary: "#443B5F"
    primary-container: "#574D72"
    on-primary-container: "#E9DEFF"
    secondary: "#CBC2DC"
    on-secondary: "#433D51"
    secondary-container: "#3E384C"
    on-secondary-container: "#C4BBD4"
    tertiary: "#FF9FC1"
    on-tertiary: "#6B153E"
    tertiary-container: "#FC8AB5"
    on-tertiary-container: "#5E0734"
    error: "#FF6E84"
    on-error: "#490013"
    error-container: "#A20236"
    on-error-container: "#FFACB4"
    background: "#0F0D12"
    on-background: "#EAE3EF"
    surface: "#0F0D12"
    surface-dim: "#0F0D12"
    surface-bright: "#2E2B34"
    surface-container-lowest: "#000000"
    surface-container-low: "#141218"
    surface-container: "#1B191F"
    surface-container-high: "#211E26"
    surface-container-highest: "#27242D"
    on-surface: "#EAE3EF"
    surface-variant: "#27242D"
    on-surface-variant: "#AEA9B4"
    outline: "#78747E"
    outline-variant: "#4A4650"
    inverse-surface: "#FDF7FE"
    inverse-on-surface: "#575459"
    inverse-primary: "#645980"
    shadow: "#000000"
    scrim: "#000000"
```

## Typography

**Nunito** for page titles, product names, prices and totals. **Commissioner** for labels, variant chips and form fields. **Commissioner** with `tabular-nums` for SKU codes (`CS-STN-01`, `CS-PIN-04`).

| Token | Font | Size / line | Weight |
|---|---|---|---|
| display-lg | Nunito | 36 / 44 (mobile 28 / 34) | 700 |
| headline-lg | Nunito | 28 / 34 | 700 |
| headline-md | Nunito | 22 / 28 | 700 |
| title-lg | Nunito | 18 / 24 | 600 |
| title-md | Commissioner | 16 / 22 | 600 |
| body-lg / body-md | Commissioner | 16 / 24, 14 / 20 | 400 |
| label-lg / md / sm | Commissioner | 14 / 20, 12 / 16, 12 / 14 | 600, 600, 500 |
| mono-lg / md / sm | Commissioner | 20 / 26, 14 / 20, 12 / 16 | 700, 600, 500 |

## Layout & Spacing

A strict **8px spacing grid** (4px half-step for tight badge or icon alignment).

- **Mobile (390px):** single-column shell, fixed glass bottom navigation, sticky one-handed checkout bar, two-column product grids, bottom sheets for variant selection, full-screen forms for complex editing. Minimum 44px touch targets.
- **Tablet (768px+):** collapsible left rail, 3 to 4 column product grids, persistent right-side cart panel on POS screens, structured tables for inventory and sales history.

Spacing tokens: 4, 8, 16, 24, 32, section 48, page margin 16.

## Elevation & Depth

Glassmorphism is applied **selectively**:
- **Glass** (`backdrop-blur-md`, translucent surface, 1px low-opacity border): navigation bars, sticky headers, floating cart summaries, modal backdrops, toolbars, selected dashboard highlight cards.
- **Opaque** (`surface-container-lowest` in light, `surface-container` in dark): product cards, prices, stock badges, order totals, data tables, form inputs. Numbers stay legible under bright hall lighting.
- **Soft ambient shadows:** diffused, low-opacity lavender-plum tinted, for floating panels and primary CTAs.

## Shapes

Radius: sm 8, DEFAULT 12, md 16, lg 20, xl 24, full 9999. Nested elements step down (`inner = outer - padding`).

## Motion

State changes 100ms ease-out. Surfaces enter in 220ms `cubic-bezier(0.2, 0, 0, 1)` and exit in 150ms `cubic-bezier(0.3, 0, 1, 1)`. No decorative looping or bouncing. `prefers-reduced-motion` is respected.

## Voice & Content

- Friendly, clear, practical. Sentence case. Short verb-led actions: `Complete cash sale`, `Verify QR transfer`, `Adjust stock`, `Switch seller`.
- Always format Thai Baht with the `THB` prefix and comma separators (`THB 1,250`, `THB 85`) using `tabular-nums`.
- No receipt printing or sharing anywhere in the UI.
- Always give clear feedback for cart additions, low or insufficient stock, duplicate-checkout prevention, and cancellation confirmations.
- QR payment screens must warn that the transfer is not verified automatically.

## Components

Badge (`badge-numeric`, `badge-dot`), Button (`button-primary`, `button-icon`, `button-with-icon`), Card (`card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`), Input field (`input-field-text`, `input-field-icon`), Modal (`modal-standard`, `modal-alert`, `modal-drawer`). A combined sticker sheet is in `docs/components/sticker-sheet.html` (latest approved version, copied unmodified; it shows `฿`, but the app uses the `THB` prefix) (covers colors, type, buttons, badges, inputs, cards, modal; the drawer and alert modal variants are not shown there).

### Badge rules (from the latest sticker sheet)

- In stock: `success-container` bg, `success-container-foreground` text. Low: `warning-container` / `warning-container-foreground`.
- **Out of stock / Sold Out: solid `destructive` (error) bg with `destructive-foreground` text**, not a container tint. Implemented in `src/shared/ui/StockBadge.tsx` (thresholds in `src/shared/lib/stock.ts`: <=0 out, <=3 low).
- Tokens added for M2 in `src/index.css`: `primary-container`, `surface-low`, `destructive-container` (+ foregrounds), `success/warning-container-foreground`.

### Sign-in screen: reference vs. product

The Stitch "seller selection" screen is a visual reference only. Kept: glass header, pill buttons, card on gradient, 44-48px targets. Changed: the seller list became an email/password form (selecting a name is never authentication). Removed: fake "Synced (3)" and hardcoded booth label (replaced by a real Online/Offline badge); "Booth Lead / Co-Seller" titles (roles are only owner/seller).

## Product and inventory screens (M3, from the Stitch tablet references)

Kept: rail and card layout, pill chips, cards with variant rows, StockBadge colours. Changed for product rules: the inline `-` / `+` steppers became **Adjust** (a reason is mandatory and every change is audited); photo upload and Delete Product were dropped (no storage, no delete grant; deactivation replaces delete); stock is editable only at creation; `฿` is shown as `THB`; filters are All / Low stock / Out of stock / Inactive plus category and search; Home and Stock are the only rail items until other screens exist.

## Select and dropdown (M3, from the Stitch select reference)

Custom listbox instead of the native OS popup. Pill trigger (`rounded-full`) for filter bars, rounded field trigger for forms. Open state: 2px primary border and soft ring, chevron flips. Menu is a frosted glass panel (`popover/95` + blur), 44px items, selected item `primary-container/70` with a check, disabled items muted with an "Inactive" pill. The action `Dropdown` uses the same panel.

## Mobile layout and account menu (M3)

Breakpoints: phones below `sm` (640px), bottom tabs below `md` (768px), side rail from `md`. Rules used on phones: 48px nav items with safe-area bottom padding; primary actions full width (Add category, Save product); product and variant rows put name/SKU and badge on one line, then Adjust and History as two equal columns, and Edit becomes icon-only; form fields use a two-column grid with name and SKU spanning both; filter chips scroll horizontally instead of wrapping; no horizontal page overflow at 360, 390 and 820px.

Account menu: the signed-in seller card moved out of Home into an **Account** item (avatar initial) at the end of the nav. It shows name, Owner/Seller badge and **Switch seller**, opens upward on phones and to the right on the rail, and closes on Escape or outside click. It reuses the shared menu panel styles.

### Navigation bar (Stitch "Responsive NavBar" reference)

`src/app/NavBar.tsx` + `AccountMenu.tsx`. Side rail from `md`: 80px wide, Home and Stock at the top, Account anchored to the bottom behind a divider (44px avatar in `tertiary-container` with the seller's name under it). Below `md`: a three-column bottom bar (Home, Stock, Account) with equal 52px items, a solid `primary-container` active state (the reference's 70% tint was dropped) and safe-area bottom padding. Account opens the menu (name, role badge, Switch seller) to the right of the rail, or upward on phones. New token `--tertiary-container-foreground` for the avatar text. Icons: Phosphor (`@phosphor-icons/react`), 24px, `weight="fill"` when the tab is active and `regular` otherwise; Lucide has no filled variants. All other icons in the app stay on Lucide. Left out: the reference's brand tile at the top of the rail, because the header already shows the logo. Supersedes the earlier "Mobile layout and account menu" notes on nav item height (48px, now 52px) and Account placement.


## Motion (GSAP)

GSAP (`gsap` + `@gsap/react`) drives meaningful motion only: nav icon crossfade with a pop on the filled icon (`NavBar.tsx`), enter animations for Select, Dropdown, Account menu and Dialog, a short fade per route (`AppShell.tsx`) and a rise-in for product cards. They share `src/shared/hooks/useEnter.ts` (0.22s, `power2.out`, `clearProps` so no inline styles stay). Enter only: exit animations would need delayed unmounting. Reduced motion skips them. Hover, focus and colour changes, chevron flips and the nav tab colour stay on CSS transitions on purpose.

## Product and variant images: ImageField (M3b, Completed — Locally Verified 2026-12-24; 360 px and light mode not exercised by the browser script, see PRODUCT-IMAGES-PLAN section 17.8)

Behaviour is specified in `PRODUCT-IMAGES-PLAN.md`; this section is the visual and interaction contract, in the existing Lavender Dream style (rounded surfaces, glass cards, pill buttons, 44 to 48px targets).

- **Preview box:** square, `rounded-lg`, `object-cover`, fixed size so cards never jump. Product photo is larger on the edit/create form; variant photos are small thumbnails inside each variant row.
- **Placeholder:** a neutral tinted tile with an image icon, the same size as a photo, shown when neither the variant nor the product has an image or when the file fails to load. Cards stay the same size with or without photos.
- **Choose / select:** choosing a file shows only a **local preview**; nothing is uploaded. Buttons: Choose (or Replace), **Save photo**, **Cancel**, Remove. Cancel and leaving the page discard the preview and send nothing.
- **Upload states** (text plus spinner, no percentage bar): *Preparing*, *Uploading*, *Saving*. Cancel is available while Preparing and Uploading and disabled while Saving. Done returns to the saved state.
- **Errors:** inline text under the field in `destructive` colour with a **Retry** button; the chosen file is kept so retry needs no re-pick. Messages are plain ("This file is not a valid image", "Photo is too large", "This image was changed by someone else. Reload and try again.").
- **Replace / Remove:** both are explicit buttons on the saved state. Removing a product photo does not change variant photos; variants without their own photo then show the placeholder.
- **Offline:** all controls disabled with the existing offline notice; no queue.
- **Fallback display:** a variant shows its own photo, else the product photo, else the placeholder. Decided by one domain function, never by components.
- **Motion:** the existing GSAP enter animation is reused; no new motion.
- **As built:** photo boxes have a hairline `border-border/40` so the placeholder stays visible on dark cards; product photo box 96px, variant photo box 80px. A variant without its own photo shows the product photo dimmed with "Using the product photo". The create form only has local pickers ("Uploads when you save the product"). Adding a variant does not offer a photo; add it from that variant's row right after (deviation from the plan, see `PRODUCT-IMAGES-PLAN.md` section 16).
