import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

interface SlideOverDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  closeOnEscape?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  closeOnEscape = true,
  children,
  footer,
}: SlideOverDrawerProps) {
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true">
      <div
        className="animate-fade-in fixed inset-0 bg-stone-900/35 backdrop-blur-[2px] dark:bg-black/60"
        onClick={onClose}
      />
      <aside className="animate-slide-in-right relative z-10 flex h-[100dvh] w-full max-w-full flex-col border-l border-stone-200 bg-white shadow-2xl sm:max-w-md dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex items-start justify-between gap-3 border-b border-stone-200/80 px-4 py-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:py-5 dark:border-stone-800">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight text-stone-900 dark:text-stone-50">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="shrink-0 rounded-xl p-2 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">{children}</div>

        {footer && (
          <div className="border-t border-stone-200/80 bg-[#FAF8F5] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5 sm:px-6 sm:py-4 dark:border-stone-800 dark:bg-[#181512]">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}
