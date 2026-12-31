// Canvas 2D drawing: the lettering that floats over the live map, and the
// whole plate again for the poster (or for browsers without WebGL 2).
import { FOUNTAIN, INK, SHEET, blend, cover, ink, placeLabels } from "./core.js";

const FACE = "Archivo, 'Helvetica Neue', Arial, sans-serif";
export const face = (px, weight = 600, stretch = "semi-condensed") => `${weight} ${stretch} ${px}px ${FACE}`;
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const HOT = css(FOUNTAIN[0].slice(1));

// ---------- the sheet itself ----------

function trace(ctx, layer, weights, to) {
  ctx.beginPath();
  for (let l = 0; l + 1 < layer.starts.length; l++) {
    for (let i = layer.starts[l]; i < layer.starts[l + 1]; i++) {
      const [x, y] = to(blend(layer.pos, weights, i * 10));
      if (i === layer.starts[l]) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
}

export function drawPlate(ctx, { scene, weights, colour, to, unit, style: S, fine = false }) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const line = (layer, colourCss, width) => {
    trace(ctx, layer, weights, to);
    ctx.strokeStyle = colourCss;
    ctx.lineWidth = width * unit;
    ctx.stroke();
  };
  trace(ctx, scene.edge, weights, to);
  ctx.fillStyle = SHEET;
  ctx.fill();

  // Each ruled line is a ribbon of cloth: its two sides are carried by the
  // warp, so it is cut into short pieces and filled by minute.
  const g = fine ? scene.fine() : scene.ground, row = g.nx + 1, bands = new Map();
  const mid = (i, j, k) => {
    const p = blend(g.pos, weights, i * 10), q = blend(g.pos, weights, j * 10);
    return to([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
  };
  const minutes = (i) => colour.reduce((t, c, d) => t + c * g.time[i * 4 + d], 0);
  for (let j = 0; j <= g.ny; j++) {
    const side = [];
    for (let i = 0; i <= g.nx; i++) {
      const v = j * row + i, t = minutes(v), k = cover(t, g.sure[v]) / 2;
      side.push([mid(v, j < g.ny ? v + row : v, k), mid(v, j ? v - row : v, k), t]);
    }
    for (let i = 0; i < g.nx; i++) {
      const [a, b] = [side[i], side[i + 1]], m = Math.round((a[2] + b[2]) * 2) / 4;
      if (!bands.has(m)) bands.set(m, new Path2D());
      const path = bands.get(m);
      path.moveTo(...a[0]); path.lineTo(...b[0]); path.lineTo(...b[1]); path.lineTo(...a[1]); path.closePath();
    }
  }
  for (const [t, path] of bands) {
    ctx.fillStyle = ctx.strokeStyle = css(ink(t));
    ctx.lineWidth = 0.3 * unit; // closes the hairline seam between pieces
    ctx.fill(path);
    ctx.stroke(path);
  }
  trace(ctx, scene.riverRing, weights, to);
  ctx.fillStyle = S.riverInk;
  ctx.fill();

  line(scene.boroughs, SHEET, S.borough);
  scene.rings.forEach((set, k) => {
    if (colour[k] < 0.01) return;
    ctx.globalAlpha = colour[k];
    for (const r of set) line(r, SHEET, S.ring);
    ctx.globalAlpha = 1;
  });
  line(scene.rail, SHEET, S.rail * 2.7);
  line(scene.rail, INK, S.rail);
  for (let i = 0; i < scene.stations.count; i++) {
    const [x, y] = to(blend(scene.stations.pos, weights, i * 10));
    for (const [r, c] of [[S.station, INK], [S.station * 0.52, SHEET]]) {
      ctx.beginPath();
      ctx.arc(x, y, r * unit, 0, 7);
      ctx.fillStyle = c;
      ctx.fill();
    }
  }
}

// ---------- lettering ----------

function halo(ctx, text, x, y, colour, unit, paper = SHEET, width = 4.5) {
  ctx.lineJoin = "round";
  ctx.lineWidth = width * unit;
  ctx.strokeStyle = paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

const widths = new Map();
function measure(ctx, text, font) {
  const k = font + text;
  if (!widths.has(k)) {
    ctx.font = font;
    widths.set(k, ctx.measureText(text).width);
  }
  return widths.get(k);
}
export const forgetWidths = () => widths.clear();

// labels: [{ text, pos, rank, alpha }] in order of importance. `alpha` eases
// between frames so names fade rather than blink; while `moving`, visible
// names may touch a little, but never once the map is at rest. Returns true while any
// label is still fading.
export function letter(ctx, f) {
  const { sheet, weights, colour, fold, to, unit, style: S, labels, station, follow, bounds, settle, scale } = f;
  const size = S.type * unit;
  ctx.textBaseline = "middle";
  let moving = false;

  // Minute rings are numbered where they cross the line due north.
  const ringA = Math.max(0, Math.min(1, (fold - 0.55) / 0.45));
  const taken = [];
  if (ringA > 0.01 && !f.travelling) {
    ctx.font = face(size * 0.92, 800, "condensed");
    ctx.textAlign = "center";
    ctx.globalAlpha = ringA;
    const [cx, cy] = to([0, 0]);
    for (const m of f.bearing.on) {
      const y = cy - Math.cos(f.bearing.angle) * m * sheet.K * scale, sx = cx + Math.sin(f.bearing.angle) * m * sheet.K * scale;
      const text = m === 10 ? "10 min" : String(m);
      const w = measure(ctx, text, ctx.font);
      ctx.fillStyle = INK;
      const h = size * 1.35, bw = Math.max(w + size * 0.7, h);
      ctx.beginPath();
      ctx.roundRect(sx - bw / 2, y - h / 2, bw, h, h / 2);
      ctx.fill();
      ctx.fillStyle = SHEET;
      ctx.fillText(text, sx, y + size * 0.05);
      taken.push({ x: sx - bw / 2, y: y - h / 2, w: bw, h, held: true });
    }
    ctx.globalAlpha = 1;
  }

  // The chosen station, then anything being followed, claim space first.
  const claim = [];
  const big = size * 1.32;
  const home = to([0, 1].map((i) => station.reduce((s, p) => s + p.w * blend(p.pos, weights)[i], 0)));
  const homeName = station.reduce((a, b) => (b.w > a.w ? b : a)).name;
  claim.push({ text: homeName, x: home[0], y: home[1], font: face(big, 800, "semi-condensed"), px: big, dot: 6.5, side: "l" });
  follow.forEach((p, i) => {
    const [x, y] = to(blend(p.pos, weights));
    claim.push({ text: p.name, sub: p.caption, x, y, font: face(big, 800, "semi-condensed"), px: big, dot: 5.5, ring: true, i });
  });

  for (const c of claim) {
    if (!c.ring) continue;
    for (const [w, col] of [[7, SHEET], [2.6, INK]]) {
      ctx.beginPath();
      ctx.moveTo(home[0], home[1]);
      ctx.lineTo(c.x, c.y);
      ctx.lineWidth = w * unit;
      ctx.strokeStyle = col;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const boxes = [];
  for (const c of claim) {
    const w = Math.max(measure(ctx, c.text, c.font), c.sub ? measure(ctx, c.sub, face(size, 600)) : 0);
    const gap = 12 * unit;
    let left = c.ring ? c.x > home[0] : c.x > (bounds[0] + bounds[2]) / 2 && c.x + gap + w > bounds[2];
    if (c.ring) left = !left;
    if (c.x + gap + w > bounds[2]) left = true;
    if (c.x - gap - w < bounds[0]) left = false;
    c.left = left;
    c.w = w;
    c.h = c.px * (c.sub ? 2.15 : 1.1);
    c.bx = left ? c.x - gap - w : c.x + gap;
    c.by = c.y - c.px * 0.55;
    for (const b of boxes) {
      if (c.bx < b.x + b.w && c.bx + c.w > b.x && c.by < b.y + b.h && c.by + c.h > b.y) {
        c.by = c.y >= b.y + b.h / 2 ? b.y + b.h + 2 * unit : b.y - c.h - 2 * unit;
      }
    }
    boxes.push({ x: c.bx, y: c.by, w: c.w, h: c.h, held: true });
  }

  const items = labels.map((l) => {
    const [x, y] = to(blend(l.pos, weights));
    const font = face(size * (l.rank < 12 ? 1.06 : 0.94), l.rank < 12 ? 700 : 600, "semi-condensed");
    const w = measure(ctx, l.text, font);
    const same = claim.some((c) => Math.hypot(c.x - x, c.y - y) < 14 * unit) || claim.some((c) => c.text === l.text);
    return { l, font, ax: x, x: x + 6 * unit, y: y - size * 0.6, w, h: size * 1.2, held: f.moving && l.alpha > 0.5, skip: same };
  });
  const everything = [...boxes, ...taken, ...items];
  const shown = placeLabels(everything, [-1e9, -1e9, 1e9, 1e9], 3 * unit).slice(boxes.length + taken.length);
  ctx.textAlign = "left";
  items.forEach((it, i) => {
    const ok = shown[i] && it.x > bounds[0] && it.x + it.w < bounds[2] && it.y > bounds[1] && it.y + it.h < bounds[3];
    const goal = ok ? 1 : 0;
    it.l.alpha = settle ? goal : it.l.alpha + (goal - it.l.alpha) * 0.18;
    if (Math.abs(goal - it.l.alpha) < 0.02) it.l.alpha = goal;
    else moving = true;
    if (it.l.alpha < 0.02) return;
    ctx.globalAlpha = it.l.alpha;
    ctx.font = it.font;
    halo(ctx, it.l.text, it.x, it.y + it.h / 2, INK, unit);
    ctx.globalAlpha = 1;
  });

  for (const c of claim) {
    const dot = (r, col) => {
      ctx.beginPath();
      ctx.arc(c.x, c.y, r * unit, 0, 7);
      ctx.fillStyle = col;
      ctx.fill();
    };
    dot(c.dot + 3.5, SHEET);
    dot(c.dot + 1, c.ring ? HOT : INK);
    if (c.ring) dot(c.dot - 2.5, SHEET);
    else dot(c.dot - 2.5, HOT);
    ctx.textAlign = "left";
    ctx.font = c.font;
    const tx = c.left ? c.bx + c.w - measure(ctx, c.text, c.font) : c.bx;
    halo(ctx, c.text, tx, c.by + c.px * 0.55, INK, unit, SHEET, 6);
    if (c.sub) {
      const sf = face(size, 600);
      const sw = measure(ctx, c.sub, sf);
      ctx.font = sf;
      halo(ctx, c.sub, c.left ? c.bx + c.w - sw : c.bx, c.by + c.px * 1.6, INK, unit, SHEET, 6);
    }
  }
  return moving;
}
