// Local preview without the Netlify CLI: `npm run dev`, then open http://localhost:8888
// Uses a local Blobs store in .blobs-dev/ and admin login anthony / devpass123 (override with env vars).
// `npm run demo` starts fresh with sample friends (ben, cal, dan; password <name>pass123), streaks, posts and plans.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { BlobsServer } from "@netlify/blobs/server";

const root = path.resolve("public"), port = +process.env.PORT || 8888;
const demo = process.argv.includes("--demo");
if (demo) fs.rmSync(".blobs-dev", { recursive: true, force: true });
const blobs = new BlobsServer({ directory: ".blobs-dev", token: "dev" });
const { port: bp } = await blobs.start();
const url = `http://localhost:${bp}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: "dev", siteID: "dev" })).toString("base64");
process.env.SESSION_SECRET ||= "dev-secret-dev-secret-dev-secret";
process.env.ADMIN_USERNAME ||= "anthony";
process.env.ADMIN_PASSWORD ||= "devpass123";
const api = (await import("../netlify/functions/api.mjs")).default;
if (demo) await seedDemo();
// the same security headers as on Netlify, so anything they'd block shows up here first
const headers = Object.fromEntries([...fs.readFileSync("netlify.toml", "utf8").split("[[headers]]")[1].matchAll(/^\s+([A-Za-z-]+) = "(.*)"$/gm)].map((m) => [m[1], m[2]]).filter(([k]) => k !== "Strict-Transport-Security"));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${port}`);
  if (u.pathname.startsWith("/api/")) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await api(new Request(u, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), {});
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  let f = path.join(root, decodeURIComponent(u.pathname));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { ...headers, "content-type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log(`Let's Gym dev: http://localhost:${port}  (login ${process.env.ADMIN_USERNAME} / ${process.env.ADMIN_PASSWORD})`));

async function seedDemo() {
  const { setDayCount, items, localDate } = await import("../netlify/lib/core.mjs");
  const jars = {};
  const call = async (who, method, p, body) => {
    const r = await api(new Request("http://localhost/api/" + p, { method, headers: { "content-type": "application/json", "x-requested-with": "squad", cookie: jars[who] || "" }, body: body ? JSON.stringify(body) : undefined }), {});
    const sc = r.headers.get("set-cookie"); if (sc) jars[who] = sc.split(";")[0];
    return r.json();
  };
  const today = localDate("Europe/London"), day = (k) => new Date(Date.parse(today + "T12:00:00Z") - k * 864e5).toISOString().slice(0, 10);
  const photo = (f) => "data:image/jpeg;base64," + fs.readFileSync(new URL("./demo/" + f, import.meta.url)).toString("base64");
  await call("anthony", "POST", "login", { username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD });
  await call("anthony", "POST", "account", { name: "Anthony" });
  await call("anthony", "POST", "admin/settings", { groupName: "Gym Lads" });
  for (const [u, n] of [["ben", "Ben"], ["cal", "Callum"], ["dan", "Dan"]]) {
    await call("anthony", "POST", "admin/users", { username: u, name: n, password: u + "pass123" });
    await call(u, "POST", "login", { username: u, password: u + "pass123" });
  }
  // past training days (streak history)
  const hist = { anthony: [1, 2, 3, 5, 6, 7, 8, 9, 10], ben: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], cal: [1, 3, 4, 5, 8, 9], dan: [2, 3, 4, 5, 6, 7] };
  for (const [u, ks] of Object.entries(hist)) for (const k of ks) await setDayCount(u, day(k), 1);
  // today's posts
  const b = (await call("ben", "POST", "workouts", { activity: "Legs", note: "Finally 🦵", pb: "Squat 120kg", photo: photo("gym.jpg") })).workout;
  const c = (await call("cal", "POST", "workouts", { activity: "Football", note: "5-a-side, won 7–4", tags: ["anthony"], photo: photo("football.jpg") })).workout;
  await call("dan", "POST", `workouts/${c.id}/vote`, { v: "up" });
  await call("dan", "POST", "workouts", { activity: "Swimming", note: "40 lengths", photo: photo("swim.jpg") });
  await call("cal", "POST", `workouts/${b.id}/vote`, { v: "up" });
  // a dual photo that someone flags, and people's training last month
  const e2 = (await call("ben", "POST", "workouts", { activity: "Push", note: "Second session, quick one", photo: photo("gym.jpg"), photo2: photo("swim.jpg") })).workout;
  await call("cal", "POST", `workouts/${e2.id}/vote`, { v: "up" }); await call("dan", "POST", `workouts/${e2.id}/flag`, {});
  for (const [u, n] of [["anthony", 11], ["ben", 15], ["cal", 9], ["dan", 12]]) for (let k = 0; k < n; k++) await setDayCount(u, new Date(Date.parse(today.slice(0, 8) + "01T12:00:00Z") - (2 + k * 2) * 864e5).toISOString().slice(0, 10), 1);
  // time off and plans
  await call("dan", "POST", "holidays", { kind: "holiday", from: day(-3), to: day(-9), reason: "Tenerife" });
  const e = (await call("ben", "POST", "events", { activity: "Badminton", date: day(-1), time: "19:30", place: "Leisure centre", note: "Court booked for 2 hours" })).event;
  await call("cal", "POST", `events/${e.id}/respond`, { r: "going" });
  await call("dan", "POST", `events/${e.id}/respond`, { r: "alt", date: day(-2), time: "20:00", note: "Can't do Monday" });
  await call("cal", "POST", "events", { activity: "Running", date: day(-3), time: "07:00", place: "Astbury Mere", note: "Easy 5k" });
  await call("anthony", "POST", "events", { activity: "Football", date: day(-2), time: "19:00", place: "Astro pitches", repeat: "weekly" });
  // reactions, comments, a challenge and last week's recap
  await call("anthony", "POST", `react/w/${c.id}`, { e: "🔥" }); await call("ben", "POST", `react/w/${c.id}`, { e: "💪" }); await call("dan", "POST", `react/w/${c.id}`, { e: "🔥" });
  await call("anthony", "POST", `comments/w/${c.id}`, { text: "Hat-trick hero 👏" });
  await call("ben", "POST", `comments/w/${c.id}`, { text: "Next week I'm in goal" });
  await call("anthony", "POST", `react/w/${b.id}`, { e: "💪" });
  const monthEnd = new Date(Date.parse(today.slice(0, 8) + "01T12:00:00Z")); monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1); monthEnd.setUTCDate(0);
  await call("ben", "POST", "challenges", { title: "Most days in " + new Date(today + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }), type: "most", from: today.slice(0, 8) + "01", to: monthEnd.toISOString().slice(0, 10) });
  await call("anthony", "POST", "challenges", { title: "5 days this week", type: "target", target: 5, from: day(6), to: day(-1) });
  await call("anthony", "POST", "goals", { target: 60, from: today.slice(0, 8) + "01", to: monthEnd.toISOString().slice(0, 10), title: "December push" });
  const pl = (await call("ben", "POST", "polls", { question: "Which night for 5-a-side?", options: ["Tuesday", "Thursday", "Friday"] })).poll;
  await call("cal", "POST", `polls/${pl.id}/vote`, { i: 1 }); await call("dan", "POST", `polls/${pl.id}/vote`, { i: 1 }); await call("ben", "POST", `polls/${pl.id}/vote`, { i: 0 });
  const gs = (await call("anthony", "POST", "events", { activity: "Gym", date: today, time: "07:00", place: "PureGym" })).event;
  await call("ben", "POST", `events/${gs.id}/respond`, { r: "going" }); await call("dan", "POST", `events/${gs.id}/respond`, { r: "going" });
  await call("anthony", "POST", `events/${gs.id}/attendance`, { users: ["anthony", "ben"] });
  const { weeklyRecap, monthlyReview, monthlyAwardsCard } = await import("../netlify/lib/social.mjs");
  await weeklyRecap(Date.now(), () => {}, true);
  await monthlyReview(Date.now(), () => {}, true);
  await monthlyAwardsCard(() => {}, true);
  void items;
  console.log("Demo data ready: log in as anthony, ben, cal or dan (password: <name>pass123, admin: devpass123)");
}
