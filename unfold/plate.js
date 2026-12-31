// Canvas 2D drawing: the lettering that floats over the live map, and the
// whole plate again for the poster (or for browsers without WebGL 2).
import { PAPERS, blend, cover, ink, placeLabels, planLabels } from "./core.js";

const FACE = "Archivo, 'Helvetica Neue', Arial, sans-serif";
export const face = (px, weight = 600, stretch = "semi-condensed") => `${weight} ${stretch} ${px}px ${FACE}`;
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// ---------- the sheet itself ----------

function trace(ctx, layer, at, to) {
  ctx.beginPath();
  for (let l = 0; l + 1 < layer.starts.length; l++) {
    for (let i = layer.starts[l]; i < layer.starts[l + 1]; i++) {
      const [x, y] = to(at(layer.pos, i * 10));
      if (i === layer.starts[l]) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
}

export function drawPlate(ctx, { scene, at, colour, to, unit, style: S, theme: P, fine = false }) {
  const SHEET = P.sheet;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const line = (layer, colourCss, width) => {
    trace(ctx, layer, at, to);
    ctx.strokeStyle = colourCss;
    ctx.lineWidth = width * unit;
    ctx.stroke();
  };
  trace(ctx, scene.edge, at, to);
  ctx.fillStyle = SHEET;
  ctx.fill();

  // Each ruled line is a ribbon of cloth: its two sides are carried by the
  // warp, so it is cut into short pieces and filled by minute.
  const g = fine ? scene.fine() : scene.ground, row = g.nx + 1, bands = new Map();
  const mid = (i, j, k) => {
    const p = at(g.pos, i * 10), q = at(g.pos, j * 10);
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
    ctx.fillStyle = ctx.strokeStyle = css(ink(t, P.fountain));
    ctx.lineWidth = 0.3 * unit; // closes the hairline seam between pieces
    ctx.fill(path);
    ctx.stroke(path);
  }
  trace(ctx, scene.riverRing, at, to);
  ctx.fillStyle = P.river;
  ctx.fill();

  line(scene.boroughs, SHEET, S.borough);
  scene.rings.forEach((set, k) => {
    if (colour[k] < 0.01) return;
    ctx.globalAlpha = colour[k];
    for (const r of set) line(r, P.ring, S.ring);
    ctx.globalAlpha = 1;
  });
  line(scene.rail, SHEET, S.rail * 2.7);
  line(scene.rail, P.rail, S.rail);
  for (let i = 0; i < scene.stations.count; i++) {
    const [x, y] = to(at(scene.stations.pos, i * 10));
    for (const [r, c] of [[S.station, P.glow ? SHEET : P.ink], [S.station * 0.52, P.glow ? "#ffdb99" : SHEET]]) {
      ctx.beginPath();
      ctx.arc(x, y, r * unit, 0, 7);
      ctx.fillStyle = c;
      ctx.fill();
    }
  }
}

// ---------- lettering ----------

const widths = new Map(), plates = new Map();
function measure(ctx, text, font, track = 0) {
  const k = `${font}|${track}|${text}`;
  if (!widths.has(k)) {
    ctx.font = font;
    ctx.letterSpacing = `${track}px`;
    widths.set(k, ctx.measureText(text).width);
  }
  return widths.get(k);
}
export const forgetWidths = () => { widths.clear(); plates.clear(); };

function halo(ctx, text, x, y, { font, track = 0, colour, paper, width }) {
  ctx.font = font;
  ctx.letterSpacing = `${track}px`;
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

// A browser snaps text to whole pixels, which makes slow names shiver. Each
// name is therefore struck once as a small picture and the picture is moved,
// which can sit between pixels. At rest it is put back on whole ones.
function strike(ctx, text, x, y, o, dpr, still) {
  if (!dpr) return halo(ctx, text, x, y, o);
  const p = plateFor(ctx, text, o, dpr);
  let px = x - p.pad, py = y - p.mid;
  if (still) { px = Math.round(px * dpr) / dpr; py = Math.round(py * dpr) / dpr; }
  ctx.drawImage(p.c, px, py, p.w, p.h);
}

const proper = (t) => t.replace("'", "’");
const setting = (l, size) => {
  const major = l.rank < 12, px = size * (major ? 0.93 : 0.96), text = proper(l.text);
  return major ? { text: text.toUpperCase(), px, font: face(px, 800, "condensed"), track: px * 0.07 } : { text, px, font: face(px, 560, "semi-condensed"), track: 0 };
};
const plateFor = (ctx, text, o, dpr) => {
  const k = `${o.font}|${text}|${o.colour}|${o.paper}|${o.width}|${dpr}`;
  let p = plates.get(k);
  if (p) return p;
  if (plates.size > 400) plates.clear();
  const pad = Math.ceil(o.width) + 1, w = Math.ceil(measure(ctx, text, o.font, o.track)) + 2 * pad, h = Math.ceil(o.px * 1.5) + 2 * pad;
  const c = document.createElement("canvas"), mid = Math.round((h / 2) * dpr) / dpr;
  c.width = Math.ceil(w * dpr);
  c.height = Math.ceil(h * dpr);
  const q = c.getContext("2d");
  q.scale(dpr, dpr);
  q.textBaseline = "middle";
  halo(q, text, pad, mid, o);
  p = { c, pad, mid, w: c.width / dpr, h: c.height / dpr };
  plates.set(k, p);
  return p;
};
export function strikeAll(ctx, f, names) {
  const { theme: P, unit, sprites } = f, size = f.style.type * unit, big = size * 1.32;
  for (const l of names) {
    const s = l.big ? { text: proper(l.text), px: big, font: face(big, 800, "semi-condensed") } : setting(l, size);
    plateFor(ctx, s.text, { ...s, colour: P.ink, paper: P.sheet, width: (l.big ? 6 : 4) * unit }, sprites);
  }
}

const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// Where everything lettered would go at this instant: the station and followed
// places (`claim`) first, then the minute numerals, then every name.
function arrange(ctx, f) {
  const { sheet, to, unit, style: S, labels, station, follow, bounds, scale } = f;
  const at = f.at ?? ((pos) => blend(pos, f.weights)), size = S.type * unit, big = size * 1.32;
  const numerals = [];
  for (const { m, alpha, angle, origin } of f.numerals ?? []) {
    const r = m * sheet.K * scale, [hx, hy] = to(origin), x = hx + Math.sin(angle) * r, y = hy - Math.cos(angle) * r;
    const text = m === 10 ? "10 min" : String(m), h = size * 1.4;
    const w = Math.max(measure(ctx, text, face(size * 0.94, 800, "condensed")) + size * 0.75, h);
    numerals.push({ text, alpha, cx: x, cy: y, x: x - w / 2, y: y - h / 2, w, h, held: true });
  }

  const claim = [], bold = face(big, 800, "semi-condensed"), sub = face(size, 600);
  const at0 = station.map((p) => at(p.pos));
  const home = to([0, 1].map((i) => station.reduce((s, p, j) => s + p.w * at0[j][i], 0)));
  // Between stations the marker slides over and one name gives way to the next.
  const lead = station.reduce((a, b) => (b.w > a.w ? b : a));
  claim.push({ text: lead.name, x: home[0], y: home[1], dot: 6.5, grow: 1, alpha: Math.min(1, Math.max(0, lead.w * 4 - 2.4)) });
  follow.forEach((p) => {
    const [x, y] = to(at(p.pos)), g = p.grow ?? 1;
    claim.push({ text: p.name, sub: p.caption, x: home[0] + (x - home[0]) * g, y: home[1] + (y - home[1]) * g, dot: 5.5, ring: true, grow: g, loud: p.loud });
  });
  const boxes = [], gap = 12 * unit;
  for (const c of claim) {
    c.w = Math.max(measure(ctx, proper(c.text), bold), c.sub ? measure(ctx, c.sub, c.loud ? bold : sub) : 0);
    c.h = big * (c.loud ? 2.4 : c.sub ? 2.15 : 1.1);
    let left = c.ring ? c.x <= home[0] : c.x + gap + c.w > bounds[2];
    if (c.x + gap + c.w > bounds[2]) left = true;
    if (c.x - gap - c.w < bounds[0]) left = false;
    c.left = left ? 1 : 0;
    c.bx = left ? c.x - gap - c.w : c.x + gap;
    c.by = c.y - big * 0.55;
    for (const b of boxes) {
      if (hit({ x: c.bx, y: c.by, w: c.w, h: c.h }, b)) c.by = c.y >= b.y + b.h / 2 ? b.y + b.h + 2 * unit : b.y - c.h - 2 * unit;
    }
    boxes.push({ x: c.bx, y: c.by, w: c.w, h: c.h, held: true });
  }
  // No name may be printed under a marker.
  for (const c of claim) if (c.grow > 0) boxes.push({ x: c.x - 8 * unit, y: c.y - 8 * unit, w: 16 * unit, h: 16 * unit, held: true });

  const items = labels.map((l) => {
    const [x, y] = to(at(l.pos)), { text, px, font, track } = setting(l, size);
    const w = measure(ctx, text, font, track), box = { x: x + 6 * unit, y: y - size * 0.6, w, h: size * 1.2 };
    const same = claim.some((c) => Math.hypot(c.x - x, c.y - y) < 14 * unit || c.text === l.text);
    const inside = box.x > bounds[0] && box.x + w < bounds[2] && box.y > bounds[1] && box.y + box.h < bounds[3];
    return { l, text, font, track, px, ...box, held: f.moving && l.alpha > 0.5, skip: same, inside };
  });
  return { claim, numerals, boxes, items, home, big, size, bold, sub };
}

// The names' whole performance, worked out before it starts: `frameAt(j)` gives
// the drawing state at step j of `steps`.
export function rehearse(ctx, frameAt, steps) {
  const boxes = [], busy = [];
  let unit = 1, air;
  for (let j = 0; j < steps; j++) {
    const f = frameAt(j), a = arrange(ctx, f);
    ({ unit, air } = f);
    busy.push([...a.boxes, ...a.numerals]);
    boxes.push(a.items.map((it) => (it.skip || !it.inside || f.hidden?.(it.l) ? null : it)));
  }
  return planLabels(boxes, busy, 7, (air ?? 3) * unit);
}

// labels: [{ text, pos, rank, alpha }] in order of importance. `alpha` eases
// between frames so names fade rather than blink. With a `goal` from rehearse()
// they follow it; without one, visible names may touch a little while `moving`
// but never once the map is at rest. Returns true while anything is still easing.
export function letter(ctx, f) {
  const { unit, settle, dt = 16 } = f, P = f.theme ?? PAPERS.day, HOT = css(P.fountain[0].slice(1));
  ctx.textBaseline = "middle";
  let busy = false;
  const { claim, numerals, boxes, items, home, big, size, bold, sub } = arrange(ctx, f);

  // Minute rings are numbered along one bearing, each as the wave gets there.
  for (const n of numerals) {
    const k = 0.7 + 0.3 * n.alpha, h = n.h * k, w = n.w * k;
    ctx.globalAlpha = Math.min(n.alpha * 1.6, 1);
    ctx.fillStyle = P.ink;
    ctx.beginPath();
    ctx.roundRect(n.cx - w / 2, n.cy - h / 2, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = P.sheet;
    ctx.textAlign = "center";
    ctx.letterSpacing = "0px";
    ctx.font = face(size * 0.94 * k, 800, "condensed");
    ctx.fillText(n.text, n.cx, n.cy + size * 0.05);
  }
  ctx.globalAlpha = 1;

  for (const c of claim) {
    if (!c.ring) continue;
    for (const [w, col] of [[7, P.sheet], [2.6, P.ink]]) {
      ctx.beginPath();
      ctx.moveTo(home[0], home[1]);
      ctx.lineTo(c.x, c.y);
      ctx.lineWidth = w * unit;
      ctx.strokeStyle = col;
      ctx.stroke();
    }
  }

  const goals = f.goal ?? (() => {
    const slack = (f.air ?? 3) * unit;
    const shown = placeLabels([...boxes, ...numerals, ...items], [-1e9, -1e9, 1e9, 1e9], slack).slice(boxes.length + numerals.length);
    return shown.map((ok, i) => ok && items[i].inside && !f.hidden?.(items[i].l));
  })();
  items.forEach((it, i) => {
    const goal = goals[i] ? 1 : 0, l = it.l;
    const step = dt / (goal ? 260 : 170);
    l.alpha = settle ? goal : l.alpha + Math.min(Math.max(goal - l.alpha, -step), step);
    if (l.alpha !== goal) busy = true;
    if (l.alpha < 0.02) return;
    ctx.globalAlpha = l.alpha;
    strike(ctx, it.text, it.x, it.y + it.h / 2, { font: it.font, track: it.track, px: it.px, colour: P.ink, paper: P.sheet, width: 4 * unit }, f.sprites, !f.moving);
    ctx.globalAlpha = 1;
  });

  for (const c of claim) {
    const dot = (r, col) => {
      ctx.beginPath();
      ctx.arc(c.x, c.y, r * unit, 0, 7);
      ctx.fillStyle = col;
      ctx.fill();
    };
    if (c.grow <= 0) continue;
    dot(c.dot + 3.5, P.sheet);
    dot(c.dot + 1, c.ring ? HOT : P.ink);
    dot(c.dot - 2.5, c.ring ? P.sheet : HOT);
    // A name changes sides by sliding across, never by jumping.
    let { left } = c, lift = c.by - c.y;
    if (f.glide && !settle) {
      const g = f.glide.get(c.text) ?? { left, lift }, k = 1 - Math.exp(-dt / 110);
      left = Math.abs(left - g.left) < 0.004 ? left : g.left + (left - g.left) * k;
      lift = Math.abs(lift - g.lift) < 0.2 ? lift : g.lift + (lift - g.lift) * k;
      if (left !== c.left || lift !== c.by - c.y) busy = true;
    }
    f.glide?.set(c.text, { left, lift });
    const line = (text, font, px, y) => {
      const w = measure(ctx, text, font), gap = 12 * unit;
      strike(ctx, text, c.x + gap - left * (2 * gap + w), y, { font, px, colour: P.ink, paper: P.sheet, width: 6 * unit }, f.sprites, !f.moving);
    };
    ctx.globalAlpha = c.alpha ?? Math.min(Math.max((c.grow - 0.6) / 0.4, 0), 1);
    line(proper(c.text), bold, big, c.y + lift + big * 0.55);
    if (c.sub) line(c.sub, c.loud ? bold : sub, c.loud ? big : size, c.y + lift + big * (c.loud ? 1.68 : 1.6));
    ctx.globalAlpha = 1;
  }
  return busy;
}
