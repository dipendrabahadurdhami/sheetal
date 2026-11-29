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

/** Where the Cloudflare widget goes: inside the form being sent, just above its button (the button that was pressed, or the form's
 *  submit button). Null when no form can be found; then a small card in the middle of the screen is used. */
function slotInForm() {
  const el = document.activeElement;
  const form = el?.closest?.("form, [role=dialog], .modal, .cform") || null;
  if (!form) return null;
  const btn = (el && el.tagName === "BUTTON" && form.contains(el) ? el : form.querySelector("button[type=submit], .btn-primary")) || null;
  const box = document.createElement("div");
  box.className = "robot-inline";
  Object.assign(box.style, { display: "flex", flexDirection: "column", alignItems: "center", gap: "4px", margin: "8px 0", width: "100%" });
  const anchor = btn?.parentElement && form.contains(btn.parentElement) && btn.parentElement !== form && btn.parentElement.children.length > 1 ? btn.parentElement : btn;
  if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(box, anchor); else form.appendChild(box);
  return box;
}

/** A fresh token for one form, or null when the check is off. Cloudflare's own widget shows inside the form ("Verifying...", then
 *  "Success!"), as on other online apps; it goes away once passed, and failures or slowness are said plainly (never a silent wait). */
export async function robotToken(apiBase) {
  const key = await siteKey(apiBase);
  if (!key) return null;
  let holder = slotInForm(), card = null;
  if (!holder) {
    card = document.createElement("div");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Robot check");
    Object.assign(card.style, { position: "fixed", left: "50%", top: "50%", transform: "translate(-50%,-50%)", zIndex: 2147483000, background: "#fff", color: "#1f1f1f",
      padding: "16px", borderRadius: "14px", boxShadow: "0 12px 40px rgba(0,0,0,.28)", display: "flex", flexDirection: "column", alignItems: "center", gap: "8px",
      width: "min(340px, calc(100vw - 32px))", textAlign: "center" });
    const title = document.createElement("b"); title.textContent = "Verifying you are human"; card.appendChild(title);
    holder = document.createElement("div"); card.appendChild(holder);
    document.body.appendChild(card);
  }
  const slot = document.createElement("div"); slot.style.minHeight = "65px"; holder.appendChild(slot);
  const note = document.createElement("small"); note.textContent = "Security check by Cloudflare"; Object.assign(note.style, { color: "#777", fontSize: "11px" });
  holder.appendChild(note);
  const clear = () => { (card || holder).remove(); };
  let ts;
  try { ts = await loadTurnstile(); } catch (e) { clear(); throw e; }
  return new Promise((ok, fail) => {
    let id = null, over = false;
    const done = (fn, v) => { if (over) return; over = true; clearTimeout(timer); try { if (id != null) ts.remove(id); } catch { /* gone */ } clear(); fn(v); };
    const timer = setTimeout(() => done(fail, new Error("The security check took too long. Check your internet and try again.")), 45_000);
    id = ts.render(slot, {
      sitekey: key, appearance: "always", theme: "light", size: "flexible",
      callback: (t) => setTimeout(() => done(ok, t), 600),
      "error-callback": () => done(fail, new Error("The security check didn't pass. Please try again.")),
      "timeout-callback": () => done(fail, new Error("The security check timed out. Please try again.")),
      "expired-callback": () => done(fail, new Error("The security check expired. Please try again.")),
      "unsupported-callback": () => done(fail, new Error("This browser can't run the security check. Please update it or try another browser.")),
    });
  });
}
