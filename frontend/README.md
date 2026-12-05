# Dukaan Khata Frontend

Expo React Native app for Android and iOS. Run these commands from this folder. Start the [backend](../backend/README.md) when you want to test cloud sync or sign in to an existing shop on a new device.

## Run locally

Use Node.js 22.13 or newer. The commands below use PowerShell on Windows. In shells without `npm.cmd` and `npx.cmd`, use `npm` and `npx`.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Set `EXPO_PUBLIC_API_URL` in `.env` to your computer’s LAN IP and port 4000. Connect the computer and phone to the same Wi-Fi and allow inbound traffic to the API port on that trusted network. In the standard Android emulator, use `http://10.0.2.2:4000`. An HTTPS server is the simplest option when testing across networks.

```powershell
npm.cmd start
```

Scan the QR in an **SDK 58-compatible Expo Go** client for the manual ledger, reports and offline queue. A native development build enables speech recognition. Rebuild any existing development client after upgrading the SDK. [Expo Go SDK compatibility](https://docs.expo.dev/troubleshooting/expo-go-version-mismatch/) · [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/)

## Make an Android APK or iOS build

Sign in to your Expo account and configure EAS. Set `EXPO_PUBLIC_API_URL` in the matching EAS environment. Use a deployed HTTPS API for `preview` and `production`. Choose your own Android application ID and iOS bundle ID in `app.config.js` before distributing the app.

```powershell
npx.cmd eas-cli login
npx.cmd eas-cli build:configure
npx.cmd eas-cli build --platform android --profile preview
npx.cmd eas-cli build --platform ios --profile development
```

The Android preview profile produces an installable APK. Use the `development` profile on either platform to test the microphone while developing, then start Metro with `npx.cmd expo start --dev-client`. EAS can compile iOS in the cloud from Windows. A signed physical iPhone build or a TestFlight build requires an Apple Developer account and the relevant signing setup. Use the `production` profile for store builds. [Expo Build setup and signing](https://docs.expo.dev/build/setup/)

Before a store release, deploy the [production backend](../backend/README.md#production-launch), configure `EXPO_PUBLIC_API_URL` to its public HTTPS address in the EAS production environment, and link your Expo and store accounts. The production profile rejects LAN URLs and increments the store build version. Build Android with `npx.cmd eas-cli build --platform android --profile production` and iOS with the same command using `--platform ios`. Test real SMS, PIN recovery, account deletion, notifications, voice entry, offline reconnect, and the share sheet on the resulting device builds before submission.

## Ledger behavior

- Amounts are whole rupees. The amount field accepts English, Urdu and Arabic digits.
- Credit sales count toward sales when entered. Later repayments reduce the outstanding balance. Monthly stock includes purchases made on credit and with cash, so profit is an estimate based on purchases in that month. Months use Pakistan time. Receivable and payable show current balances when browsing prior months.
- A new shop can be created offline. The PIN is kept in the phone's SecureStore for offline unlock and cloud sign-in. Opening an existing shop on a device that hasn't saved its PIN requires internet once. Signing out preserves that shop's SQLite data and sync queue.
- Customers, suppliers, transaction history and reports read from SQLite. Saves commit the record and its queue operation together, so the ledger works across restarts without internet. An upgrade migrates the older AsyncStorage ledger and queue when the shop opens.
- Sync runs on app open and reconnect, sends up to 60 pending operations per request, and retries failures with exponential backoff. Pulls use a server cursor to fetch changes, including soft deletes. The newest client `updatedAt` wins. An operation ID breaks ties.
- A native development or production build schedules deferred sync when the app is suspended. Android and iOS decide the actual background execution time. Opening the app resumes sync after it was force-closed. [Expo background task scheduling](https://docs.expo.dev/versions/v58.0.0/sdk/background-task/#when-are-background-tasks-run)
- **Backup now** shares a readable JSON file from the phone, with the active ledger and the queued operations for recovery. Restore adds missing active rows by ID, preserving records and deletions already present locally or on the server. Keep the backup private.
- Open a customer or supplier ledger and add their WhatsApp number if it is missing. Confirm the contact, tap the WhatsApp action, then review the draft and tap Send in WhatsApp. Use the WhatsApp account already signed in on the phone. Read-only customer ledger links expire after seven days. Anyone with a valid link can see that customer’s ledger, so send it privately.
- On an entry, tap **Bolein** or **Speak** and say a name and an amount, for example `Ali 500`. A native build uses the phone’s speech service. In Expo Go or when the service is unavailable, use the keyboard’s microphone if available, or type the same phrase and tap **Use this entry**. Check the person and amount before confirming. Dictation may require internet depending on the device.
- The optional evening summary is scheduled on the phone for the next seven evenings and refreshed when the app opens or sees new entries. Open the app at least weekly to keep the schedule active. The Friday reminder is scheduled when customers have outstanding balances. Tapping a reminder opens the report or customer ledger.
- Phone plus PIN is the sign-in method. Production requires a verified phone number. A new shop can still keep a local ledger offline while verification is pending. Sign in once with the original PIN to verify an older account, or reset the PIN with an SMS code for a previously verified account.

## Translation review

Every language can be selected during first launch or from settings. Urdu and the Arabic-script regional languages use a right-to-left layout. Roman Urdu and English use a left-to-right layout.

| Locale | Review before public release |
| --- | --- |
| Urdu and Roman Urdu | Confirm shop terminology and spelling with local shopkeepers. |
| Punjabi (Shahmukhi), Sindhi, Pashto and Saraiki | App labels are present, including WhatsApp, staff, account and export screens. Ask native speakers to review the draft text, report summaries and WhatsApp messages. |
| Balochi and Brahui | Draft core screens, report summaries and WhatsApp messages. Some secondary labels currently fall back to Urdu. Native speakers should review and complete these files. |

## Verification

```powershell
npm.cmd test
npm.cmd run check:bundle
```

For the live integration tests, start the API against a disposable MongoDB database and point the tests at it. The tests create temporary shop accounts in that database.

```powershell
$env:DUKAAN_SYNC_TEST_API = 'http://127.0.0.1:4000'
npm.cmd test
Remove-Item Env:DUKAAN_SYNC_TEST_API
```

The live tests cover login, customer and supplier ledgers, monthly reports, sharing and access isolation, undo, and backup restore. They also cover a lost acknowledgment followed by retry, 500 queued SQLite operations, and incremental pulls with last-write-wins edits and tombstones.

For a device smoke test, create a customer and supplier, add credit and payments, and compare the report against the histories. Turn on airplane mode, add an entry and restart the app. Reconnect and verify the pending indicator clears and the history shows one copy. Test the microphone on a development build, then open a customer link from another device and check PDF and Excel sharing from the report.

The Windows verification covered unit tests, the native configuration and both JavaScript bundles. Device testing and signed binaries need the corresponding device and signing setup.
