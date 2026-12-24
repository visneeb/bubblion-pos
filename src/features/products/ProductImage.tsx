import { ImageIcon } from "lucide-react";
import { useState } from "react";
import { env } from "@/shared/lib/env";
import { buildProductImageUrl } from "@/shared/lib/productImage";
import { cn } from "@/shared/lib/utils";

// One image box for lists, cards and forms. The same fixed box is used with or without a photo, so layouts never jump.
// Callers decide *which* path to show (effectiveImagePath); this component only renders it.
export function ProductImage({
  path,
  src,
  alt = "",
  className,
}: {
  /** Stored relative path (resolved to the public URL). */
  path?: string | null;
  /** A ready URL (local preview); wins over path. */
  src?: string | null;
  alt?: string;
  className?: string;
}) {
  const url =
    src ?? (path ? buildProductImageUrl(env.VITE_SUPABASE_URL, path) : null);
  // A missing or broken file falls back to the placeholder. Keyed by url so a new image gets a fresh attempt.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const box = cn(
    "relative aspect-square shrink-0 overflow-hidden rounded-lg border border-border/40 bg-muted",
    className,
  );
  if (!url || failedUrl === url)
    return (
      <div
        className={cn(box, "grid place-items-center text-muted-foreground")}
        data-placeholder
      >
        <ImageIcon className="size-1/3" aria-hidden />
      </div>
    );
  return (
    <div className={box}>
      <img
        src={url}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(url)}
        className="size-full object-cover"
      />
    </div>
  );
}
