import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { MobileNavDrawer } from "./MobileNavDrawer";
import { Topbar } from "./Topbar";
import { TopbarSlotContext } from "./TopbarSlot";

interface AppShellProps {
  children: React.ReactNode;
  onLogout: () => void;
}

/** The open drawer has its own history entry, so Back closes it and stays on the page. A link in the
 *  drawer replaces that entry. */
function useDrawer() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("popstate", close);
    return () => {
      window.removeEventListener("popstate", close);
      // Closed without Back and without a link: drop the entry. React Router keeps page state in `usr`.
      const state = window.history.state as { usr?: { menu?: boolean } } | null;
      if (state?.usr?.menu) navigate(-1);
    };
    // `navigate` changes with every page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, close]);

  function show() {
    navigate({ pathname: location.pathname, search: location.search }, { state: { ...(location.state as object | null), menu: true } });
    setOpen(true);
  }

  return { open, show, close };
}

export function AppShell({ children, onLogout }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const drawer = useDrawer();
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);

  return (
    <div className="flex h-dvh overscroll-none bg-canvas text-heading overflow-hidden">
      {/* Desktop sidebar */}
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
      />

      {/* Mobile slide-out drawer */}
      <MobileNavDrawer open={drawer.open} onClose={drawer.close} />

      {/* Right side: topbar + scrollable content */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <Topbar
          onMenuClick={drawer.show}
          onLogout={onLogout}
          slotRef={setTopbarSlot}
        />
        <main className="flex-1 overflow-y-auto overscroll-contain p-4 md:p-6 focus:outline-none" tabIndex={-1}>
          <TopbarSlotContext.Provider value={topbarSlot}>{children}</TopbarSlotContext.Provider>
        </main>
      </div>
    </div>
  );
}
