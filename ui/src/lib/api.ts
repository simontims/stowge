import type { CurrentUser } from "./types";

/** Custom DOM event fired whenever a request returns 401. App.tsx listens to
 *  this to show the sign-in screen over the page. */
export const UNAUTHORIZED_EVENT = "stowge:unauthorized";
export const OFFLINE_EVENT = "stowge:offline";
/** Fired after the server was unreachable, or the session had ended, and all is well again. Pages
 *  stay open through both, so anything that may have missed changes refreshes on this. */
export const RECONNECTED_EVENT = "stowge:reconnected";

class ServerUnreachableError extends Error {}
class SignedOutError extends Error {}

const SIGNED_OUT_MESSAGE = "You were signed out, so this did not go through. Please try again.";

/** How to wait for a problem to pass. The app sets this; without it a failed GET just throws. */
export interface ConnectionRecovery {
  /** Resolves when the server answers again. */
  server: () => Promise<void>;
  /** Resolves when the same user has signed in again. */
  signIn: () => Promise<void>;
}

let recovery: ConnectionRecovery | null = null;

export function setConnectionRecovery(next: ConnectionRecovery | null): void {
  recovery = next;
}

/** Stops a GET that keeps failing while the server is otherwise healthy. */
const MAX_GET_ATTEMPTS = 3;

export type { CurrentUser };

function isNetworkFailure(err: unknown): boolean {
  if (err instanceof TypeError) {
    return true;
  }
  if (!(err instanceof Error)) {
    return false;
  }

  const message = err.message.toLowerCase();
  return (
    message.includes("failed to fetch") ||
    message.includes("networkerror") ||
    message.includes("network request failed") ||
    message.includes("load failed") ||
    message.includes("fetch")
  );
}

/** Fetch wrapper that uses HTTP-only session cookies (credentials: include) and
 *  handles 401 globally by dispatching UNAUTHORIZED_EVENT. */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isMutation = (init.method ?? "GET").toUpperCase() !== "GET";
  if (!isMutation) return sendGet<T>(path, init);
  // A GET started after a mutation must never join a GET that began before it (it could return
  // pre-mutation data), so forget in-flight GETs both before sending and once the mutation settles.
  inFlightGets.clear();
  try {
    return await sendRequest<T>(path, init);
  } finally {
    inFlightGets.clear();
  }
}

/** A GET is safe to repeat, so it waits out a lost connection or an ended session and then tries
 *  again: the page keeps what it shows instead of failing. Changes are never repeated by themselves,
 *  because the first one may have reached the server; those throw, and the user decides. */
async function sendGet<T>(path: string, init: RequestInit): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await sendRequest<T>(path, init);
    } catch (err) {
      if (!recovery || attempt >= MAX_GET_ATTEMPTS) throw err;
      if (err instanceof ServerUnreachableError) await recovery.server();
      else if (err instanceof SignedOutError) await recovery.signIn();
      else throw err;
    }
  }
}

async function sendRequest<T>(path: string, init: RequestInit): Promise<T> {
  const headers = new Headers((init.headers as HeadersInit | undefined) ?? {});
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "include" });
  } catch (err) {
    if (isNetworkFailure(err)) {
      window.dispatchEvent(new Event(OFFLINE_EVENT));
      throw new ServerUnreachableError("Cannot reach the Stowge server right now. Check that it is running, then try again.");
    }
    throw err;
  }

  const text = await res.text();

  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (res.status === 401) {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT)); // → App.tsx shows the sign-in screen
    // On the sign-in form the server's own answer matters (a wrong password). Anywhere else the page
    // still shows this after the user has signed in again, so say what happened and what to do.
    const isSignInForm = path === "/api/login";
    const detail =
      isSignInForm && typeof payload === "object" && payload && "detail" in payload
        ? String((payload as { detail: unknown }).detail)
        : SIGNED_OUT_MESSAGE;
    throw new SignedOutError(detail);
  }

  if (!res.ok) {
    const hasDetail = typeof payload === "object" && payload !== null && "detail" in payload;
    // The API answers 502 with a `detail` when the AI provider refuses a request: the server is
    // fine, so show that error. A proxy's own 502 has no `detail` and does mean the server is down.
    const isUpstreamError = res.status === 502 && hasDetail;
    if (!isUpstreamError && (res.status === 502 || res.status === 503 || res.status === 504)) {
      window.dispatchEvent(new Event(OFFLINE_EVENT));
      throw new ServerUnreachableError("Cannot reach the Stowge server right now. Check that it is running, then try again.");
    }

    throw new Error(hasDetail ? String((payload as { detail: unknown }).detail) : `HTTP ${res.status}`);
  }

  return payload as T;
}

const inFlightGets = new Map<string, Promise<unknown>>();

/** GET that shares one in-flight request between callers asking for the same path at the same
 *  time (e.g. the sidebar, the mobile drawer and the Items page all wanting `/api/tags` on mount).
 *  Nothing is cached once the request settles, so a later call always fetches fresh data. Each
 *  caller gets its own copy, so one caller changing the result cannot affect another. */
export function apiGetShared<T>(path: string): Promise<T> {
  let pending = inFlightGets.get(path) as Promise<T> | undefined;
  if (!pending) {
    const request: Promise<T> = apiRequest<T>(path).finally(() => {
      if (inFlightGets.get(path) === request) inFlightGets.delete(path);
    });
    pending = request;
    inFlightGets.set(path, request);
  }
  return pending.then((value) => (value !== null && typeof value === "object" ? structuredClone(value) : value));
}
