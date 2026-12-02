// Small pure helpers for the phone app (no screens, so they are easy to test).
// Where it fits: PhoneApp.jsx and its screens import these for money words, which tabs a person sees, and where a notification leads.
// Rules: the server decides what a person may do; the tabs here only hide what the role cannot open anyway.

/** Same rule as the server: "*" holds everything, or the exact name (with or without a ":scope"). */
export function can(perms, name) {
  if (!Array.isArray(perms)) return false;
  return perms.some((p) => p === "*" || p === name || p.startsWith(`${name}:`));
}
export const canAny = (perms, names) => names.some((n) => can(perms, n));

export const LISTING_PERMS = ["listings.listing.read", "listings.listing.create", "listings.listing.update"];

/** The bottom bar for a role: Home and Me always; the others only when the role can open them. */
export function tabsFor(perms, type) {
  const tabs = [{ id: "home", label: "Home", icon: "house" }];
  if (canAny(perms, ["crm.lead.read", "crm.message.reply"])) tabs.push({ id: "inbox", label: "Messages", icon: "message-square" });
  if (canAny(perms, ["hotel.booking.read", "hotel.calendar.read"])) tabs.push({ id: "bookings", label: "Bookings", icon: "calendar-days" });
  if (canAny(perms, LISTING_PERMS) && type !== "hotel") tabs.push({ id: "listings", label: "Listings", icon: "building-2" });
  tabs.push({ id: "me", label: "Me", icon: "user" });
  return tabs;
}

/** Paisa to words: Rs. 12,500 or Rs. 12,500.50. */
export function rs(paisa) {
  const v = Number(paisa || 0) / 100;
  return `${v < 0 ? "−" : ""}Rs. ${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

/** A notification's link (/business/inbox, /business/leave…) to the phone tab it belongs to; null = stay where you are. */
export function tabForLink(link) {
  const l = String(link || "");
  if (/\/(inbox|leads|messages)/.test(l)) return "inbox";
  if (/\/(bookings|frontdesk|hotel|calendar)/.test(l)) return "bookings";
  if (/\/(listings|property)/.test(l)) return "listings";
  if (/\/(people|payroll|leave|attendance|documents|payslips)/.test(l)) return "me";
  return null;
}

/** "2 min ago", "3 h ago", "yesterday", or the date. */
export function ago(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return new Date(t).toISOString().slice(0, 10);
}

/** Checks the leave form before it is sent; returns a sentence or "". */
export function leaveProblem({ typeId, from, to }) {
  if (!typeId) return "Pick the kind of leave.";
  if (!from) return "Pick the first day.";
  if (!to) return "Pick the last day.";
  if (to < from) return "The last day cannot be before the first day.";
  return "";
}

/** The words for a leave or booking status. */
export const STATUS_WORD = { pending: "Waiting", approved: "Approved", rejected: "Not approved", cancelled: "Cancelled", confirmed: "Confirmed", checked_in: "In the hotel", checked_out: "Left", published: "Live", in_review: "Being checked", draft: "Draft", paused: "Paused", sold: "Sold", rented: "Rented", rejected_listing: "Not approved" };
export const statusWord = (s) => STATUS_WORD[s] || String(s || "").replace(/_/g, " ");

/** Phone number to a tap-to-call link; empty when there is none. */
export const telHref = (p) => { const d = String(p || "").replace(/[^\d+]/g, ""); return d.length >= 6 ? `tel:${d}` : ""; };

/** The business a person had open last (kept on this phone) if they still belong to it, else their first. */
export function pickWorkspace(workspaces, wanted) {
  if (!Array.isArray(workspaces) || !workspaces.length) return null;
  return workspaces.find((w) => w.id === wanted) || workspaces[0];
}
