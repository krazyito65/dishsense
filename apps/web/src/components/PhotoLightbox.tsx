import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface PhotoLightboxProps {
  photos: readonly string[];
  index: number;
  title?: string;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}

export function clampLightboxIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  const truncated = Math.trunc(index);
  if (Number.isNaN(truncated) || truncated <= 0) return 0;
  if (truncated >= total) return total - 1;
  return truncated;
}

export function stepLightboxIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return (((Math.trunc(current) + Math.trunc(delta)) % total) + total) % total;
}

export function resolveSwipeDirection(
  deltaX: number,
  deltaY: number,
  threshold = 40,
): -1 | 0 | 1 {
  if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) return 0;
  return deltaX < 0 ? 1 : -1;
}

export function PhotoLightbox({
  photos,
  index,
  title,
  onChangeIndex,
  onClose,
}: PhotoLightboxProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const isOpen = photos.length > 0 && index >= 0;
  const safeIndex = clampLightboxIndex(index, photos.length);
  const activeUrl = isOpen ? photos[safeIndex] : "";

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "ArrowLeft" && photos.length > 1) {
        e.preventDefault();
        onChangeIndex(stepLightboxIndex(safeIndex, -1, photos.length));
      } else if (e.key === "ArrowRight" && photos.length > 1) {
        e.preventDefault();
        onChangeIndex(stepLightboxIndex(safeIndex, 1, photos.length));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, photos.length, safeIndex, onChangeIndex, onClose]);

  if (!isOpen || !activeUrl || typeof document === "undefined") return null;

  const hasMultiple = photos.length > 1;
  const imageAlt = title
    ? `${title} — photo ${safeIndex + 1} of ${photos.length}`
    : `Meal photo ${safeIndex + 1} of ${photos.length}`;

  return createPortal(
    <div
      className="no-print animate-fade-in fixed inset-0 z-[60] flex h-[100dvh] w-full flex-col overflow-hidden bg-stone-950/90 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title ? `${title} photos` : "Meal photo viewer"}
    >
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:py-3">
        <div className="flex min-w-0 items-center gap-2">
          {title && (
            <span className="truncate text-sm font-medium text-stone-100">{title}</span>
          )}
          {hasMultiple && (
            <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-medium tabular-nums text-stone-200">
              {safeIndex + 1} / {photos.length}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <a
            href={activeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-stone-100 transition-colors hover:bg-white/20"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Open full size</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo viewer"
            className="rounded-full bg-white/10 p-2 text-stone-100 transition-colors hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Center Stage */}
      <div
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden px-3 py-2 sm:px-14"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        onTouchStart={(e) => {
          if (!hasMultiple || e.touches.length !== 1) return;
          const touch = e.touches[0];
          if (touch) {
            touchStartRef.current = { x: touch.clientX, y: touch.clientY };
          }
        }}
        onTouchEnd={(e) => {
          if (!hasMultiple || !touchStartRef.current) return;
          const touch = e.changedTouches[0];
          const start = touchStartRef.current;
          touchStartRef.current = null;
          if (!touch) return;
          const dir = resolveSwipeDirection(touch.clientX - start.x, touch.clientY - start.y);
          if (dir !== 0) {
            onChangeIndex(stepLightboxIndex(safeIndex, dir, photos.length));
          }
        }}
      >
        {hasMultiple && (
          <button
            type="button"
            onClick={() => onChangeIndex(stepLightboxIndex(safeIndex, -1, photos.length))}
            aria-label="Previous photo"
            className="absolute left-2 z-10 rounded-full bg-stone-900/75 p-2 text-white ring-1 ring-white/15 transition-colors hover:bg-stone-800 sm:left-5 sm:p-2.5"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <img
          src={activeUrl}
          alt={imageAlt}
          className="max-h-full max-w-full select-none rounded-xl object-contain shadow-2xl sm:rounded-2xl"
        />

        {hasMultiple && (
          <button
            type="button"
            onClick={() => onChangeIndex(stepLightboxIndex(safeIndex, 1, photos.length))}
            aria-label="Next photo"
            className="absolute right-2 z-10 rounded-full bg-stone-900/75 p-2 text-white ring-1 ring-white/15 transition-colors hover:bg-stone-800 sm:right-5 sm:p-2.5"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip */}
      {hasMultiple && (
        <div
          className="w-full shrink-0 overflow-x-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="mx-auto flex w-max items-center gap-2">
            {photos.map((url, idx) => (
              <button
                key={`${idx}-${url}`}
                type="button"
                onClick={() => onChangeIndex(idx)}
                aria-label={`View photo ${idx + 1} of ${photos.length}`}
                aria-current={idx === safeIndex ? "true" : undefined}
                className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg transition-all ${
                  idx === safeIndex
                    ? "opacity-100 ring-2 ring-teal-400"
                    : "opacity-60 hover:opacity-100"
                }`}
              >
                <img
                  src={url}
                  alt={`Thumbnail ${idx + 1}`}
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
