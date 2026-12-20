// Local preview without the Netlify CLI: `npm run dev`, then open http://localhost:8888
// Uses a local Blobs store in .blobs-dev/ and admin login anthony / devpass123 (override with env vars).
// `npm run demo` starts fresh with sample friends (ben, cal, dan; password <name>pass123), streaks, posts and plans.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { BlobsServer } from "@netlify/blobs/server";

const root = path.resolve("public"), port = +process.env.PORT || 8888;
const demo = process.argv.includes("--demo");
if (demo) fs.rmSync(".blobs-pdf", { recursive: true, force: true });
const blobs = new BlobsServer({ directory: ".blobs-pdf", token: "dev" });
const { port: bp } = await blobs.start();
const url = `http://localhost:${bp}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: "dev", siteID: "dev" })).toString("base64");
process.env.SESSION_SECRET ||= "dev-secret-dev-secret-dev-secret";
process.env.ADMIN_USERNAME ||= "ant";
process.env.ADMIN_PASSWORD ||= "devpass123";
const api = (await import("../netlify/functions/api.mjs")).default;
if (demo) await seedDemo();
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
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log(`Squad Streak dev: http://localhost:${port}  (login ${process.env.ADMIN_USERNAME} / ${process.env.ADMIN_PASSWORD})`));

async function seedDemo() {
  const { setDayCount, items, localDate } = await import("../netlify/lib/core.mjs");
  const jars = {};
  const call = async (who, method, p, body) => {
    const r = await api(new Request("http://localhost/api/" + p, { method, headers: { "content-type": "application/json", "x-requested-with": "squad", cookie: jars[who] || "" }, body: body ? JSON.stringify(body) : undefined }), {});
    const sc = r.headers.get("set-cookie"); if (sc) jars[who] = sc.split(";")[0];
    return r.json();
  };
  const today = localDate("Europe/London"), day = (k) => new Date(Date.parse(today + "T12:00:00Z") - k * 864e5).toISOString().slice(0, 10);
  const photo = (f) => "data:image/jpeg;base64," + fs.readFileSync(new URL("./demo-pdf/" + f, import.meta.url)).toString("base64");
  await call("ant", "POST", "login", { username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD });
  await call("ant", "POST", "account", { name: "Ant" });
  await call("ant", "POST", "admin/settings", { groupName: "The Squad" });
  for (const [u, n] of [["jin", "Jin"], ["nawa", "Nawa"], ["mez", "Mez"]]) {
    await call("ant", "POST", "admin/users", { username: u, name: n, password: u + "pass123" });
    await call(u, "POST", "login", { username: u, password: u + "pass123" });
  }
  // past training days (streak history)
  const hist = { ant: [1, 2, 3, 5, 6, 7, 8, 9, 10], jin: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14], nawa: [1, 3, 4, 5, 8, 9], mez: [2, 3, 4, 5, 6, 7] };
  for (const [u, ks] of Object.entries(hist)) for (const k of ks) await setDayCount(u, day(k), 1);
  // today's posts
  const b = (await call("jin", "POST", "workouts", { activity: "Legs", note: "Finally 🦵", pb: "Deadlift 180kg", photo: photo("gym.jpg") })).workout;
  const c = (await call("nawa", "POST", "workouts", { activity: "Football", note: "5-a-side, won 7–4", tags: ["ant"], photo: photo("football.jpg") })).workout;
  await call("mez", "POST", `workouts/${c.id}/vote`, { v: "up" });
  await call("mez", "POST", "workouts", { activity: "Swimming", note: "40 lengths", photo: photo("swim.jpg") });
  await call("nawa", "POST", `workouts/${b.id}/vote`, { v: "up" });
  // time off and plans
  await call("mez", "POST", "holidays", { kind: "holiday", from: day(-3), to: day(-9), reason: "Tenerife" });
  const e = (await call("jin", "POST", "events", { activity: "Badminton", date: day(-1), time: "19:30", place: "Leisure centre", note: "Court booked for 2 hours" })).event;
  await call("nawa", "POST", `events/${e.id}/respond`, { r: "going" });
  await call("mez", "POST", `events/${e.id}/respond`, { r: "alt", date: day(-2), time: "20:00", note: "Can't do Monday" });
  await call("nawa", "POST", "events", { activity: "Running", date: day(-3), time: "07:00", place: "Astbury Mere", note: "Easy 5k" });
  await call("ant", "POST", "events", { activity: "Football", date: day(-2), time: "19:00", place: "Astro pitches", repeat: "weekly" });
  // reactions, comments, a challenge and last week's recap
  await call("ant", "POST", `react/w/${c.id}`, { e: "🔥" }); await call("jin", "POST", `react/w/${c.id}`, { e: "💪" }); await call("mez", "POST", `react/w/${c.id}`, { e: "🔥" });
  await call("ant", "POST", `comments/w/${c.id}`, { text: "Hat-trick hero 👏" });
  await call("jin", "POST", `comments/w/${c.id}`, { text: "Next week I'm in goal" });
  await call("ant", "POST", `react/w/${b.id}`, { e: "💪" });
  const monthEnd = new Date(Date.parse(today.slice(0, 8) + "01T12:00:00Z")); monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1); monthEnd.setUTCDate(0);
  await call("jin", "POST", "challenges", { title: "Most days in " + new Date(today + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }), type: "most", from: today.slice(0, 8) + "01", to: monthEnd.toISOString().slice(0, 10) });
  await call("ant", "POST", "challenges", { title: "5 days this week", type: "target", target: 5, from: day(6), to: day(-1) });
  await call("ant", "POST", "goals", { target: 60, from: today.slice(0, 8) + "01", to: monthEnd.toISOString().slice(0, 10), title: "December push" });
  const pl = (await call("jin", "POST", "polls", { question: "Which night for 5-a-side?", options: ["Tuesday", "Thursday", "Friday"] })).poll;
  await call("nawa", "POST", `polls/${pl.id}/vote`, { i: 1 }); await call("mez", "POST", `polls/${pl.id}/vote`, { i: 1 }); await call("jin", "POST", `polls/${pl.id}/vote`, { i: 0 });
  const gs = (await call("ant", "POST", "events", { activity: "Gym", date: today, time: "07:00", place: "PureGym" })).event;
  await call("jin", "POST", `events/${gs.id}/respond`, { r: "going" }); await call("mez", "POST", `events/${gs.id}/respond`, { r: "going" });
  await call("ant", "POST", `events/${gs.id}/attendance`, { users: ["ant", "jin"] });
  const { weeklyRecap, monthlyReview } = await import("../netlify/lib/social.mjs");
  await weeklyRecap(Date.now(), () => {}, true);
  {
    const { items, photos, setDayCount: sdc } = await import("../netlify/lib/core.mjs");
    const first = today.slice(0, 8) + "01", last = new Date(Date.parse(first + "T12:00:00Z") - 864e5).toISOString().slice(0, 10), mon = last.slice(0, 7);
    const pics = ["gym.jpg", "football.jpg", "swim.jpg", "rack.jpg"].map((f) => fs.readFileSync(new URL("./demo-pdf/" + f, import.meta.url)));
    const pid = []; for (let i = 0; i < pics.length; i++) { const id = "demopic" + i; await photos().set(id, pics[i], { metadata: { type: "image/jpeg" } }); pid.push(id); }
    const plan = { jin: [24, ["Legs", "Upper body", "Gym", "Cardio"], 0], ant: [21, ["Gym", "Running", "Football"], 3], nawa: [17, ["Football", "Running"], 1], mez: [13, ["Swimming", "Gym"], 2] };
    const react = ["🔥", "💪", "👏"];
    for (const [u, [n, types, pic]] of Object.entries(plan)) {
      for (let k = 0; k < n; k++) {
        const d = mon + "-" + String(30 - Math.floor(k * 29 / n)).padStart(2, "0");
        await sdc(u, d, 1);
        if (k % 3) continue;
        const others = Object.keys(plan).filter((x) => x !== u);
        const w = { id: d + "_" + u + k + "x1y", user: u, activity: types[k % types.length], date: d, note: "", photo: pid[(pic + k) % 4], created: Date.parse(d + "T18:00:00Z"), takenAt: Date.parse(d + "T18:00:00Z"),
          votes: { [others[0]]: { v: "up", at: 0 } }, status: "approved", tags: {}, credited: [], pb: "",
          reactions: Object.fromEntries(others.slice(0, 1 + (k % 3 === 0 ? (u === "jin" ? 2 : k % 2) : 0)).map((o, i) => [o, react[i]])), comments: [] };
        if (u === "jin" && k === 3) w.pb = "Squat 140kg";
        if (u === "nawa" && k === 6) w.pb = "5k in 22:48";
        if (u === "ant" && k === 9) w.pb = "Bench 95kg";
        await items().setJSON(`w/${mon}/${w.id}`, w);
      }
    }
    for (const [d, who] of [["06", ["ant", "jin", "nawa", "mez"]], ["13", ["ant", "nawa", "mez"]], ["20", ["ant", "jin", "nawa"]], ["27", ["jin", "nawa", "mez", "ant"]]]) {
      const e = { id: "demoev" + d, by: "ant", activity: "Football", date: `${mon}-${d}`, time: "19:00", place: "Astro pitches", note: "", created: 0, responses: {}, history: [], attended: who };
      await items().setJSON("e/" + e.id, e);
    }
  }
  await monthlyReview(Date.now(), () => {}, true);
  void items;
  console.log("Demo data ready: log in as anthony, ben, cal or dan (password: <name>pass123, admin: devpass123)");
}
