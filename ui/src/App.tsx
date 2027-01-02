import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppShell } from "./components/layout/AppShell";
import { ItemsPage } from "./pages/ItemsPage";
import { ItemPage } from "./pages/ItemPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { LoginPage } from "./pages/LoginPage";
import { OFFLINE_EVENT, RECONNECTED_EVENT, UNAUTHORIZED_EVENT, apiRequest, setConnectionRecovery } from "./lib/api";
import { claimItemDraft, resetItemDraft, useUnsavedItemDraft } from "./lib/itemDraft";
import { useBeforeUnload } from "./lib/useBeforeUnload";
import { useTheme } from "./lib/theme";
import { type CurrentUser } from "./lib/types";
import { UserContext } from "./lib/UserContext";
import { ConnectionLostBanner } from "./components/layout/ConnectionLostBanner";
import { ConnectionLostOverlay } from "./components/layout/ConnectionLostOverlay";
import { WelcomeModal } from "./components/onboarding/welcome/WelcomeModal";
import { WelcomeTour } from "./components/onboarding/welcome/WelcomeTour";
import { WhatsNewHost } from "./components/onboarding/whatsNew/WhatsNewHost";
import { START_WELCOME_TOUR_EVENT } from "./lib/onboarding";
import { upgradeLegacyCollectionLink } from "./lib/legacyLinks";

// Everything except the item list, the phone's item page and the login screen is split into route chunks, so
// the first paint only downloads what it needs.
const AddPage = lazy(() => import("./pages/AddPage").then((m) => ({ default: m.AddPage })));
const EditPage = lazy(() => import("./pages/EditPage").then((m) => ({ default: m.EditPage })));
const SystemPage = lazy(() => import("./pages/SystemPage").then((m) => ({ default: m.SystemPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const RecycleBinPage = lazy(() => import("./pages/RecycleBinPage").then((m) => ({ default: m.RecycleBinPage })));
const WhatsNewPage = lazy(() => import("./pages/WhatsNewPage").then((m) => ({ default: m.WhatsNewPage })));

function RouteFallback() {
  return (
    <div className="flex justify-center py-12" role="status" aria-label="Loading">
      <Loader2 size={24} className="text-subtle animate-spin" />
    </div>
  );
}

/** The welcome flow is tracked on the user (not per browser), so it doesn't repeat on a new
 *  browser or address. */
function needsWelcome(user: CurrentUser): boolean {
  return Boolean(user.whats_new?.welcome_pending);
}

/** Old `?collection=` links on the item list and the Add page become `?tag=` links. */
export function LegacyLinkUpgrade({ children }: { children: ReactNode }) {
  const location = useLocation();
  const upgraded = ["/items", "/parts", "/add", "/items/new", "/parts/new"].includes(location.pathname)
    ? upgradeLegacyCollectionLink(location.search)
    : null;
  if (upgraded !== null) return <Navigate to={{ pathname: location.pathname, search: upgraded, hash: location.hash }} state={location.state} replace />;
  return <>{children}</>;
}

export function resolvePostLoginRoute(user: CurrentUser): string {
  const lastTag = user.last_open_tag?.trim();
  if (lastTag) {
    return `/items?tag=${encodeURIComponent(lastTag)}`;
  }
  return "/items";
}

const HEALTH_CHECK_INTERVAL_MS = 5000;
/** A phone that lost its Wi-Fi can leave a request hanging instead of failing it. */
const HEALTH_CHECK_TIMEOUT_MS = 8000;
/** One failed check is often a blip, so the banner waits for a second failure in a row. */
const FAILURES_BEFORE_OFFLINE = 2;

/** Keeps one failed page from blanking the app, and tries again when the user navigates elsewhere. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={location.pathname}>{children}</ErrorBoundary>;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  // The first session check could not reach the server: there is no page to keep yet.
  const [startFailed, setStartFailed] = useState(false);
  const startFailedRef = useRef(false);
  // The session ended while a page was open. The page stays mounted under the sign-in screen.
  const [sessionExpired, setSessionExpired] = useState(false);
  const signInWaiters = useRef<(() => void)[]>([]);
  const [showWelcome, setShowWelcome] = useState(false);
  const [tourRunning, setTourRunning] = useState(false);
  const toastTheme = useTheme();
  const [isMobileToastViewport, setIsMobileToastViewport] = useState<boolean>(
    () => (typeof window !== "undefined" ? window.innerWidth < 768 : false)
  );

  // An item being added on a phone outlives its page, but not its user or the tab.
  useBeforeUnload(useUnsavedItemDraft());
  const userId = currentUser?.id;
  useEffect(() => {
    if (userId) claimItemDraft(userId);
  }, [userId]);

  function startWelcomeIfNeeded(user: CurrentUser) {
    if (!needsWelcome(user)) {
      setShowWelcome(false);
      return;
    }
    setShowWelcome(true);
  }

  useEffect(() => {
    const onResize = () => {
      setIsMobileToastViewport(window.innerWidth < 768);
    };

    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Find out who is signed in. Runs on mount, and again if the server could not be reached then.
  async function checkSession() {
    let failed = false;
    try {
      const res = await fetch("/api/me", { credentials: "include" });
      if (res.ok) {
        const me = (await res.json()) as CurrentUser;
        setCurrentUser(me);
        startWelcomeIfNeeded(me);
      }
      failed = [502, 503, 504].includes(res.status);
    } catch {
      failed = true;
    }
    startFailedRef.current = failed;
    setStartFailed(failed);
    setAuthChecked(true);
  }

  useEffect(() => {
    void checkSession();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mid-session 401 on any apiRequest() fires this event → sign-in screen over the page
  useEffect(() => {
    const handler = () => setSessionExpired(true);
    window.addEventListener(UNAUTHORIZED_EVENT, handler);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler);
  }, []);

  // Watch the connection. The page is never replaced or reloaded: it may hold unsaved work.
  useEffect(() => {
    let cancelled = false;
    let probeInFlight = false;
    let failures = 0;
    let wasOffline = false;
    let serverWaiters: (() => void)[] = [];

    const noteFailure = () => {
      failures += 1;
      if (failures >= FAILURES_BEFORE_OFFLINE) {
        wasOffline = true;
        setIsOffline(true);
      }
    };

    const noteSuccess = () => {
      failures = 0;
      setIsOffline(false);
      if (startFailedRef.current) void checkSession();
      const waiting = serverWaiters;
      serverWaiters = [];
      waiting.forEach((resume) => resume());
      if (wasOffline) {
        wasOffline = false;
        window.dispatchEvent(new Event(RECONNECTED_EVENT));
      }
    };

    const checkServerHealth = async () => {
      if (cancelled || probeInFlight) return;

      probeInFlight = true;
      const timeout = new AbortController();
      const timeoutId = window.setTimeout(() => timeout.abort(), HEALTH_CHECK_TIMEOUT_MS);
      let healthy = false;
      try {
        const res = await fetch("/healthz", {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
          signal: timeout.signal,
        });
        healthy = res.ok;
      } catch {
        // Unreachable, or no answer in time.
      } finally {
        window.clearTimeout(timeoutId);
        probeInFlight = false;
      }
      if (cancelled) return;
      if (healthy) noteSuccess();
      else noteFailure();
    };

    const intervalId = window.setInterval(() => void checkServerHealth(), HEALTH_CHECK_INTERVAL_MS);

    const handleOffline = () => {
      // Several requests failing together are one blip; the check that follows decides.
      failures = Math.max(failures, 1);
      void checkServerHealth();
    };

    window.addEventListener(OFFLINE_EVENT, handleOffline);
    setConnectionRecovery({
      server: () =>
        new Promise((resolve) => {
          serverWaiters.push(resolve);
          void checkServerHealth();
        }),
      signIn: () => new Promise((resolve) => signInWaiters.current.push(resolve)),
    });
    void checkServerHealth();

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener(OFFLINE_EVENT, handleOffline);
      setConnectionRecovery(null);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleLogin(user: CurrentUser) {
    const waiting = signInWaiters.current;
    signInWaiters.current = [];
    const sameUserIsBack = sessionExpired && currentUser?.id === user.id;
    setSessionExpired(false);
    setCurrentUser(user);
    setAuthChecked(true);

    if (sameUserIsBack) {
      // Carry on with the page as it was left.
      waiting.forEach((resume) => resume());
      window.dispatchEvent(new Event(RECONNECTED_EVENT));
      return;
    }

    // Someone else, or a fresh start: the router is keyed by user, so no page of the previous user
    // stays, and requests that waited for that user are dropped.
    window.history.replaceState(null, "", resolvePostLoginRoute(user));
    setTourRunning(false);
    startWelcomeIfNeeded(user);
  }

  /** Record the welcome flow as seen. Hidden locally first, so a failed request can't trap anyone behind it. */
  function markWelcomeSeen() {
    void apiRequest<CurrentUser>("/api/me/welcome/seen", { method: "POST" })
      .then((updated) => setCurrentUser((current) => (current && current.id === updated.id ? updated : current)))
      .catch(() => {
        // Best effort: the welcome shows again next session if this failed.
      });
  }

  function handleWelcomeClose() {
    setShowWelcome(false);
    markWelcomeSeen();
  }

  function handleWelcomeTakeTour() {
    setShowWelcome(false);
    markWelcomeSeen();
    setTourRunning(true);
  }

  // "Welcome tour" in the user menu starts the tour directly.
  useEffect(() => {
    function handleStartTour() {
      if (!currentUser) return;
      setShowWelcome(false);
      setTourRunning(false);
      // Restart from step 1 even if the tour was already run.
      window.setTimeout(() => setTourRunning(true), 0);
    }

    window.addEventListener(START_WELCOME_TOUR_EVENT, handleStartTour);
    return () => window.removeEventListener(START_WELCOME_TOUR_EVENT, handleStartTour);
  }, [currentUser]);

  async function handleLogout() {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "include" });
    } catch {
      // Best-effort: clear local state regardless.
    }
    signInWaiters.current = [];
    resetItemDraft();
    setSessionExpired(false);
    setCurrentUser(null);
  }

  if (startFailed) {
    return <ConnectionLostOverlay />;
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <Loader2 size={24} className="text-subtle animate-spin" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <>
        {isOffline && <ConnectionLostBanner />}
        <LoginPage onLogin={handleLogin} />
      </>
    );
  }

  return (
    <UserContext.Provider value={{ currentUser, setCurrentUser }}>
      {isOffline && <ConnectionLostBanner />}
      {sessionExpired && (
        <div role="dialog" aria-modal="true" aria-label="Sign in" className="fixed inset-0 z-[2000] overflow-y-auto bg-canvas">
          <LoginPage onLogin={handleLogin} notice="Your session has ended. Sign in to carry on where you left off." />
        </div>
      )}
      <BrowserRouter key={currentUser.id}>
        <div inert={sessionExpired}>
        <AppShell onLogout={handleLogout}>
        <LegacyLinkUpgrade>
        <RouteBoundary>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/"           element={<Navigate to={resolvePostLoginRoute(currentUser)} replace />} />
          <Route path="/items"      element={<ItemsPage />} />
          <Route path="/parts"      element={<ItemsPage />} />
          <Route path="/items/new"  element={<AddPage />} />
          <Route path="/items/:itemId" element={<ItemPage />} />
          <Route path="/items/:itemId/edit" element={<EditPage />} />
          <Route path="/parts/new"  element={<AddPage />} />
          <Route path="/parts/:itemId/edit" element={<EditPage />} />
          <Route path="/tags" element={<Navigate to="/settings?tab=tags" replace />} />
          <Route path="/collections" element={<Navigate to="/settings?tab=tags" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/recycle-bin" element={<RecycleBinPage />} />
          <Route path="/release-notes" element={<WhatsNewPage />} />
          <Route path="/whats-new" element={<Navigate to="/release-notes" replace />} />
          <Route path="/add"        element={<AddPage />} />
          <Route path="/scan"       element={<Navigate to="/add" replace />} />
          <Route path="/system"     element={currentUser.role === "admin" ? <SystemPage /> : <Navigate to="/items" replace />} />
          <Route path="/locations"  element={currentUser.role === "admin" ? <Navigate to="/system?tab=locations" replace /> : <Navigate to="/items" replace />} />
          <Route path="*"           element={<PlaceholderPage title="Not found"  description="This page does not exist" />} />
        </Routes>
        </Suspense>
        </RouteBoundary>
        </LegacyLinkUpgrade>
      </AppShell>
      </div>
      <Toaster
        position={isMobileToastViewport ? "top-center" : "bottom-right"}
        // Sonner's default for top-center is up only; on a phone a sideways swipe is the natural one.
        swipeDirections={isMobileToastViewport ? ["top", "left", "right"] : undefined}
        theme={toastTheme}
        richColors
      />
      {showWelcome && <WelcomeModal onTakeTour={handleWelcomeTakeTour} onClose={handleWelcomeClose} />}
      <WelcomeTour
        run={tourRunning}
        isAdmin={currentUser.role === "admin"}
        onFinish={() => setTourRunning(false)}
      />
      <WhatsNewHost
        user={currentUser}
        onUserChange={setCurrentUser}
        suppress={showWelcome || tourRunning || sessionExpired}
      />
      </BrowserRouter>
    </UserContext.Provider>
  );
}

