// Draws a tall picture of a streak, post or badge and opens the phone's share menu (WhatsApp, Instagram, …).
const FLAME = "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4";
const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
function rounded(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function fit(g, text, max, size, font) { do { g.font = font.replace("$", size); if (g.measureText(text).width <= max) break; size -= 4; } while (size > 30); }

// { photo, big, label, title, sub, group, emoji }
export async function drawCard(o) {
  try { await Promise.all(["800 300px \"Barlow Condensed\"", "700 48px Barlow", "500 40px Barlow"].map((f) => document.fonts.load(f))); } catch { /* system font */ }
  const W = 1080, H = 1920, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  g.fillStyle = "#12151b"; g.fillRect(0, 0, W, H);
  const img = o.photo ? await load(o.photo) : null;
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  if (img) {
    const x = 90, y = 210, w = W - 180, h = 1000, k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
    g.save(); rounded(g, x, y, w, h, 48); g.clip(); g.drawImage(img, (img.width - sw) / 2, Math.max(0, img.height - sh), sw, sh, x, y, w, h); g.restore();
  } else {
    g.fillStyle = "#2f6bff"; rounded(g, 90, 210, W - 180, 1000, 48); g.fill();
    if (o.emoji) { g.font = "420px system-ui"; g.fillText(o.emoji, W / 2, 860); }
    else { g.save(); g.translate(W / 2 - 288, 420); g.scale(24, 24); g.fillStyle = "#fff"; g.fill(new Path2D(FLAME)); g.restore(); }
  }
  g.fillStyle = "#fff"; g.font = '800 60px "Barlow Condensed", sans-serif'; g.fillText(o.group, W / 2, 140);
  if (o.big !== undefined && o.big !== null) {
    g.font = '800 320px "Barlow Condensed", sans-serif';
    const tw = g.measureText(String(o.big)).width, total = tw + 230, x0 = (W - total) / 2;
    g.save(); g.translate(x0 - 20, 1262); g.scale(10, 10); g.fillStyle = "#ff6a13"; g.fill(new Path2D(FLAME)); g.restore();
    g.textAlign = "left"; g.fillText(String(o.big), x0 + 220, 1490); g.textAlign = "center";
    g.font = "700 48px Barlow, sans-serif"; g.fillText(o.label, W / 2, 1570);
  }
  const ty = o.big !== undefined && o.big !== null ? 1690 : 1400;
  fit(g, o.title, W - 160, o.big !== undefined && o.big !== null ? 64 : 110, '800 $px "Barlow Condensed", sans-serif'); g.fillText(o.title, W / 2, ty);
  g.fillStyle = "#a6adbb"; g.font = "500 40px Barlow, sans-serif"; if (o.sub) g.fillText(o.sub, W / 2, ty + 70);
  return new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
}
export async function shareImage(blob, text) {
  const file = new File([blob], "squad-streak.jpg", { type: "image/jpeg" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return "shared"; } catch (e) { if (e.name === "AbortError") return "cancelled"; }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "squad-streak.jpg"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return "saved";
}
