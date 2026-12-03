// "Continue with Facebook": the calls to Meta that let a business connect its own Facebook page without copying ids or tokens.
// Where it fits: GrowthService (Channels page). The Meta app (id, secret, optional Login configuration id) is Sheetal's, set in Admin -> Setup center.
// How it works: the business signs in at Facebook and comes back to /business/channels with a one-time code; the server swaps it for the person's
// token (made long-lived so page tokens don't expire in an hour), lists their pages, and subscribes the chosen page to messages.
// Rules: tokens never reach the browser in the clear; nothing here touches the database.

import { badRequest } from "@sheetal/platform/core/errors";
import type { Fetch } from "@sheetal/backend-core/lib/payments";

const GRAPH = "https://graph.facebook.com/v21.0";
const SCOPES = "pages_show_list,pages_messaging,pages_manage_metadata,business_management";

export interface MetaApp { appId: string; appSecret: string; configId?: string }
export interface Page { id: string; name: string; token: string; ig?: { id: string; name: string } }
type Found = { id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } };

// Instagram is asked for only by its own button: a permission the Meta app does not have would make Facebook refuse the whole sign-in.
export function dialogUrl(app: MetaApp, redirectUri: string, state: string, instagram = false) {
  const q = new URLSearchParams({ client_id: app.appId, redirect_uri: redirectUri, state, response_type: "code" });
  // A Facebook Login for Business app names its permissions in a configuration; otherwise they are asked for here.
  if (app.configId) { q.set("config_id", app.configId); q.set("override_default_response_type", "true"); } else q.set("scope", instagram ? `${SCOPES},instagram_basic,instagram_manage_messages` : SCOPES);
  return `https://www.facebook.com/v21.0/dialog/oauth?${q}`;
}

async function graph<T>(f: Fetch, url: string, init?: RequestInit): Promise<T> {
  const res = await f(url, init);
  const j = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !j) throw badRequest(`Facebook said: ${j?.error?.message ?? `error ${res.status}`}`);
  return j;
}

export async function pagesFor(f: Fetch, app: MetaApp, redirectUri: string, code: string, instagram = false): Promise<Page[]> {
  const fields = instagram ? "id,name,access_token,instagram_business_account{id,username}" : "id,name,access_token";
  const base = { client_id: app.appId, client_secret: app.appSecret };
  const short = await graph<{ access_token: string }>(f, `${GRAPH}/oauth/access_token?${new URLSearchParams({ ...base, redirect_uri: redirectUri, code })}`);
  const long = await graph<{ access_token: string }>(f, `${GRAPH}/oauth/access_token?${new URLSearchParams({ ...base, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token })}`);
  const list = await graph<{ data?: Found[] }>(f, `${GRAPH}/me/accounts?fields=${fields}&limit=100`, { headers: { Authorization: `Bearer ${long.access_token}` } });
  let found = list.data ?? [];
  // Facebook often leaves this list empty for a page held by a business portfolio, although the person ticked it. The token's own
  // record names the ticked pages, so each is then asked for directly.
  if (!found.length) {
    const info = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(f, `${GRAPH}/debug_token?${new URLSearchParams({ input_token: long.access_token })}`, { headers: { Authorization: `Bearer ${app.appId}|${app.appSecret}` } });
    const ids = [...new Set((info.data?.granular_scopes ?? []).filter((s) => s.scope.startsWith("pages_")).flatMap((s) => s.target_ids ?? []))].slice(0, 50);
    found = await Promise.all(ids.map((id) => graph<Found>(f, `${GRAPH}/${encodeURIComponent(id)}?fields=${fields}`, { headers: { Authorization: `Bearer ${long.access_token}` } })));
  }
  return found.filter((p) => p.access_token).map((p) => ({ id: p.id, name: p.name, token: p.access_token!, ...(p.instagram_business_account ? { ig: { id: p.instagram_business_account.id, name: p.instagram_business_account.username || p.name } } : {}) }));
}

export async function subscribePage(f: Fetch, page: Page) {
  await graph(f, `${GRAPH}/${encodeURIComponent(page.id)}/subscribed_apps?subscribed_fields=messages`, { method: "POST", headers: { Authorization: `Bearer ${page.token}` } });
}
