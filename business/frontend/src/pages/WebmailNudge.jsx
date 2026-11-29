// A one-time card for owners: "Set webmail passwords so you can always read sign-in codes" (app experience brief 2.6).
// Where it fits: BusinessApp.jsx puts it in the Shell's banner slot, for the owner only.
// How it works: GET /mail lists the mailboxes this person can see, each with `webmail` (has its own password). When an active one has none,
// the card shows with the addresses and a button to Settings → Domain and email, where the owner opens a mailbox and uses "Make one".
// "Later" hides it on this device for this business. Rules: it never sets or suggests a password itself; any error just hides the card.

import React, { useEffect, useState } from "react";
import { Link } from "@sheetal/shared/core/router";
import { bizApi } from "@sheetal/sdk/client";
import { Button } from "@sheetal/shared/core/ui";
import { Icon } from "@sheetal/shared/core/icons";

const keyOf = (tenantId) => `sheetal.webmailNudge.${tenantId}`;

/** The mailboxes still without a webmail password (active ones only). Kept apart so it can be tested. */
export function boxesWithoutWebmail(overview) {
  if (!overview?.canManage) return [];
  return (overview.mailboxes || []).filter((m) => m.active !== false && !m.webmail).map((m) => m.address);
}

export function WebmailNudge({ tenantId, isOwner, api = bizApi }) {
  const [boxes, setBoxes] = useState([]);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(keyOf(tenantId)) === "later"; } catch { return false; } });

  useEffect(() => {
    if (!isOwner || hidden) return undefined;
    let gone = false;
    api("GET", "/mail").then((r) => { if (!gone) setBoxes(boxesWithoutWebmail(r.data)); }).catch(() => {});
    return () => { gone = true; };
  }, [api, tenantId, isOwner, hidden]);

  if (!isOwner || hidden || !boxes.length) return null;
  const later = () => { try { localStorage.setItem(keyOf(tenantId), "later"); } catch { /* private window: hide for now only */ } setHidden(true); };
  return (
    <div className="pf-branchbar" role="status">
      <Icon name="mail" size={16} />
      <span><b>Set webmail passwords so you can always read sign-in codes.</b> Without one, {boxes.slice(0, 3).join(", ")}{boxes.length > 3 ? ` and ${boxes.length - 3} more` : ""} can't be opened at /mail.</span>
      <Link to="/business/domains" className="btn btn-sm">Set them</Link>
      <Button size="sm" variant="ghost" onClick={later}>Later</Button>
    </div>
  );
}
