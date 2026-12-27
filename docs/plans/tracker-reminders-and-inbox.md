# Paused: Tracker reminders + email inbox

Paused on 2026-12-14 to work on a UI feature. To resume, say: **"resume tracker reminders"**.

## Part 1: daily deadline reminders (code done, not pushed)

**Decisions**
- Notify the task's owner. That covers private tasks and shared tasks. No per-space owner.
- One summary per person per day at **9:30 AM IST**: overdue, due today and due tomorrow.
- Web Push (VAPID) plus a service worker, triggered by Google Cloud Scheduler.

**Code** (all of it on branch `tracker-reminders`, not on `cloud-run`)
- `lib/tracker/push.ts`: sends pushes, removes dead subscriptions, builds the IST-date digest.
- `app/api/tracker/push/route.ts`: GET key, POST subscribe, DELETE unsubscribe. `push/test/route.ts` sends a test.
- `app/api/cron/reminders/route.ts`: called by Cloud Scheduler. Requires `Authorization: Bearer CRON_SECRET`.
- `components/tracker/NotifyButton.tsx`: bell in the Tracker top bar. Styles: `.tk-bell`, `.tk-notify*` in `tracker.css`.
- `public/sw.js`, `app/manifest.ts`, `public/icons/*`: PWA pieces (needed for iPhone).
- `middleware.ts` makes `/api/cron/`, `/sw.js` and `/manifest.webmanifest` public.
- `supabase/tracker-reminders.sql` creates the `tracker_push_subscriptions` and `tracker_reminder_log` tables.
- Setup guide: `docs/cloud-run-setup.md`, section "Tracker: daily deadline reminders".

**Status of the user's setup steps** (as of the pause)
- [?] SQL `supabase/tracker-reminders.sql` run in Supabase. Check via REST before pushing.
- [x] VAPID keys added on Cloud Run (the user said so). Confirm `CRON_SECRET` too.
- [?] Cloud Scheduler job `tracker-reminders` (`30 9 * * *`, Asia/Kolkata, POST `/api/cron/reminders`, Bearer header). **Pause it** until the code is deployed, otherwise it returns 404 daily.
- [ ] Push the code, then test with the bell's **Send a test** and the scheduler's **Force run**.

**Verified locally:** digest text, IST midnight rollover, cron auth (401 or pass), valid VAPID signing, bell UI in dark, light and mobile, production build.
**Not verified:** a real notification arriving on a device (needs the tables and a deployed app).

## Part 2: forward emails into a Tracker inbox (design agreed, not built)

- The user forwards by hand from Outlook.
- The app has no custom domain (only `*.run.app`), so use **Postmark Inbound**. It gives an address like `xxxx@inbound.postmarkapp.com`. The free tier is about 100 a month.
- Postmark POSTs JSON or raw email to `/api/tracker/inbound`. Protect it with basic auth or a secret in the URL. Accept only mail whose From matches a registered user's email.
- Store the raw `.eml` in B2 (same as task emails) and add a row to a new `tracker_inbox` table: user, from, subject, snippet, received_at, storage key, status (pending/converted/dismissed), task_id.
- UI: an **Inbox (n)** button in the Tracker header. Each item offers **Add as task**, which opens the existing TaskSheet pre-filled from the email, and **Dismiss**. Dismissed items are deleted after 30 days.
- Optional later: push a notification when an email arrives (reuses Part 1).
- Caveat: company policy on forwarding internal mail ("Classification: Internal").
