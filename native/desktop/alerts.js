// Notifications for the Windows app (Sheetal Business).
// Where it fits: main.js asks this file what to show. The Windows app is a browser window around the business panel, and Electron has no browser push
// service, so instead of Web Push the program checks the business API's bell (GET /v1/notifications) every minute while the person is signed in, and shows
// each new unread note as a Windows notification. Clicking one opens the page it is about. The person's own on/off switch (Me → Notifications on the
// phone app, or the same switch in the panel) is respected: when push is off for the person, nothing is shown.
// How it works: pure functions, no Electron inside (so they can be tested): newNotes() picks what to show, linkFor() makes a safe address,
// apiBase() is the API address. main.js does the polling, the token read from the page and the Notification itself.
// Rules: only addresses inside sheetalproperty.com are opened; the sign-in token is only sent to the business API address; nothing is stored on disk
// except the ids already shown (in memory).

const API = "https://api-business.sheetalproperty.com/v1";
const SITE = "https://sheetalproperty.com";

const apiBase = () => API;

/** The unread notes not shown yet (oldest first, at most 3 at once; more are folded into one "N new" note). */
function newNotes(list, shown) {
  const fresh = (Array.isArray(list) ? list : []).filter((n) => n && n.id && !n.read && !shown.has(n.id)).reverse();
  if (fresh.length <= 3) return fresh.map((n) => ({ id: n.id, title: String(n.title || "Sheetal").slice(0, 120), body: String(n.message || "").slice(0, 200), link: n.link }));
  return [{ id: fresh[fresh.length - 1].id, title: `${fresh.length} new notifications`, body: "Open Sheetal to see them.", link: "/business/", all: fresh.map((n) => n.id) }];
}

/** A note's link as a full address inside the site, or the panel's start page when it is missing or points elsewhere. */
function linkFor(link) {
  try {
    if (typeof link === "string" && link.startsWith("/") && !link.startsWith("//")) return new URL(link, SITE).href;
    const u = new URL(String(link));
    if (u.origin === SITE) return u.href;
  } catch { /* fall through */ }
  return `${SITE}/business/`;
}

/** The window title with the unread count, e.g. "(3) Sheetal Business". */
const titleWith = (name, unread) => (unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${name}` : name);

module.exports = { apiBase, newNotes, linkFor, titleWith, SITE };
