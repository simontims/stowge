import type { CurrentUser } from "./types";

/** Custom DOM event fired whenever a request returns 401. App.tsx listens to
 *  this to clear user state and show the LoginPage. */
export const UNAUTHORIZED_EVENT = "stowge:unauthorized";
export const OFFLINE_EVENT = "stowge:offline";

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
  if (!isMutation) return sendRequest<T>(path, init);
  // A GET started after a mutation must never join a GET that began before it (it could return
  // pre-mutation data), so forget in-flight GETs both before sending and once the mutation settles.
  inFlightGets.clear();
  try {
    return await sendRequest<T>(path, init);
  } finally {
    inFlightGets.clear();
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
      throw new Error("Cannot reach the Stowge server right now. Check that it is running, then try again.");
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
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT)); // → App.tsx shows LoginPage
    const detail =
      typeof payload === "object" && payload && "detail" in payload
        ? String((payload as { detail: unknown }).detail)
        : "Session expired. Please sign in again.";
    throw new Error(detail);
  }

  if (!res.ok) {
    const hasDetail = typeof payload === "object" && payload !== null && "detail" in payload;
    // The API answers 502 with a `detail` when the AI provider refuses a request: the server is
    // fine, so show that error. A proxy's own 502 has no `detail` and does mean the server is down.
    const isUpstreamError = res.status === 502 && hasDetail;
    if (!isUpstreamError && (res.status === 502 || res.status === 503 || res.status === 504)) {
      window.dispatchEvent(new Event(OFFLINE_EVENT));
      throw new Error("Cannot reach the Stowge server right now. Check that it is running, then try again.");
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
