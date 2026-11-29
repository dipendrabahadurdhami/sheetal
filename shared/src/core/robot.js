// The robot check (Cloudflare Turnstile) for public forms on the website and the business panel's sign-in, done by the API client (website api/client.js, business siteAuth.js).
// How it works: GET /site says the public site key (null = the check is off: nothing loads, nothing changes). When a guarded form is sent,
// a small card shows Cloudflare verifying (with a tick when Cloudflare asks for one) and hands a one-time token, sent in the "x-captcha" header.
// Rules: the same routes as the API's list (website/backend/src/modules/robot/hook.ts); a token is used once; never blocks reading pages.

const TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** The form routes the API checks (POST). Keep in step with ROBOT_ROUTES on the API. */
const GUARDED = [
  /^\/(auth\/)?(login|register|forgot-password)$/,
  /^\/(contact-agent|contact-owner|schedule-tour|requirement-form|agent-requirement-form|contact|demo-request)$/,
  /^\/reviews$/, /^\/invest\/[^/]+$/, /^\/blog\/[^/]+\/comment$/, /^\/jobs\/[^/]+\/apply$/, /^\/post-property$/, /^\/start-free$/, /^\/rent\/pay$/,
];
export const needsRobot = (method, url) => String(method).toUpperCase() === "POST" && GUARDED.some((r) => r.test(url.split("?")[0]));

let keyPromise = null;
/** The public site key while the check is on, else null (asked once per visit). */
function siteKey(apiBase) {
  keyPromise ??= fetch(`${apiBase}/site`, { credentials: "include" }).then((r) => r.json()).then((j) => j?.data?.captcha || null).catch(() => { keyPromise = null; return null; });
  return keyPromise;
}

export function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((ok, fail) => {
    let s = document.querySelector(`script[src="${TURNSTILE}"]`);
    if (!s) { s = document.createElement("script"); s.src = TURNSTILE; s.async = true; document.head.appendChild(s); }
    s.addEventListener("load", () => ok(window.turnstile));
    s.addEventListener("error", () => fail(new Error("The robot check didn't load. Check your internet and try again.")));
  });
}

/** A fresh token for one form, or null when the check is off. A small card shows Cloudflare checking ("Verifying you are human"),
 *  as on other online apps; it closes by itself once passed, and says so plainly if the check fails or takes too long. */
export async function robotToken(apiBase) {
  const key = await siteKey(apiBase);
  if (!key) return null;
  const card = document.createElement("div");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Robot check");
  Object.assign(card.style, { position: "fixed", left: "50%", top: "50%", transform: "translate(-50%,-50%)", zIndex: 2147483000, background: "#fff", color: "#1f1f1f",
    padding: "18px 18px 14px", borderRadius: "14px", boxShadow: "0 12px 40px rgba(0,0,0,.28)", display: "flex", flexDirection: "column", alignItems: "center", gap: "10px",
    width: "min(340px, calc(100vw - 32px))", fontFamily: "inherit", textAlign: "center" });
  const title = document.createElement("b"); title.textContent = "Verifying you are human"; title.style.fontSize = "16px";
  const sub = document.createElement("span"); sub.textContent = "A quick security check by Cloudflare. This takes a few seconds."; Object.assign(sub.style, { fontSize: "13px", color: "#666" });
  const slot = document.createElement("div"); slot.style.minHeight = "65px";
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel";
  Object.assign(cancel.style, { border: "0", background: "transparent", color: "#9D1D21", fontWeight: "600", cursor: "pointer", padding: "4px 8px" });
  card.append(title, sub, slot, cancel);
  document.body.appendChild(card);
  let ts;
  try { ts = await loadTurnstile(); } catch (e) { card.remove(); throw e; }
  return new Promise((ok, fail) => {
    let id = null, over = false;
    const done = (fn, v) => { if (over) return; over = true; clearTimeout(timer); try { if (id != null) ts.remove(id); } catch { /* gone */ } card.remove(); fn(v); };
    const timer = setTimeout(() => done(fail, new Error("The security check took too long. Check your internet and try again.")), 45_000);
    cancel.onclick = () => done(fail, new Error("Security check cancelled."));
    id = ts.render(slot, {
      sitekey: key, appearance: "always", theme: "light", size: "normal",
      callback: (t) => { title.textContent = "Verified"; setTimeout(() => done(ok, t), 250); },
      "error-callback": () => done(fail, new Error("The security check didn't pass. Please try again.")),
      "timeout-callback": () => done(fail, new Error("The security check timed out. Please try again.")),
      "expired-callback": () => done(fail, new Error("The security check expired. Please try again.")),
      "unsupported-callback": () => done(fail, new Error("This browser can't run the security check. Please update it or try another browser.")),
    });
  });
}
