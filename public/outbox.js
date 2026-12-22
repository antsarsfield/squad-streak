// Posts waiting to be sent. A photo is saved on the phone first, then uploaded, so a gym basement with no
// signal never loses it. Uses IndexedDB; if that isn't available, posts are kept in memory until sent.
let mem = [], dbp = null;
const db = () => dbp || (dbp = new Promise((ok, no) => {
  const r = indexedDB.open("squad-streak", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("outbox", { keyPath: "cid" });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => { const tx = d.transaction("outbox", mode), rq = fn(tx.objectStore("outbox")); tx.oncomplete = () => ok(rq && rq.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
export const outbox = {
  async all(user) { try { mem = [...(await run("readonly", (s) => s.getAll())), ...mem.filter((x) => x.memOnly)]; } catch { /* memory only */ } return mem.filter((x) => x.user === user).sort((a, b) => a.created - b.created); },
  async put(p) { try { await run("readwrite", (s) => s.put(p)); } catch { p.memOnly = true; mem = [...mem.filter((x) => x.cid !== p.cid), p]; } },
  async remove(cid) { mem = mem.filter((x) => x.cid !== cid); try { await run("readwrite", (s) => s.delete(cid)); } catch { /* memory only */ } },
};
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
