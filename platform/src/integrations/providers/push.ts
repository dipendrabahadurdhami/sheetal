// Push notifications as an integration: the Firebase project (Android) and the Web Push key pair (browsers), pasted by the owner in Setup center.
// Where it fits: platform scope. platform/src/push/keys.ts reads the saved values once the connection is live.
// Rules: no network call to a push service is made by the test (a real push needs a real device); it checks the shape of what was pasted and, for
// Firebase, that Google accepts the service account (one token request). Secrets never appear in a message.

import { check, safeMessage } from "../fields.js";
import type { IntegrationContext, IntegrationSpec, TestResult } from "../types.js";
import { BaseIntegration, USUAL_STEPS, probe } from "./base.js";
import { accessToken, parseServiceAccount } from "../../push/fcm.js";
import { vapidLooksRight } from "../../push/webpush.js";

export class PushIntegration extends BaseIntegration {
  readonly spec: IntegrationSpec = {
    id: "push", name: { en: "Push notifications" }, group: "messaging", icon: "bell", scopes: ["platform"], modes: ["live"], documents: [], steps: USUAL_STEPS,
    capabilities: ["push.send"], fallback: "none", built: true,
    fields: [
      { key: "fcmProjectId", label: { en: "Firebase project id" }, help: { en: "Firebase console → Project settings → General → Project ID. Needed for the Android app." }, pattern: "[a-z][a-z0-9-]{4,60}", message: "A Firebase project id has small letters, numbers and dashes." },
      { key: "fcmServiceAccount", label: { en: "Firebase service account (the whole .json file)" }, help: { en: "Firebase console → Project settings → Service accounts → Generate new private key. Open the downloaded file and paste everything." }, secret: true, maxLength: 8000 },
      { key: "vapidPublicKey", label: { en: "Web Push public key" }, help: { en: "For browsers and the website. Run: npx web-push generate-vapid-keys (or any VAPID key maker)." }, pattern: "[A-Za-z0-9_-]{80,100}", message: "The public key is about 87 letters and numbers." },
      { key: "vapidPrivateKey", label: { en: "Web Push private key" }, secret: true, maxLength: 100 },
      { key: "vapidSubject", label: { en: "Web Push contact (mailto:…)" }, pattern: "mailto:[^\\s@]+@[^\\s@]+", message: "Write it as mailto:support@yourdomain" },
    ],
    guide: [
      { title: "Android (Firebase)", body: "Create a free Firebase project, add an Android app with the package name com.sheetalproperty.business, download google-services.json (it goes into the app build, not here), then in Project settings → Service accounts press Generate new private key and paste that whole file into the service account box. Paste the Project ID too.", links: [{ label: "Firebase console", url: "https://console.firebase.google.com" }] },
      { title: "Website and browsers (Web Push)", body: "Make one key pair with the command npx web-push generate-vapid-keys. Paste the public key and the private key here, and a contact like mailto:support@sheetalproperty.com. Keep the private key secret." },
    ],
  };

  async test(ctx: IntegrationContext): Promise<TestResult> {
    const vapidPub = ctx.config.vapidPublicKey, vapidPriv = ctx.secrets.get("vapidPrivateKey");
    const sa = ctx.secrets.get("fcmServiceAccount");
    if (!vapidPub && !vapidPriv && !sa) return { ok: false, checks: [check("Details", false, "Save the Android or the Web Push details first.")] };
    return probe(async () => {
      const checks = [];
      if (vapidPub || vapidPriv) {
        checks.push(vapidPub && vapidPriv && vapidLooksRight({ publicKey: vapidPub, privateKey: vapidPriv })
          ? check("Web Push keys", true, "Both keys look right.")
          : check("Web Push keys", false, "The public and the private key must both be filled and come from the same key maker."));
      }
      if (sa) {
        const acc = parseServiceAccount(sa);
        if (!acc) checks.push(check("Firebase file", false, "That is not a Firebase service account file. Paste the whole .json file."));
        else {
          const token = await accessToken(acc, ctx.fetch).catch(() => null);
          checks.push(check("Firebase", !!token, token ? "Google accepted the Firebase file." : safeMessage("Google did not accept the Firebase file. Download a new private key and paste it again.", [sa])));
        }
      }
      return checks;
    });
  }
}
