import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The empty middle of the top bar. The phone list puts its title there, which saves a row. */
export const TopbarSlotContext = createContext<HTMLElement | null>(null);

export function TopbarContent({ children }: { children: ReactNode }) {
  const slot = useContext(TopbarSlotContext);
  return slot ? createPortal(children, slot) : <>{children}</>;
}
