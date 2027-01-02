/** Class names shared by the phone pages. Everything that is tapped is at least 44px high. */

export const ROW =
  "flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-1.5 text-left text-base text-body disabled:text-disabled-fg disabled:cursor-not-allowed";
export const CHIP = "inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border border-border-strong bg-surface-2 px-3 text-[15px] text-body";
export const FIELD =
  "w-full rounded-lg border border-border-strong bg-canvas px-3.5 py-2.5 text-base text-body outline-none focus:border-border-focus";
export const LABEL = "mt-3.5 mb-1 block text-sm text-muted";
export const ICON_BUTTON = "grid size-12 shrink-0 place-items-center rounded-lg";
/** A whole phone screen over the app's own top bar. */
export const SCREEN = "fixed inset-0 z-40 bg-canvas text-base";
export const SCREEN_BAR = "flex h-14 shrink-0 items-center gap-1 border-b border-border bg-surface px-1.5";
export const SCREEN_FOOTER = "shrink-0 border-t border-border bg-surface px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]";
export const PHOTO_TILE =
  "flex size-18 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong text-xs text-body";
