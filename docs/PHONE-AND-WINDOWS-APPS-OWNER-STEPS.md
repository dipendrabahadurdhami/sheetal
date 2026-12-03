# Phone app, Windows app and notifications: what is built and what you must create

Everything below that needs your own account is marked **YOU**. Never send a key in chat or email, and never put one in a file in the project: paste it only in the screens named here.

## What is built and live (2 Dec 2026)
- **Notifications on phones and browsers.** The server remembers each device, each person has an on/off switch (Me → Notifications), and every bell notice can also be pushed. Live, but it sends nothing until the keys below are pasted.
- **Phone app at `sheetalproperty.com/business/m`.** Sign in, Home, Messages (leads, reply), Bookings, Listings, and **Me**: check in and out, ask for leave, my payslips (PDF), my documents. Works in any phone browser today.
- **Android app project** now opens that phone app and can register for push (built into the project, not yet into an installable file).
- **Windows app** shows new notifications as Windows pop-ups (it checks every minute while you are signed in) and shows the unread count in its title.

## YOU: Firebase (Android push)
1. Go to https://console.firebase.google.com and create a free project (any name, for example "Sheetal").
2. In the project, add an **Android app** with the package name `com.sheetalproperty.business`.
3. Download `google-services.json`. Put it in `native/android/business/android/app/` on your computer (it is ignored by git; do not commit it).
4. Project settings → Service accounts → **Generate new private key**. Open the downloaded file and copy everything.
5. In Super Admin → Setup center → **Push notifications**: paste the Project ID and the whole file in "Firebase service account". Save, press Test, then Go live.

## YOU: Web Push (browsers and the website)
1. On your computer run `npx web-push generate-vapid-keys` (it prints a public and a private key).
2. In Setup center → **Push notifications** paste the public key, the private key, and the contact `mailto:support@sheetalproperty.com`. Save, Test, Go live.

## YOU: the installable Android file (APK)
- Needs your Google Play developer account (or send the APK by hand), and your signing key `native/sheetal-release.keystore` with its password in `native/keystore.env` (both stay on your computer, out of git; keep a safe copy, every update must use the same key).
- Then on your computer, in `native`: `npm install`, then `npm run android:build`. The APK appears in `native/out/`.

## Notes
- The Windows app has no browser push service, so it checks the bell instead. Nothing for you to set up; it needs the next Windows installer build (`npm run desktop:build` in `native`).
- To see staff self-service today: open `sheetalproperty.com/business/m` on a phone, sign in, tap **Me**.

## Downloads (3 Dec 2026)
- **Android 1.1.0** (both apps) is built and signed with the same key as 1.0.0, but **not yet published** (the files are in `native/out/` of the build copy; /app still offers 1.0.0). **Sheetal Business was rebuilt with push** after `google-services.json` was added (Sheetal Property has no push). It is not tested on a real phone, and it only receives notifications after the Firebase service account is saved in Setup center (see "Firebase" above, steps 4 and 5).
- **Windows stays at 1.0.0.** Smart App Control on the build PC blocks the installer build because nothing is code-signed. It was not switched off.
- **YOU: Windows code-signing certificate** (or Microsoft Trusted Signing). It removes the "unknown publisher" warning and lets the build run.
- **YOU: Apple Developer account** (paid, yearly) is needed for real Mac and iPhone apps. Until then people use Add to Dock / Add to Home Screen, described on /app.
