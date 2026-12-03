// Sign-in and sign-up from inside the business panel (no trip to the website): the same Sheetal account, through the website API.
// Where it fits: BusinessStart.jsx (the signed-out page: plans first, then sign in or create an account, then the emailed code).
// How it works: the website API's address is VITE_SITE_API_URL, or worked out from the business API's (api-business. → api., :4001 → :4000).
// Guarded forms (login, register, forgot-password) carry the robot-check token like the website's forms. A finished sign-in saves the
// token under "sheetal_token", the key the website and the panels share, so one sign-in covers all of them.

import { needsRobot, robotToken } from "@sheetal/shared/core/robot";

const BIZ = (import.meta.env.VITE_BUSINESS_API_URL || "").replace(/\/+$/, "");
export const SITE_API = (import.meta.env.VITE_SITE_API_URL || BIZ.replace("//api-business.", "//api.").replace(":4001", ":4000")).replace(/\/+$/, "");

export async function siteCall(method, path, body) {
  if (!SITE_API) throw new Error("The website API isn't connected.");
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (needsRobot(method, path)) {
    const t = await robotToken(SITE_API);
    if (t) headers["x-captcha"] = t;
  }
  let res;
  try { res = await fetch(`${SITE_API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(json?.message || "Something went wrong.");
    e.status = res.status; e.errors = json?.errors; e.code = json?.code;
    throw e;
  }
  return json;
}

/** Saves the sign-in from an answer carrying the token. */
export function keepSignIn(res) {
  const token = res?.data?.token || res?.token;
  if (!token) throw new Error(res?.message || "Sign-in failed.");
  try { localStorage.setItem("sheetal_token", token); } catch { /* storage off */ }
  return token;
}

// "Continue with Google": the website API sends the person to Google and back to /business/ with the answer after the # in the address.
const GOOGLE_KEY = "sheetal_google_pending";
const GOOGLE_ERRORS = {
  cancelled: "You cancelled the Google sign-in. You can try again, or use your email and password.",
  expired: "That sign-in took too long or was already used. Tap Continue with Google again.",
  unverified: "Google says this email address is not verified, so we could not sign you in.",
  staff: "Sheetal staff sign in with their email and password, not with Google.",
  suspended: "This account is suspended. Please contact Sheetal support.",
  off: "Sign in with Google is not available right now. Please use your email and password.",
  failed: "Google sign-in did not work. Please try again, or use your email and password.",
  noemail: "Your Facebook account did not give us an email address. Please create your account with your email.",
  exists: "This email already has a Sheetal account. Sign in with its password or with Google.",
};

/** Not offered inside our phone apps: Google refuses sign-in from an app's built-in web view. */
export const canUseGoogle = () => !!SITE_API && !window.Capacitor?.isNativePlatform?.() && !/; wv\)/.test(navigator.userAgent);

export function goGoogle(business = {}, provider = "google") { // "google" or "facebook"
  try { sessionStorage.setItem(GOOGLE_KEY, "1"); } catch { /* storage off */ }
  const q = new URLSearchParams({ from: "business" });
  if (business.type) q.set("type", business.type);
  if (business.name) q.set("name", business.name);
  window.location.assign(`${SITE_API}/auth/${provider}/start?${q}`);
}

/** Read once when the panel opens. A token is only accepted if this tab started the sign-in, so a link can't sign someone into another account. */
export const googleError = (() => {
  if (typeof window === "undefined") return "";
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = h.get("google_token"), error = h.get("google_error");
  if (!token && !error) return "";
  window.history.replaceState(null, "", window.location.pathname); // take the token out of the address bar and the history
  let started = false, pick = null;
  try { started = sessionStorage.getItem(GOOGLE_KEY) === "1"; sessionStorage.removeItem(GOOGLE_KEY); pick = sessionStorage.getItem("sheetal_pick_pack"); } catch { /* storage off */ }
  if (token && started) {
    keepSignIn({ token });
    window.location.replace(pick ? "/business/plans" : "/business/"); // load again, signed in
    return "";
  }
  const said = GOOGLE_ERRORS[error] || GOOGLE_ERRORS.failed;
  if (h.get("via") !== "facebook" || error === "exists") return said;
  return said.replace(/Google/g, "Facebook");
})();

/** The plan picked before signing in, opened on the Plans page right after (Plans.jsx reads and clears it). */
export const PICK_KEY = "sheetal_pick_pack";
export const savePick = (packId, months) => { try { sessionStorage.setItem(PICK_KEY, JSON.stringify({ packId, months })); } catch { /* storage off */ } };
export const takePick = () => {
  try { const v = JSON.parse(sessionStorage.getItem(PICK_KEY) || "null"); sessionStorage.removeItem(PICK_KEY); return v; } catch { return null; }
};
