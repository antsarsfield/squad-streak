# Squad Streak

A private workout streak app for you and your mates. Log any workout (gym, running, swimming, football, badminton or anything else) with a photo, the rest of the squad approves or denies it, and your streak keeps going. Approved holidays and sick days protect your streak, and anyone can suggest a session for the others to join, decline or move.

Built the same way as Rep Lab: one web page, one Netlify Function and Netlify Blobs for storage. There's no database to sign up for.

![Architecture](docs/architecture.svg)

## What it does

- **Log a workout:** a photo is required. Pick the activity, today or yesterday, with optional minutes and a note. Photos are shrunk on the phone to 1280px before upload.
- **Approvals:** everyone else sees the post under *Needs your vote* and taps Approve or Deny (with an optional reason). You can't vote on your own posts. By default one approval approves a post; the admin can change this.
- **Streaks:** your streak counts consecutive days that each have an approved workout, an approved holiday, or one of the week's allowed rest days (default 1 per Monday–Sunday week). Today never breaks a streak until it's over. The Streaks tab shows the leaderboard (current, best, workouts this week, today's status) and your last 5 weeks as a calendar.
- **Holidays and breaks:** holiday, sick, injury or other, for up to 21 days at a time. The squad approves them like workouts.
- **Plans:** suggest an activity for a date, time and place. Everyone else answers *I'm in*, *Can't go* or *Another time* (with their own date and time). The person who suggested it can move the session to a suggested time, which asks everyone again. Everyone else gets a notification straight away, then a reminder every hour until they reply in any way. Reminders stop when the session starts or is cancelled, and pause from 22:00 to 08:00.
- **Notifications (optional):** new posts to approve, results, new plans, changed or cancelled plans, and a daily "streak at risk" nudge (default 19:00) if you haven't logged. On iPhone, add the app to the Home Screen first.
- **Admin:** add members, reset passwords, disable, delete or make admin, and set the rules: approvals needed, rest days per week, how many days back you can log, and the longest holiday.

## Deploy on Netlify (about 10 minutes)

1. In Netlify: **Add new site → Import an existing project → GitHub** and pick `squad-streak`. Leave the build settings as they are (they come from `netlify.toml`).
2. **Site configuration → Environment variables**, add:

| Name | Required | Value |
|---|---|---|
| `SESSION_SECRET` | yes | A long random string, 32+ characters. Signs login cookies. Changing it logs everyone out. |
| `ADMIN_USERNAME` | yes | Your username, e.g. `anthony` |
| `ADMIN_PASSWORD` | yes | Your first password. Your admin account is created the first time you log in. Change it in the app afterwards (Me → Account). |
| `PUSH_CONTACT` | optional | Email sent to Apple/Google with notifications. |

3. **Deploys → Trigger deploy**, open the site and log in.
4. **Me → Admin → Add a member** for each friend, then send them their username and password.

Netlify's free tier is plenty for a group of friends. Reminders run as a scheduled function every 15 minutes (about 2,900 calls a month).

## Run it locally

```bash
npm install
npm run dev     # http://localhost:8888, login anthony / devpass123
npm test        # streak rules + a full API run against a local Blobs store
```

## Files

| Path | What it does |
|---|---|
| `public/index.html` | Page shell and all styles |
| `public/app.js` | The app: feed, voting, streaks, plans, holidays, account, admin |
| `public/streak.js` | Streak rules, shared by the app and the tests |
| `netlify/functions/api.mjs` | The server: logins, workouts, photos, votes, holidays, plans, push, admin |
| `netlify/functions/reminders.mjs` | Hourly reminders for unanswered plans, and the daily "streak at risk" nudge |
| `netlify/lib/core.mjs` | Storage, approval rule, dates, safe concurrent updates |
| `netlify/lib/push.mjs` | Web Push with Node's built-in crypto (no extra packages) |
| `scripts/dev.mjs` | Local server with a local Blobs store |
| `tests/` | `node --test` suites |

## Data and privacy

- Only logged-in members can see photos and posts. Photos are served through the API, never publicly.
- Passwords are salted scrypt hashes. Sessions are signed, HttpOnly cookies lasting 30 days. Eight wrong passwords lock an account for 15 minutes.
- Deleting a workout deletes its photo too.

## Design

Dark-first for evening use, following the phone's light/dark setting. One orange for streaks and actions, green for approve, red for deny. Barlow Condensed for numbers and headings, Barlow for text, both self-hosted (SIL Open Font License, see `public/fonts/OFL.txt`). Icons are from [Lucide](https://lucide.dev) (ISC licence), bundled in `public/sprite.svg`.
