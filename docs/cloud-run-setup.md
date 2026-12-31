# Deploying to Google Cloud Run

The `cloud-run` branch builds into a container (see `Dockerfile`). Google Cloud Build
builds it from GitHub on every push and Cloud Run serves it. Supabase and Backblaze B2
are unchanged.

You only do this setup once. Google's console wording may differ slightly from below.

---

## 1. Create the service, connected to GitHub

1. Open **Cloud Run** in the Google Cloud console. Enable the APIs it asks for
   (Cloud Run, Cloud Build, Artifact Registry, Secret Manager).
2. Click **Deploy container**, then **Service**.
3. Choose **Continuously deploy from a repository** and click **Set up with Cloud Build**.
   - Repository provider: **GitHub**. Sign in and pick `souravsumansourav-netizen/karlengesir`.
   - Branch: `^cloud-run$`
   - Build type: **Dockerfile**, with source location `/Dockerfile`.
4. Service name: `karlengesir`. Region: **asia-south1 (Mumbai)**.
5. Authentication: **Allow public access**. The app has its own login.
6. Billing: **Request-based**. This is the one with the free allowance.
7. Service scaling: **Minimum instances 0**, **Maximum instances 2**.
8. Under **Containers, Volumes, Networking, Security**, set:
   - Container port: `8080`
   - Memory: `1 GiB`, CPU: `1`
   - Request timeout: `300` seconds

## 2. Settings (Variables & Secrets tab, same screen)

**Environment variables.** These are plain values and aren't secret:

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://fkoyahvizzyvnugdpogh.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_fVYYTzb_z23E5mf_sv000g_R62bBNdg` |
| `STORAGE_PROVIDER` | `b2` |
| `B2_BUCKET` | `suman-file-share-2026` |
| `B2_ENDPOINT` | `s3.us-east-005.backblazeb2.com` |
| `B2_REGION` | `us-east-005` |
| `B2_KEY_ID` | `00545f0050660890000000001` |
| `MAX_FILE_SIZE_MB` | `500` |
| `STORAGE_QUOTA_GB` | `9.5` |

**Secrets.** Store these in Secret Manager, never as plain variables:

1. Click **Reference a secret**, then **Create new secret**.
2. Create `SUPABASE_SERVICE_ROLE_KEY` (the `sb_secret_…` key) and
   `B2_APPLICATION_KEY` (the Backblaze application key). Copy each value from your
   `.env.local`.
3. Expose each one as an environment variable with the same name, version `latest`.
4. If the console offers to grant the **Secret Manager Secret Accessor** role to the
   service account, accept it.

Click **Create**. The first build takes about 5–8 minutes. When it finishes you get an
address like `https://karlengesir-xxxxxxxx.asia-south1.run.app`.

## 3. Tell Supabase about the new address

Go to Supabase, then **Authentication → URL Configuration**:

- **Site URL**: your Cloud Run address.
- **Redirect URLs**: add `https://<your-cloud-run-address>/**`

Without this, sign-up confirmation emails and the login callback point at the old site.

Backblaze needs no change, because the bucket's CORS rule already allows any origin
(`cors.json`).

## 4. Stop old images from piling up (keeps storage free)

Go to **Artifact Registry**, then the `cloud-run-source-deploy` repository. Click **Edit**,
then **Cleanup policies**. Add a **Keep most recent versions** policy with a count of `3`.
Turn off **Dry run**.

## 5. Check it

1. Open the Cloud Run address, sign in with a Titan account, then with a regular account.
2. Upload a small file, a file over 20 MB, and a folder. Download and preview a file.
   Open a share link in a private window.
3. If anything fails, open Cloud Run, select `karlengesir`, then **Logs**. The exact error
   is there.

## Costs to know about

- **Free allowance:** compute and requests sit in a monthly free allowance that a small
  team won't exceed. With minimum instances set to 0, nothing runs, and nothing is
  billed, while the site is idle.
- **Cold start:** the first visit after an idle period takes 1–3 seconds while the
  container starts.
- **Downloads:** files are streamed through the server, so they also work on networks
  that block Backblaze. Data sent out of Google is billed per GB beyond a small free
  amount, so heavy downloading is the one thing that could cost money. Your budget
  alert covers it.

## Going back to Cloudflare

The `cloudflare-deploy` and `main` branches are untouched. Once Cloud Run works, you can
disconnect the Cloudflare build so it stops building on every push.

---

## Tracker: daily deadline reminders (9:30 AM)

Each task's owner gets one browser notification every morning listing their open tasks
that are overdue, due today or due tomorrow. It works for shared and private tasks.
Google Cloud Scheduler starts the run, because Cloud Run sleeps when nobody is using it.

### 1. Database
In the Supabase SQL Editor, run `supabase/tracker-reminders.sql` once.

### 2. Keys on Cloud Run
The three values are in your local `.env.local` (generated for you; never commit them).
Open Cloud Run, select `karlengesir`, click **Edit & deploy new revision**, then open
**Variables & Secrets**:

| Name | How | Value |
|---|---|---|
| `VAPID_PUBLIC_KEY` | Environment variable (not secret) | `VAPID_PUBLIC_KEY` from `.env.local` |
| `VAPID_PRIVATE_KEY` | **Reference a secret** → create new | `VAPID_PRIVATE_KEY` from `.env.local` |
| `CRON_SECRET` | **Reference a secret** → create new | `CRON_SECRET` from `.env.local` |

Expose both secrets as environment variables with the same name, version `latest`. Click **Deploy**.

Keep the VAPID keys stable. If they change, everyone has to turn notifications on again.

### 3. The 9:30 AM job
Open **Cloud Scheduler**, enable the API if asked, and click **Create job**:

- Name: `tracker-reminders`. Region: `asia-south1`.
- Frequency: `30 9 * * *`. Timezone: **India Standard Time (Asia/Kolkata)**.
- Target type: **HTTP**.
  - URL: `https://<your-cloud-run-address>/api/cron/reminders`
  - HTTP method: `POST`
  - Add a header. Name: `Authorization`. Value: `Bearer <CRON_SECRET>` (the word Bearer, a space, then the secret).
- Retry config: max retry attempts `3`, attempt deadline `180s`.

Click **Create**, then **Force run** once. In the job's logs you should see a 200 response.
Cloud Run's logs show a line like `[reminders] 2026-12-10 { people: 1, sent: 1, … }`.
A retry on the same day never sends twice.

### 4. Turn it on for each device
Open the Tracker and click the **bell** at the bottom of the sidebar (next to your name), then **Turn on for this device**,
then **Send a test**.

- **iPhone (iOS 16.4 or later):** in Safari tap **Share → Add to Home Screen**. Open FileShare
  from the Home Screen icon, then use the bell in the Tracker. It doesn't work in a normal Safari tab.
- **Android, Windows and Mac browsers:** works directly in the browser.
- **Blocked?** Click the icon next to the address bar, set Notifications to **Allow**, then reload.

## Tracker: reminders at a chosen time (every 30 minutes)

Anyone can set **Remind me** on a task (in the task view or the edit sheet). Only the person
who set it is notified. Times are on the half hour, because the server checks every 30 minutes.

### 1. Database
In the Supabase SQL Editor, run `supabase/tracker-task-reminders.sql` once.

### 2. The 30-minute job
Open **Cloud Scheduler** → **Create job**:

- Name: `tracker-task-reminders`. Region: `asia-south1`.
- Frequency: `*/30 * * * *`. Timezone: **India Standard Time (Asia/Kolkata)**.
- Target type: **HTTP**.
  - URL: `https://<your-cloud-run-address>/api/cron/task-reminders`
  - HTTP method: `POST`
  - Header: Name `Authorization`, Value `Bearer <CRON_SECRET>` (same secret as the 9:30 job).
  - Auth header: **None**.
- Retry config: max retry attempts `1`, attempt deadline `180s`.

Click **Create**, then **Force run** once: you should see a 200. A retried run never sends
the same reminder twice.

## Tracker: forward emails into an inbox (dedicated Gmail)

People forward emails to one Gmail address. When someone opens the Tracker **Inbox** (the ✉ button) or presses **Check now**, the app reads that Gmail straight away, files each email under the person who forwarded it, and archives it. There is no scheduled job. **Add as task** opens the task sheet pre-filled, with the original email attached.

Only emails sent from a registered full-access user's own address are accepted, and Gmail must confirm the sender is genuine (DMARC/DKIM/SPF), so nobody can fake a colleague's address. Nothing is moved or deleted in Gmail: mail stays in the inbox with a "FileShare" label once added, or "FileShare skipped" if it was not accepted.

1. **Supabase:** run `supabase/tracker-inbox.sql` in the SQL Editor.
2. **Create the Gmail account** (for example `yourteam.tracker@gmail.com`). Use it only for this.
3. **Turn on 2-Step Verification** for that account: Google Account → Security → 2-Step Verification.
4. **Create an app password:** Google Account → Security → 2-Step Verification → App passwords (or go to myaccount.google.com/apppasswords). Name it "FileShare Tracker". Google shows a 16-letter password once. Do not paste it anywhere except Cloud Run.
5. **IMAP:** in Gmail → Settings → See all settings → Forwarding and POP/IMAP, make sure IMAP is enabled (it is on by default for new accounts).
6. **Cloud Run** → service `karlengesir` → Edit & deploy new revision → Variables & Secrets, add:
   - `TRACKER_MAIL_USER` = the Gmail address
   - `TRACKER_MAIL_APP_PASSWORD` = the app password (better as a Secret Manager secret)
   Deploy.
7. **Test:** forward any email from your work address to the Gmail address, open the Tracker, click ✉ and press **Check now**.

Notes:
- The email must come *from* the same address you sign in to FileShare with.
- In Outlook, plain **Forward** works; **Forward as attachment** keeps the original perfectly (the app uses the attached email).
- Up to 25 emails are read per check (press Check now again for more); anything larger than 20 MB is skipped.
- Check your company's policy on forwarding internal mail to an outside account.

## Tracker: shared board and AI ordering

1. Run `supabase/tracker-sharing-ai.sql` in the Supabase SQL Editor **before** deploying (the app reads the new tables and the `due_moves` column).
2. In Cloud Run → Edit & deploy new revision → Variables & secrets, add:
   - `GEMINI_API_KEY` — from Google AI Studio (used first; model `gemini-4-hydrogen`).
   - `OPENROUTER_API_KEY` — from openrouter.ai → Keys (used second; free models only).
   - `GROQ_API_KEY` — from console.groq.com (used last).
   Each is used when the one before is near its daily limit or fails; any of them can be left out.
   - Optional: `GEMINI_DAILY_LIMIT` (default 200 calls/day), `OPENROUTER_DAILY_LIMIT` (default 45; free accounts get about 50 a day), `OPENROUTER_MODEL` (default: the best free model it finds), `GROQ_DAILY_LIMIT` (default 95; Groq's free plan allows about 100 a day), `GEMINI_MODEL` (default `gemini-4-hydrogen`), `GEMINI_FAST_MODEL` (default `gemini-3.5-flash-lite`; asked at the same time as the main model and the first answer wins; `off` to ask only the main one), `GROQ_MODEL` (default `openai/gpt-oss-120b`). If a model is retired, the app picks an available one by itself.
3. Without either key the Tracker still works: tasks are ordered by the rule score (deadline, overdue days, deadline moves, age).

Inbox → **Add with AI** sends the forwarded email's subject and up to 6,000 characters of its text (email addresses and phone numbers replaced with placeholders), your category names and today's date. The AI's draft opens in the task form; nothing is saved until you tap Add task. **Get unstuck** sends one task's title, first 600 characters of notes, deadline and finished steps.

What is sent to the AI for ordering: task titles, the first 300 characters of the notes, category name, dates, status, milestone progress and each person's working-style profile. No names or email addresses. On Gemini's free tier, Google may use what is sent to improve its products.

## Ask AI (Files and the Tracker inbox)

1. Run `supabase/ai-chat.sql` in the Supabase SQL Editor (keeps each person's last 5 chats). Without it, Ask AI still works; chats just aren't saved.
2. Uses the same keys as above, in the same order.

How it stays inside the free limits: files are read in the browser. For spreadsheets the AI only gets the column names, types, basic stats and about 12 sample rows; it replies with a calculation that the browser runs on every row, so totals are exact and a 100,000-row sheet costs about the same as a 100-row one. PDFs, Word and text files send at most about 26,000 characters, picking the parts that match the question. Email addresses (and +country-code phone numbers) are hidden before sending. Only questions and answers are saved, never file contents.

## Learning (links → summary + tools)

Run `supabase/learning.sql` once. Optional variables (Cloud Run → Edit & deploy new revision → Variables & secrets):

| Name | What it's for |
|---|---|
| `WEBSHARE_PROXY_URLS` | Your Webshare proxies, comma-separated, exactly as Webshare lists them (`host:port:username:password`) or as `http://username:password@host:port`. Used only when YouTube blocks Cloud Run from reading captions. Residential proxies work best. |
| `SUPADATA_API_KEY` | Supadata free plan key. Reads captions when YouTube can't, and Instagram / TikTok / X posts. |
| `SUPADATA_MONTHLY_CREDITS` | Optional. Your plan's monthly credits (default 100) for the meter on the Learning page. |

Order for each link: YouTube captions → same through a proxy → Supadata → Gemini watches the video (YouTube only). The summary uses the usual AI chain (Gemini → OpenRouter → Groq).

Sharing: on Android, FileShare appears in the share sheet once the app is reinstalled from the home screen. On iPhone, make a Shortcut (Share Sheet → URLs) whose last action is **Open URLs** with `https://<your site>/learning?url=` followed by the shared URL.
