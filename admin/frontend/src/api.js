// Calls to the admin API (admin/backend), used by every live admin screen.
// How it works: sends the sign-in token (the same one the website stores); only Sheetal staff get answers.
// Rules: set VITE_ADMIN_API_URL in admin/frontend/.env.local (e.g. http://localhost:4002/v1); without it the panel
// shows sample data only.

import { forget, recall, remember } from "@sheetal/sdk/requests";

const BASE = (import.meta.env.VITE_ADMIN_API_URL || "").replace(/\/+$/, "");

export const adminApiReady = () => !!BASE;
const token = () => { try { return localStorage.getItem("sheetal_token"); } catch { return null; } };
export const signedIn = () => !!token();

// Page memory (02-design-system.md): the last answer to each GET, kept in this tab's memory only, so a page opened before
// draws at once and then refreshes. A write forgets what was remembered under the same section (/admin/billing/... ).
const memoKey = (path) => `admin|${(token() || "").slice(-16)}|${path}`;
/** The last answer to GET `path` in this tab, or undefined. Pages use it as their first state. */
export const seenAdmin = (path) => recall(memoKey(path));

export class ApiError extends Error {
  constructor(status, message, errors) { super(message); this.status = status; this.errors = errors; }
}

/** Tells the panel frame a request started or ended (the same object both times, `d` 1 then -1), so it can show its thin loading line. Browser only. */
const netSignal = (d) => { try { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("sh-net", { detail: d })); } catch { /* no DOM */ } };

export async function adminApi(method, path, body) {
  if (!BASE) throw new ApiError(0, "The admin API isn't connected (VITE_ADMIN_API_URL).");
  const headers = { Accept: "application/json" };
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res, sig;
  try {
    sig = { d: 1 }; netSignal(sig);
    res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  } finally {
    if (sig) { sig.d = -1; netSignal(sig); }
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.message || "Something went wrong.", json?.errors);
  if (method === "GET") remember(memoKey(path), json);
  else forget([path.split("?")[0].split("/").slice(0, 3).join("/")]);
  return json;
}

/** Downloads a file the admin API makes (CSV exports) and saves it under `name`. */
export async function adminDownload(path, name) {
  if (!BASE) throw new ApiError(0, "The admin API isn't connected (VITE_ADMIN_API_URL).");
  const headers = {};
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  const res = await fetch(`${BASE}${path}`, { headers });
  if (!res.ok) { const j = await res.json().catch(() => null); throw new ApiError(res.status, j?.message || "Something went wrong."); }
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
