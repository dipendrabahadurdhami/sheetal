// turnstile-check: read-only. Lists the Cloudflare Turnstile widgets of the account that owns the site's zone (allowed domains, mode),
// through the Setup-center Cloudflare connection, so a stuck robot check can be explained. Prints no secret.
//     npx tsx scripts/turnstile-check.ts
import { PrismaClient } from "@prisma/client";
import { loadConfig, loadEnvFiles } from "@sheetal/platform/core/config";
import { Vault } from "@sheetal/platform/auth/vault";
import { IntegrationService, PLATFORM } from "@sheetal/platform/integrations/service";

const quiet = { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return quiet; }, level: "silent" } as never;
loadEnvFiles();
const cfg = loadConfig(process.env, "business");
const db = new PrismaClient({ datasources: { db: { url: cfg.DATABASE_URL } } });

async function main(): Promise<number> {
  const svc = new IntegrationService({ db: db as never, vault: new Vault(cfg.SECRETS_KEY, cfg.NODE_ENV === "production"), env: cfg.NODE_ENV === "production" ? "production" : "development", log: quiet });
  const r = await svc.resolve(PLATFORM, "cloudflare").catch(() => null);
  const token = r?.secrets.get("apiToken"), zoneId = r?.config.zoneId as string | undefined;
  if (!token || !zoneId) { console.error("No live Cloudflare connection."); return 1; }
  const get = async (url: string) => (await fetch(`https://api.cloudflare.com/client/v4${url}`, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<{ success: boolean; result: unknown; errors: { message: string }[] }>;
  const zone = await get(`/zones/${zoneId}`);
  const acct = (zone.result as { account?: { id: string } })?.account?.id;
  console.log("zone ok:", zone.success, "account found:", !!acct);
  if (!acct) return 1;
  const w = await get(`/accounts/${acct}/challenges/widgets`);
  if (!w.success) { console.log("widgets: not allowed with this token:", w.errors.map((e) => e.message).join("; ")); return 0; }
  for (const x of w.result as { sitekey: string; name: string; domains: string[]; mode: string; bot_fight_mode: boolean; clearance_level: string }[])
    console.log(`widget "${x.name}" key ${x.sitekey.slice(0, 6)}… mode=${x.mode} domains=${x.domains.join(",")} clearance=${x.clearance_level}`);
  return 0;
}
main().then((c) => db.$disconnect().then(() => process.exit(c)), async (e) => { console.error(String(e)); await db.$disconnect(); process.exit(1); });
