# Let's Gym

> This branch (`lets-gym`) is Squad Streak rebuilt in the Let's Gym design. Same server, same data, every Squad Streak feature, plus the ones that came with the redesign. `main` is still the original.

A private workout streak app for you and your mates. Log any workout (gym, running, swimming, football, badminton or anything else) with a photo, the rest of the squad approves or denies it, and your streak keeps going. Approved holidays and sick days protect your streak, and anyone can suggest a session for the others to join, decline or move.

Built the same way as Rep Lab: one web page, one Netlify Function and Netlify Blobs for storage. There's no database to sign up for.

![Architecture](docs/architecture.svg)

## How it works

- **Post:** tap the camera button, take a live photo (no gallery uploads) and post. The app stamps the date, time and your name on the photo. Adding a workout type (legs, cardio, football…) and a caption is optional. One post counts per day; extra posts just show in the feed.
- **Pages:** swipe between Feed, Plans, Camera, Streaks and You, or tap the bottom bar. The app opens on the camera.
- **Dual photo:** turn on Dual to take a gym shot, then a selfie that sits in the corner.
- **Approve:** posts show in the feed with Looks real and Doesn't count. One approval from someone else counts by default (admin can change it). You can't vote on your own.
- **Streaks:** the number of days in a row you trained (approved post), took a rest day or had approved time off. A streak starts with a workout; time off can protect one but can't start one. Days run midnight to midnight, UK time.
- **Flags:** question a post that already counts. It keeps counting until someone else (not the poster, the flagger or anyone who was there) checks it. Unchecked flags lapse after 24 hours. 3 flags each per week by default.
- **Freezes:** earn one every 14 sessions and use it to cover today. Train after all and you get it back.
- **Rest today:** say you're resting so the group knows. Rest days are still used automatically if you don't.
- **Rest days:** up to 2 a week, Monday to Sunday, used automatically on days you don't post. They don't carry over; a 3rd missed day in a week resets the streak to 0.
- **Time off:** illness, holiday or injury, 1 to 14 days. Needs a majority yes from the rest of the group; voting closes after 48 hours. Approved days protect the streak and don't use rest days.
- **Friends:** the row of avatars at the top of the feed shows who's trained today (solid ring), who's waiting for votes (dashed), who's on time off and whose streak is at risk (red). Tap anyone to see their week and send a nudge.
- **Plans:** suggest an activity, date, time and place. Everyone gets a notification, then a reminder every hour until they reply (I'm in, Other time or Can't go). Reminders stop when the session starts or is cancelled and pause 22:00 to 08:00. The organiser can move it to a suggested time.
- **Warnings (each can be turned off in Me):** 6pm and 10pm if your streak ends at midnight, when you've used your last rest day, and when your time off is ending. Friends get a heads-up when your streak is at risk. There's also an optional 9pm daily summary.
- **Reactions and comments:** react to any post or celebration with 🔥 💪 👏 😂 🫡 and comment. The person who posted (and anyone else in the thread) gets a notification.
- **Monthly awards:** MVP, Most consistent, Comeback and Hype man, announced on the 1st with a reveal, and a live "this month so far".
- **Your weekly recap:** flick through your own week and post it to the feed.
- **Badges and milestones:** first snap, 7/14/30/50/100/365-day streaks, 25/50/100/250 sessions, top of the month and challenge wins. Each one posts a celebration card in the feed and tells the group.
- **Squad streak:** days in a row that everyone's streak stayed alive, with the group's best. People count from their first post, so someone new doesn't reset it.
- **Weekly recap:** every Sunday at 8pm, a card with everyone's training days, who trained most, the longest streak, the squad streak and the photo of the week (most reactions).
- **Challenges:** anyone can start one, either most training days in a period or a target (e.g. 12 days in January). Live progress bars, and badges for the winners when it ends.
- **Stats:** tap anyone to see their streak, total workouts, this month, best month, favourite workout, a 6-month calendar and their badges.
- **Invite links:** the admin creates a link (valid 7 days) and friends set up their own login.
- **Weekly plans:** turn on "Repeat every week" when suggesting a session and next week's is created automatically once this week's has passed (with the usual reminders). Stop repeating any time.
- **Streak stories:** tap someone's ring to flick through every photo from their current streak. When the streak ends, its story disappears for everyone else but stays on the owner's profile under "Your streak stories".
- **Personal bests:** tap "New PB" when posting and say what it was. PB posts get a gold border and banner in the feed, and PBs are listed on your profile.
- **Training partners:** tag the friends you trained with. Once they confirm, the post counts for their streak too.
- **Who turned up:** after a planned session the organiser ticks who came. "Turned up" and "said they'd come" show on the plan, and sessions attended show on profiles.
- **Streak save:** once a month, ask the squad to save one missed day from the last 3 days. Majority vote within 48 hours, like time off.
- **Squad goals:** one shared target, e.g. 60 workouts in December, with a progress bar and everyone's contribution. A card posts when it's smashed (or missed).
- **Month in review:** on the 1st, a card with everyone's training days, streaks, reactions, sessions, PBs and the photo of the month.
- **Polls:** quick questions in Plans ("which night for 5-a-side?"), open for 48 hours. Turn the winner into a plan in one tap.
- **No signal:** a photo is saved on the phone first and posts itself once there's a connection, only once however many times it retries. It counts for the day it was taken if it arrives by 3am. The app also opens without signal, showing what was last loaded.
- **Waiting posts hold your streak:** a post still waiting for votes keeps the streak alive until the squad decides, and anyone who hasn't voted gets a reminder at 8pm.
- **Activity:** the bell lists votes, reactions, comments, tags and plan answers.
- **Sharing:** after a post, on a new badge, or from your profile, make a picture to send to WhatsApp or Instagram.
- **Answer from the notification:** on Android, approve a post or answer a plan without opening the app.
- **Getting set up:** new people see a short checklist (Home Screen, notifications, profile photo, first post).
- **Add to calendar:** once you've said you're in.
- **Admin:** co-admins (can invite, reset passwords and remove members), one-time password reset codes, handing over the group, and a switch for every feature. Add members, disable, delete or make admin, and set approvals per post, rest days a week and the longest time off.

## Deploy on Netlify (about 10 minutes)

1. In Netlify: **Add new site → Import an existing project → GitHub** and pick `squad-streak`. Leave the build settings as they are (they come from `netlify.toml`).
2. **Site configuration → Environment variables**, add:

| Name | Required | Value |
|---|---|---|
| `SESSION_SECRET` | yes | A long random string, 32+ characters. Signs login cookies. Changing it logs everyone out. |
| `ADMIN_USERNAME` | yes | Your username, e.g. `anthony` |
| `ADMIN_PASSWORD` | yes | Your first password. Your admin account is created the first time you log in. Change it in the app afterwards (Me → Account). |
| `PUSH_CONTACT` | optional | Email sent to Apple/Google with notifications. Without it, the site's address is used. |

3. **Deploys → Trigger deploy**, open the site and log in.
4. **Me → Admin → Create invite link** and send it to your group. They set up their own logins.

Netlify's free tier is plenty for a group of friends. Reminders and warnings run as a scheduled function every 15 minutes (about 2,900 calls a month).

## Run it locally

```bash
npm install
npm run demo    # http://localhost:8888 with sample friends, streaks, posts and plans
npm run dev     # same, but keeps your own local data (login anthony / devpass123)
npm test        # streak rules + a full API run against a local Blobs store
```

## Files

| Path | What it does |
|---|---|
| `public/index.html` | Page shell |
| `public/app.css` | All styles: the original design first, then what extends it |
| `public/look.js` | Icons, logo, badges and medals |
| `public/awards.js` | Monthly awards, shared by the app and the server |
| `public/app.js` | The app: feed, voting, streaks, plans, holidays, account, admin |
| `public/ui.js` | Flicker-free redraws, sheets and other layers, in-app questions |
| `public/outbox.js` | Posts saved on the phone until they're sent |
| `public/share.js` | Draws the share pictures |
| `public/sw.js` | Offline start, saved photos, notifications and their buttons |
| `public/streak.js` | Streak rules, shared by the app and the tests |
| `netlify/functions/api.mjs` | The server: logins, workouts, photos, votes, holidays, plans, push, admin |
| `netlify/functions/reminders.mjs` | Plan reminders, streak warnings, friend heads-ups and the daily summary |
| `netlify/lib/core.mjs` | Storage, approval rule, dates, safe concurrent updates |
| `netlify/lib/push.mjs` | Web Push with Node's built-in crypto (no extra packages) |
| `scripts/dev.mjs` | Local server with a local Blobs store (`--demo` adds sample data from `scripts/demo/`) |
| `tests/` | `node --test` suites |

## Data and privacy

- Only logged-in members can see photos and posts. Photos are served through the API, never publicly.
- Passwords are salted scrypt hashes. Sessions are signed, HttpOnly cookies lasting 60 days, renewed while you use the app. Eight wrong passwords lock an account for 15 minutes.
- Deleting a workout deletes its photo too. Logging out clears saved photos and data from the phone.
- A content security policy only allows the app's own code to run, and the server only sends notifications to the browsers' own push services.

## Design

The Let's Gym look: warm-grey pages, white rounded cards, orange for actions and streaks, green for trained, blue for freezes, teal for time off. Light or dark, following the phone. Inter Tight throughout, self-hosted (SIL Open Font License, see `public/fonts/OFL.txt`). Extra icons are from [Lucide](https://lucide.dev) (ISC licence), bundled in `public/sprite.svg`. The camera needs https (Netlify gives you this) or localhost.
