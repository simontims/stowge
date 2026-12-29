import { Loader2 } from "lucide-react";

/** Shown over the page while the server can't be reached. The page underneath stays as it was and
 *  stays usable, so taps pass through. */
export function ConnectionLostBanner() {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-[2100] flex justify-center px-14">
      <div
        role="status"
        className="flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-heading shadow-lg"
      >
        <Loader2 size={14} className="shrink-0 animate-spin text-warning-400" />
        Connection lost. Reconnecting…
      </div>
    </div>
  );
}
