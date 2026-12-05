# Dukaan Khata Backend

Express REST API and MongoDB for the [Dukaan Khata frontend](../frontend/README.md). Run these commands from this folder.

## Run locally

Use Node.js 22.13 or newer. The commands below use PowerShell on Windows. In shells without `npm.cmd` and `npx.cmd`, use `npm` and `npx`.

Use local MongoDB or create a **Free** deployment in Atlas. In Atlas, create a database user, add your development IP under Network Access and copy the driver connection string into `MONGODB_URI`. Use the database name `dukaan-khata` in the URI. URL-encode any reserved characters in your database password. [MongoDB Atlas free deployment](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/)

```powershell
npm.cmd ci
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

Paste the generated value into `JWT_SECRET` in `.env`. For a physical phone, set `PUBLIC_URL` to the API’s LAN address, for example `http://192.168.1.10:4000`. For share links that work outside your Wi-Fi, use the deployed HTTPS URL.

```powershell
npm.cmd run seed   # optional, use on a development database
npm.cmd start
```

The development account is `03000000123` with PIN `4567`. The health endpoint is `GET /health`. Use a fresh database for public deployment so the sample account is absent.

If you use the bundled local Windows setup, run `npm.cmd run dev` from this folder. This starts the MongoDB executable in `.local-db/bin/` if port 27017 is free and stores its ledger under `.local-db/data/`. Set `MONGO_LOCAL_BINARY` if your MongoDB executable lives elsewhere. For Atlas or a separately running MongoDB instance, use `npm.cmd start`.

## Deploy the API

Set the service root directory to `backend/` when deploying the full repository. If you deploy the backend folder on its own, use its root directory.

| Service | Build command | Start command |
| --- | --- | --- |
| Render Web Service | `npm ci` | `npm start` |
| Railway | `npm ci` | `npm start` |

Connect your repository, select a Node 22.13+ runtime and set `MONGODB_URI`, `JWT_SECRET` and `PUBLIC_URL` in the host environment. Set `PUBLIC_URL` to the public HTTPS origin and use the port supplied by the host. Set `TRUST_PROXY` only to the number of trusted proxy hops confirmed for your deployment so IP-based rate limits see the correct client IP. Set the health check path to `/health`. [Render Express guide](https://render.com/docs/deploy-node-express-app) · [Railway start command](https://docs.railway.com/deployments/troubleshooting/no-start-command-could-be-found)

## Verification

```powershell
npm.cmd test
```

## Offline sync

`POST /sync` takes up to 100 operations and a nullable `lastSyncedAt` cursor. Every operation includes the collection, action, client ID, mutation ID, client creation and update timestamps, and its record data. The API applies the newest version per shop, collection and client ID. Backup `restore` operations only insert IDs missing from the server. The endpoint returns `confirmed`, `rejected`, `changes` and the next `lastSyncedAt`. The server-side cursor also tracks deletes, which remain stored as tombstones.

The [frontend integration tests](../frontend/README.md#verification) run this endpoint against a disposable MongoDB database.

## Cache and capacity

Monthly report results are cached in memory per shop and month for up to 20 seconds after calculation. Concurrent requests for the same report share one database calculation. Ledger writes and account deletion clear that shop's cached reports. Authentication and sync responses are checked on each request and the API sends `Cache-Control: no-store`.

Measure capacity on a staging environment with representative ledger sizes, sign-in and reconnect bursts, and a mix of sync reads and writes. Watch request errors and p95 latency alongside Node memory, CPU and MongoDB connection usage. The in-memory cache, account write locks and rate counters are local to one API process. Before using multiple replicas, coordinate write locking and rate limits across replicas and add shared report invalidation.

Use `GET /health` for process liveness and `GET /health/ready` for a MongoDB readiness check. The latter returns 503 if the API cannot reach the database. Configure an alert for sustained failures on the staging or production host.

The authenticated `GET /ledger/activity` endpoint returns up to 50 recent server-applied changes for the signed-in shop. Ledger records retain up to 20 change events each. The activity is written with the same database update as the ledger change. It starts with changes made after this update and is separate from transactions returned by sync.

## Staff access

The owner opens **Settings → Staff access**, enters the employee's name and shares the one-time code with them. The employee signs into their own Dukaan Khata account and joins under the same screen. Codes expire after 24 hours. Staff can view the shared ledger and create transactions against existing customers and suppliers while online. Each staff transaction appears under their invitation name in the owner's activity. Only the owner can edit, delete, export backups and revoke staff access to the shop. A staff account's personal ledger is separate from the shared shop.

## Production launch

1. Provision MongoDB with access restricted to the backend, enable automated backups, and test a restore to a separate database. Use the actual backup retention in `BACKUP_RETENTION_DAYS`. Keep this backend at one replica for now so account deletion and ledger writes use the same per-account lock.
2. Deploy the API with `NODE_ENV=production`, a public HTTPS `PUBLIC_URL`, a generated `JWT_SECRET`, and a monitored `SUPPORT_EMAIL`. Set `TRUST_PROXY` to match your hosting topology. Point `/health` checks at the public service.
3. Create a Twilio Verify service and set `TWILIO_VERIFY_SERVICE_SID`, `TWILIO_API_KEY_SID`, and `TWILIO_API_KEY_SECRET` on the backend only. Configure SMS delivery for Pakistan, then verify actual delivery and PIN recovery using your own test number. Production startup requires these settings. Existing unverified accounts need their original PIN plus SMS verification before syncing.
4. Use the hosted `/privacy` URL for the store privacy-policy fields and `/account-deletion` for the Google Play account-deletion link. Verify both URLs from outside the development Wi-Fi. In-app deletion is in **Settings → Delete account**. Never run the sample seed on this database.

For local verification tests, you can run the backend with `NODE_ENV=test`, `BIND_HOST=127.0.0.1` and a numeric `TEST_SMS_CODE`. Point `DUKAAN_ACCOUNT_TEST_API` at that API and set `DUKAAN_TEST_SMS_CODE` to the same code before running backend tests. The fake code is unavailable in production.

The backend passed unit tests and an end-to-end API check against MongoDB on Windows.
## WhatsApp inbox pilot

The pilot connects one existing Dukaan Khata account to one Meta WhatsApp Business number. **Settings → WhatsApp inbox** shows the latest 100 new text messages and refreshes while open. It reads incoming texts and eligible outgoing echoes. Old chats are not imported.

### Shared shop management bot

Set up a dedicated WhatsApp Cloud API sender for the shared bot. Its phone ID must differ from the customer inbox sender. Configure the `WHATSAPP_BOT_*` settings in the server environment and subscribe the bot account to the `messages` webhook on the same Meta app and signing secret. Enable the bot only when its credentials and public HTTPS webhook are ready.

Every shop owner uses **Settings → Manage shop on WhatsApp**. The app generates a one-time, ten-minute link and opens WhatsApp with a draft. The owner sends the draft from the same verified number used for sign-in. The bot answers `HELP` and `BALANCE`; commands such as `SALE 500` or `UDHAAR Ali | 500` create a draft. Sending the returned `SAVE` code confirms it. Entries sync to the shop on the next app sync. Delete, edit, backup and staff permissions are managed inside the app. Unlinking or resetting the account PIN invalidates the WhatsApp link. The bot responds to inbound WhatsApp messages and uses the cloud ledger, so its view excludes entries awaiting sync.

### Customer inbox connection

1. Use an existing verified Dukaan Khata account as the pilot shop. In the hosted backend environment, set `WHATSAPP_SHOP_PHONE` to the pilot's Dukaan Khata login phone. This can differ from the WhatsApp Business number.
2. Under the connected Meta app, copy the WhatsApp Business Account ID and Phone Number ID into `WHATSAPP_BUSINESS_ACCOUNT_ID` and `WHATSAPP_PHONE_NUMBER_ID`. Set `WHATSAPP_APP_SECRET` to the Meta app secret and generate a private `WHATSAPP_VERIFY_TOKEN`. Keep both values in the backend environment.
3. Deploy the API. Set the Meta callback URL to `https://<api-host>/webhooks/whatsapp` and provide the same verify token. Subscribe the app to the WhatsApp Business account and its `messages` webhook field. To keep using the same number in WhatsApp Business and receive sent-message echoes, complete Meta's eligible Coexistence onboarding and subscribe to `smb_message_echoes`.
4. Send a fresh text to the connected business number from a different WhatsApp account. Open the pilot shop's inbox and confirm it appears once. With Coexistence enabled, send a text back from WhatsApp Business and confirm it appears as sent.

[Meta Coexistence setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) · [Meta webhook setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)

### Weekly customer reminders

Complete the pilot connection and webhook first. In Meta, obtain an approved template for unpaid purchases from the shop with two positional body variables in this order: customer name, amount including `Rs`. Include a reply-STOP instruction in the template. Set the template name, language, supported Graph version and server-only access token in the host environment. Set `WHATSAPP_REMINDERS_ENABLED=true` only after live verification. The default schedule is Friday at 6 PM Pakistan time. Change the weekday (Sunday=0) or hour (0–23) in the backend environment.

Use this only for the shop's own purchase reminders. WhatsApp prohibits debt-collection services and requires recipient opt-in and approval for business-initiated templates. [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)

In a customer's ledger, enable **Weekly WhatsApp reminder** after the customer agrees. The scheduler checks the synced balance and attempts at most one reminder per phone per week. A customer can reply `STOP` or `بند` to opt out. Sync any recent payments before the reminder window. A failed or unconfirmed provider request is recorded without another attempt in the same week, so an ambiguous timeout does not send a duplicate. This pilot requires a continuously running backend during the scheduled hour.
