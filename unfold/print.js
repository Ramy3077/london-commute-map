// The two things to take away: an A-series poster and a short looping film.
// Both are set here in type and take the map itself from the same press.
import { PAPERS, ink, cover, motion, WAVES } from "./core.js";
import { face, letter } from "./plate.js";
import { film } from "./clip.js";

export const posterSize = [1000, 1414];
const SIZE = [540, 675], FPS = 30;
// Miles, pulled out, held, let go: it ends where it began, so it loops.
const ACTS = { hold: 12, out: 126, stay: 60, back: 102 };
export const clipFrames = ACTS.hold + ACTS.out + ACTS.stay + ACTS.back;

const css = (c) => `rgb(${c.join(",")})`;
function write(x, text, px, py, font, colour, { align = "left", track = 0 } = {}) {
  x.font = font;
  x.fillStyle = colour;
  x.textAlign = align;
  x.textBaseline = "alphabetic";
  x.letterSpacing = `${track}px`;
  x.fillText(text, px, py);
  const w = x.measureText(text).width;
  x.letterSpacing = "0px";
  return w;
}
// The largest size at which `text` fits `width`.
function fit(x, text, width, weight, stretch, track) {
  x.font = face(100, weight, stretch);
  x.letterSpacing = `${100 * track}px`;
  const w = x.measureText(text).width - 100 * track;
  x.letterSpacing = "0px";
  return (100 * width) / w;
}

const credit = (x, left, first, P) => [first, "Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights 2019."]
  .forEach((t, i) => write(x, t, left, 657 + i * 10, face(8, 400, "normal"), P.ink));

// "miles" and "minutes" begin alike, so only the ending turns over.
function title(x, left, base, px, turn, P) {
  const track = -0.03 * px, font = face(px, 800, "condensed");
  const w = write(x, "London in mi", left, base, font, P.ink, { track });
  const t = turn * turn * (3 - 2 * turn);
  x.save();
  x.beginPath();
  x.rect(left + w - px * 0.02, base - px * 0.76, px * 4, px * 0.79);
  x.clip();
  if (t < 1) write(x, "les", left + w, base - t * px * 0.92, font, P.ink, { track });
  if (t > 0) write(x, "nutes", left + w, base + (1 - t) * px * 0.92, font, P.ink, { track });
  x.restore();
}

export function sharing({ data, S, print, windowOn, rest, short, minuteish, labels, plan, goalAt, asOf }) {
  const K = data.km_per_min;
  const snapshot = () => ({ follow: [...S.follow], demo: [], paper: S.paper });
  const fresh = () => labels.map((l) => ({ ...l, alpha: 0 }));

  // The same ink on the same ruling as the map, at the map's own scale: ten
  // minutes here is as long as ten minutes there.
  function rule(x, left, top, scale, minutes, P) {
    const unit = minutes ? 10 * K * scale : 1.609344 * scale, n = minutes ? 7 : 8, high = 26, lines = 6;
    if (minutes) {
      for (let i = 0; i < n * unit; i++) {
        const t = (i / unit) * 10, c = cover(t);
        x.fillStyle = css(ink(t, P.fountain));
        for (let j = 0; j < lines; j++) x.fillRect(left + i, top + ((j + 0.5 - c / 2) * high) / lines, 1.4, (c * high) / lines);
      }
    } else {
      x.fillStyle = P.ink;
      for (let i = 0; i < n; i += 2) x.fillRect(left + i * unit, top + high - 7, unit, 7);
      x.fillRect(left, top + high - 1, n * unit, 1);
    }
    for (let i = 0; i <= n; i++) {
      const name = i === n ? `${minutes ? 70 : n} ${minutes ? "minutes" : "miles"}` : String(minutes ? i * 10 : i);
      write(x, name, left + i * unit - (i ? 5 : 0), top + high + 20, face(14, 700, "condensed"), P.ink);
    }
  }

  // A3 at 290 dpi, kept under the 16.7 megapixels that phones allow a canvas.
  function poster(width = 3400) {
    const [W, H] = posterSize, z = width / W, m = 62, who = snapshot(), P = PAPERS[who.paper];
    const c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = width;
    c.height = Math.round((width * H) / W);
    x.scale(z, z);
    x.fillStyle = P.paper;
    x.fillRect(0, 0, W, H);
    const k = S.dest, minutes = S.fold > 0.5, top = 34, tall = 966;
    const v = windowOn(W, tall, z, [m, 34, W - m, tall - 28], { bounds: [m / 2, 8, W - m / 2, tall - 8] });
    const { picture, f } = print(v, rest(k, S.fold), { who });
    x.drawImage(picture, 0, top, W, tall);
    x.save();
    x.translate(0, top);
    letter(x, { ...f, labels: fresh(), settle: true, style: { ...f.style, type: 12.5 } });
    x.restore();

    const name = `London in ${minutes ? "minutes" : "miles"}`, px = fit(x, "London in minutes", W - 2 * m, 800, "condensed", -0.03);
    const base = 1128;
    write(x, name, m - px * 0.045, base, face(px, 800, "condensed"), P.ink, { track: -0.03 * px });
    if (S.fold < 0.01 || S.fold > 0.99) rule(x, m, base + 34, f.scale, minutes, P);
    const e = data.dests[k].error, body = face(16.5, 450, "semi-condensed"), y = base + 136;
    write(x, `Measured from ${short(k)}`, m, y, face(23, 800, "semi-condensed"), P.ink);
    const part = S.fold > 0.01 && S.fold < 0.99;
    const say = part
      ? [`Caught ${Math.round(S.fold * 100)}% of the way from miles to minutes. The ink is the`, "journey, by TfL’s planner: red ground is a short one and green", "a long one."]
      : minutes
      ? ["Every place sits as far from the station as the journey in takes,", "door to station, by TfL’s planner. Railways and river are pulled", `to fit. Half of all districts are drawn within ${minuteish(e.median)} of their time.`]
      : ["The map as it is on the ground. The ink is the journey:", "by TfL’s planner, red ground is a short one and green a long one,", "whatever the distance."];
    say.forEach((t, i) => write(x, t, W - m - 470, y - 5 + i * 22, body, P.ink));
    [`Powered by TfL Open Data, ${asOf}. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and database rights 2019.`,
      "River and borough edges: Office for National Statistics, Open Government Licence v3.0. Rail alignments © OpenStreetMap contributors, ODbL, prepared by Oliver O’Brien.", "National Rail lines other than Thameslink are not drawn."]
      .forEach((t, i) => write(x, t, m, H - 64 + i * 14, face(9.6, 400, "normal"), P.ink));
    return c;
  }

  // One portrait picture to send: the sentence, and the map that shows it.
  function card(say, width = 1080) {
    const [W, H] = SIZE, z = width / W, m = 26, who = snapshot(), P = PAPERS[who.paper], k = S.dest;
    const c = document.createElement("canvas"), x = c.getContext("2d", { alpha: false });
    c.width = width;
    c.height = Math.round(H * z);
    x.scale(z, z);
    x.fillStyle = P.paper;
    x.fillRect(0, 0, W, H);
    let px = 40, lines;
    for (; px > 22; px--) {
      x.font = face(px, 800, "condensed");
      x.letterSpacing = `${-0.015 * px}px`;
      lines = [""];
      for (const w of say.split(" ")) {
        const next = `${lines.at(-1)} ${w}`.trim();
        if (x.measureText(next).width > W - 2 * m) lines.push(w);
        else lines[lines.length - 1] = next;
      }
      if (lines.length <= 3) break;
    }
    x.letterSpacing = "0px";
    lines.forEach((t, i) => write(x, t, m, 24 + px * 0.78 + i * px * 1.02, face(px, 800, "condensed"), P.ink, { track: -0.015 * px }));
    const top = 24 + lines.length * px * 1.02 + 4, tall = 606 - top;
    const v = windowOn(W, tall, z, [m, 14, W - m, tall - 16], { air: 4, bounds: [8, 4, W - 8, tall - 4] });
    const { picture, f } = print(v, rest(k, 1), { who });
    x.drawImage(picture, 0, top, W, tall);
    x.save();
    x.translate(0, top);
    letter(x, { ...f, labels: fresh(), settle: true, style: { ...f.style, type: 12.5 } });
    x.restore();
    write(x, "London in minutes", m, 630, face(20, 800, "condensed"), P.ink);
    write(x, `Distance here is journey time to ${short(k)}, by TfL’s journey planner`, m, 646, face(12.5, 600, "semi-condensed"), P.ink);
    credit(x, m, `Powered by TfL Open Data, ${asOf}. © OpenStreetMap contributors.`, P);
    return c;
  }

  async function clip(tell) {
    const [W, H] = SIZE, z = 2, k = S.dest, who = snapshot(), P = PAPERS[who.paper], m = 26, tall = 566;
    const c = document.createElement("canvas"), x = c.getContext("2d", { alpha: false });
    c.width = W * z;
    c.height = H * z;
    const v = windowOn(W, tall, z, [m, 22, W - m, tall - 24], { air: 4, bounds: [8, 6, W - 8, tall - 4] });
    const still = [rest(k, 0), rest(k, 1)], names = fresh(), glide = new Map();
    const colour = still[0].colour, way = (a, b, wave) => motion({ ...still[b], ...wave, clock: 0, from: still[a].from, to: still[b].from, colour, colourTo: colour, foldFrom: a, foldTo: b });
    const moves = [way(0, 1, WAVES.fold), way(1, 0, WAVES.back)], goals = moves.map((q) => plan(q, { ...v, who }));
    const px = fit(x, "London in minutes", W - 2 * m, 800, "condensed", -0.03);
    const draw = (i) => {
      const { hold, out, stay } = ACTS;
      let q = still[0], goal = null;
      if (i >= hold && i < hold + out) { q = { ...moves[0], clock: (i - hold + 1) / out }; goal = goals[0]; }
      else if (i >= hold + out && i < hold + out + stay) q = still[1];
      else if (i >= hold + out + stay) { q = { ...moves[1], clock: (i - hold - out - stay + 1) / ACTS.back }; goal = goals[1]; }
      const { picture, f } = print(v, q, { who });
      x.setTransform(z, 0, 0, z, 0, 0);
      x.fillStyle = P.paper;
      x.fillRect(0, 0, W, H);
      x.drawImage(picture, 0, 0, W, tall);
      const style = { ...f.style, type: 12.5 };
      letter(x, { ...f, style, labels: names, goal: goal && goalAt(goal, q.clock), glide, sprites: z, moving: !!goal, settle: i === 0, dt: 1000 / FPS });
      title(x, m - px * 0.04, 622, px, Math.min(Math.max((f.fold - 0.3) / 0.4, 0), 1), P);
      write(x, `Measured from ${short(k)}, door to station, by TfL’s journey planner`, m, 645, face(14, 600, "semi-condensed"), P.ink);
      credit(x, m, "Powered by TfL Open Data. © OpenStreetMap contributors.", P);
    };
    return film({ canvas: c, frames: clipFrames, fps: FPS, draw, tell });
  }
  return { poster, clip, card };
}
