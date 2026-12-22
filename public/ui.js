// Small UI toolkit: redraw without flicker (morph), one stack for everything that opens on top (layers),
// and in-app questions instead of the browser's own pop-ups.

/* ---------- morph: change only what's different ---------- */
// Updates `el` to match `html`, keeping existing nodes. Photos don't reload, typed text and scroll stay put.
// Give repeated items a data-key so they're matched by identity, not position.
export function morph(el, html) {
  const t = document.createElement("template"); t.innerHTML = html;
  kids(el, t.content);
}
const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute("data-key") : null);
function kids(from, to) {
  const keyed = new Map();
  for (const n of from.childNodes) { const k = keyOf(n); if (k) keyed.set(k, n); }
  let cur = from.firstChild;
  for (const want of [...to.childNodes]) {
    const k = keyOf(want);
    let have = k ? keyed.get(k) : cur;
    if (!k) while (have && keyOf(have)) have = have.nextSibling; // the next existing node without a key
    if (have && have.nodeType === want.nodeType && have.nodeName === want.nodeName) {
      if (have !== cur) from.insertBefore(have, cur); else cur = cur.nextSibling;
      if (k) keyed.delete(k);
      one(have, want);
    } else from.insertBefore(want, cur);
  }
  while (cur) { const n = cur.nextSibling; cur.remove(); cur = n; }
}
function one(have, want) {
  if (have.nodeType !== 1) { if (have.nodeValue !== want.nodeValue) have.nodeValue = want.nodeValue; return; }
  if (have.isEqualNode(want)) return;
  for (const a of [...have.attributes]) if (!want.hasAttribute(a.name) && !(have.nodeName === "DETAILS" && a.name === "open")) have.removeAttribute(a.name);
  for (const a of want.attributes) if (have.getAttribute(a.name) !== a.value) have.setAttribute(a.name, a.value);
  if (have.nodeName === "INPUT" || have.nodeName === "TEXTAREA" || have.nodeName === "SELECT") return; // never touch what someone is typing
  kids(have, want);
}

/* ---------- layers: sheets, photo viewer, camera, stories ---------- */
// Handles Escape and Android's back button (top layer only), keeps focus inside, and stops the page scrolling behind.
const stack = [];
export const topLayer = () => stack[stack.length - 1] || null;
export function openLayer(el, onClose) {
  const app = document.getElementById("app"), back = document.activeElement;
  const below = topLayer(); if (below) below.el.inert = true; else app.inert = true;
  document.body.classList.add("noscroll");
  let open = true, watcher = null;
  const close = () => {
    if (!open) return; open = false;
    stack.splice(stack.indexOf(layer), 1);
    if (watcher) { watcher.onclose = null; watcher.destroy(); }
    const t = topLayer(); if (t) t.el.inert = false; else { app.inert = false; document.body.classList.remove("noscroll"); }
    onClose();
    if (back && back.isConnected && back.focus) back.focus({ preventScroll: true });
  };
  const layer = { el, close }; stack.push(layer);
  if ("CloseWatcher" in window) { try { watcher = new CloseWatcher(); watcher.onclose = close; } catch { watcher = null; } }
  layer.watched = !!watcher;
  return close;
}
export function closeLayers() { while (stack.length) topLayer().close(); }
document.addEventListener("keydown", (e) => {
  const t = topLayer(); if (!t) return;
  if (e.key === "Escape" && !t.watched) { e.preventDefault(); t.close(); }
});

/* ---------- bottom sheet ---------- */
export function sheet(html, setup, onClosed) {
  const scrim = document.createElement("div"); scrim.className = "scrim";
  const el = document.createElement("div"); el.className = "sheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.tabIndex = -1;
  el.innerHTML = `<div class="grab" aria-hidden="true"><i></i></div>` + html;
  const h = el.querySelector("h2"); if (h) { h.id = h.id || "sh" + Math.random().toString(36).slice(2, 8); el.setAttribute("aria-labelledby", h.id); }
  const z = 40 + stack.length * 2; scrim.style.zIndex = z; el.style.zIndex = z + 1; // a sheet on a sheet dims the one below
  document.body.append(scrim, el);
  const close = openLayer(el, () => { el.classList.remove("open"); scrim.classList.remove("open"); el.style.transform = ""; setTimeout(() => { el.remove(); scrim.remove(); }, 280); if (onClosed) onClosed(); });
  scrim.onclick = close;
  el.querySelectorAll("[data-close]").forEach((b) => b.onclick = close);
  dragToClose(el, close);
  if (setup) setup(el, close);
  requestAnimationFrame(() => {
    el.classList.add("open"); scrim.classList.add("open");
    // only jump into a text box when the sheet is a form that starts with one; otherwise focus the sheet itself
    const f = el.querySelector("[data-autofocus]"); (f || el).focus({ preventScroll: true });
  });
  return close;
}
function dragToClose(el, close) {
  const g = el.querySelector(".grab"); let y0 = null, dy = 0;
  g.addEventListener("pointerdown", (e) => { y0 = e.clientY; dy = 0; g.setPointerCapture(e.pointerId); el.style.transition = "none"; });
  g.addEventListener("pointermove", (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); el.style.transform = `translateY(${dy}px)`; });
  const end = () => { if (y0 === null) return; y0 = null; el.style.transition = ""; if (dy > 90) close(); else el.style.transform = ""; };
  g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
}

// Asks a yes/no question (or for one line of text). Resolves to true/false, or the text (null if cancelled).
export function ask({ title, body = "", ok = "OK", danger = false, input = null }) {
  return new Promise((resolve) => {
    let answer = input ? null : false;
    const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    sheet(`<h2>${e(title)}</h2>${body ? `<p class="mute">${e(body)}</p>` : ""}
      ${input ? `<div class="fld"><input class="in" id="askin" data-autofocus maxlength="${input.max || 200}" placeholder="${e(input.placeholder || "")}" aria-label="${e(input.label || title)}" value="${e(input.value || "")}" autocomplete="off" autocapitalize="${input.cap || "sentences"}"></div>` : ""}
      <div class="btns" style="margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn ${danger ? "no" : "pri"}" id="askok">${e(ok)}</button></div>`, (el, close) => {
      const yes = () => { answer = input ? el.querySelector("#askin").value : true; close(); };
      el.querySelector("#askok").onclick = yes;
      if (input) el.querySelector("#askin").onkeydown = (ev) => { if (ev.key === "Enter") yes(); };
    }, () => resolve(answer));
  });
}
