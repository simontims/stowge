import { useEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";

interface BottomSheetProps {
  title: string;
  onClose: () => void;
  /** Keep one height while the content changes, for a list that is searched. */
  tall?: boolean;
  /** "Done" after choosing several things; "Close" where one choice closes the sheet by itself. */
  closeLabel?: string;
  children: ReactNode;
}

/** A panel from the bottom of a phone screen. The page behind it must be made inert by its owner, who
 *  also closes it on Back by giving it its own history entry. */
export function BottomSheet({ title, onClose, tall = false, closeLabel = "Close", children }: BottomSheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    panel.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/70" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={clsx(
          "flex max-h-[85%] w-full max-w-lg flex-col rounded-t-2xl bg-surface px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] outline-none",
          tall && "h-[85%]",
        )}
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-heading">{title}</h2>
          <button type="button" onClick={onClose} className="min-h-11 px-3 font-semibold text-success-300">
            {closeLabel}
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
