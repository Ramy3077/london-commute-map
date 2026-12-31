// Live renderer. All geometry is uploaded once, with its position in all five
// states; a frame only changes a handful of uniforms, so the morph costs the
// same whatever it is doing.
import { COVER, FOUNTAIN } from "./core.js";
import { relief } from "./scene.js";

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const COMMON = `#version 300 es
precision highp float;
uniform float wa[5], wb[5];  // weights the cloth is leaving, and going to
uniform vec4 beat;           // clock, lag, breath, lead
uniform vec4 beat2;          // overshoot, rim (km), even, how far the ink has run
uniform vec4 crest;          // where the wave front is, its height, its width
uniform vec4 own;            // one-hot: whose station the wave starts from
uniform vec4 ca, cb;         // whose minutes colour the ink, before and after
uniform vec2 ref[5];
uniform vec4 cam;            // centre x, y (km); clip units per km x, y
uniform vec2 view;           // css px
float gTau, gS, gW[5];
float pull(float t) {
  if (t <= 0.) return 0.;
  if (t >= 1.) return 1.;
  float g = clamp((t - .08) / .64, 0., 1.), r = max((t - .6) / .4, 0.);
  float s = g*g*g*(g*(g*6. - 15.) + 10.) + 1.3 * beat2.x * sin(6.2831853 * r) * (1. - r);
  float l = sin(3.14159265 * t / .2);
  return t < .2 ? s - beat.w * l * l : s;
}
// The same arithmetic as place() in core.js.
vec2 mixPos(vec4 a, vec4 b, vec2 c) {
  vec2 q = own.x*a.zw + own.y*b.xy + own.z*b.zw + own.w*c;
  gTau = min(length(q) / beat2.y, 1.);
  gS = pull(clamp(beat.x * (1. + beat.y) - beat.y * mix(gTau, .5, beat2.z), 0., 1.));
  float m = 2. * gS * (1. - gS);
  for (int i = 0; i < 5; i++) gW[i] = (1.-gS)*(1.-gS)*wa[i] + gS*gS*wb[i] + m * ((1. - beat.z) * (wa[i] + wb[i]) * .5 + (i == 0 ? beat.z : 0.));
  return gW[0]*(a.xy-ref[0]) + gW[1]*(a.zw-ref[1]) + gW[2]*(b.xy-ref[2]) + gW[3]*(b.zw-ref[3]) + gW[4]*(c-ref[4]);
}
float mixTime(vec4 t) { return dot(t, mix(ca, cb, clamp(gS, 0., 1.))); }
float inked() { return smoothstep(0., .12, beat2.w - gTau); }
vec2 clip(vec2 p) { return (p - cam.xy) * cam.zw; }
`;

const RAMP = `
uniform vec4 roller[${FOUNTAIN.length}];
vec3 fountain(float t) {
  vec3 c = roller[0].yzw;
  for (int i = 1; i < ${FOUNTAIN.length}; i++) c = mix(c, roller[i].yzw, clamp((t - roller[i-1].x) / (roller[i].x - roller[i-1].x), 0., 1.));
  return c;
}`;

const LINE_VS = `${COMMON}
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
layout(location=4) in vec4 a1; layout(location=5) in vec4 b1; layout(location=6) in vec2 c1;
layout(location=7) in vec4 t0; layout(location=8) in vec4 t1;
uniform float width; uniform float dpr; uniform float arrive;
out float vSide; out float vHalf; out float vT; out float vA;
void main() {
  vec2 p = clip(mixPos(a0, b0, c0)) * view * .5, q = clip(mixPos(a1, b1, c1)) * view * .5;
  vec2 d = q - p; float L = max(length(d), 1e-4); d /= L;
  vT = mixTime(mix(t0, t1, corner.x));
  vA = inked() * mix(1., mix(.4, 1., smoothstep(.45, 1., 1. - gW[0])), arrive);
  float h = .5 * width;
  float o = h + .75 / dpr;
  float cap = min(h * .5, .4) * (1. - arrive);         // see-through lines must not overlap themselves
  vec2 s = mix(p, q, corner.x) + d * (corner.x * 2. - 1.) * cap + vec2(-d.y, d.x) * corner.y * o;
  vSide = corner.y * o; vHalf = h;
  gl_Position = vec4(s / (view * .5), 0., 1.);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in float vSide; in float vHalf; in float vT; in float vA;
uniform vec4 colour; uniform float useRamp; uniform float dpr;
out vec4 o;
${RAMP}
void main() {
  float cover = clamp((vHalf - abs(vSide)) * dpr + .5, 0., 1.) * min(1., vHalf * 2. * dpr);
  float a = cover * colour.a * vA;
  o = vec4(mix(colour.rgb, fountain(vT), useRamp) * a, a);
}`;

// The sheet's own outline, for its shadow.
const SHAPE_VS = `${COMMON}
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
void main() { gl_Position = vec4(clip(mixPos(a0, b0, c0)), 0., 1.); }`;
const SHAPE_FS = `#version 300 es
precision mediump float; out vec4 o; void main() { o = vec4(1.); }`;

const WASH_VS = `#version 300 es
uniform vec2 shift; out vec2 uv;
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; uv = p - shift; gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
const BLUR_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D tex; uniform vec2 along; out vec4 o;
void main() {
  float s = 0., n = 0.;
  for (int i = -6; i <= 6; i++) { float k = exp(-float(i*i) / 14.); s += k * texture(tex, uv + along * float(i)).r; n += k; }
  o = vec4(s / n);
}`;
const WASH_FS = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D tex; uniform vec4 colour; out vec4 o;
void main() { float a = texture(tex, uv).r * colour.a; o = vec4(colour.rgb * a, a); }`;

// The ruling is printed on the cloth, not drawn on the screen: ink is decided
// by where a pixel sits on the unwarped sheet, so lines swell and narrow with
// the stretch. Where they crowd below a pixel it settles to an even tint. The
// river is cut into the same cloth, with an engraver's lines along its banks.
const CLOTH_VS = `${COMMON}
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
layout(location=7) in vec4 t0; layout(location=9) in vec4 cloth; layout(location=10) in vec4 slope;
out float vT; out vec4 vC; out float vLight; out float vInk;
void main() {
  vec2 p = mixPos(a0, b0, c0);
  vT = mixTime(t0); vC = cloth; vInk = inked();
  float c = (gTau - crest.x) / crest.z, bump = exp(-c * c) * crest.y;
  vec2 out_ = p / (length(p) + .8);
  vLight = dot(slope, vec4(gW[1], gW[2], gW[3], gW[4])) + bump * c * dot(out_, vec2(-.6, .8)) * 1.7;
  gl_Position = vec4(clip(p), 0., 1.);
}`;
const CLOTH_FS = `#version 300 es
precision highp float;
in float vT; in vec4 vC; in float vLight; in float vInk;
uniform vec3 sheet, river, wave, dusk; uniform vec4 press;   // relief, shade, highlight, lit banks
uniform sampler2D banks;
out vec4 o;
${RAMP}
float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float grain(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float far = smoothstep(${COVER.from.toFixed(1)}, ${COVER.to.toFixed(1)}, vT);
  float c = mix(${COVER.unsure.toFixed(3)}, mix(${COVER.near.toFixed(3)}, ${COVER.far.toFixed(3)}, far), vC.y);
  float px = max(length(vec2(dFdx(vC.x), dFdy(vC.x))), 1e-5);
  float d = abs(fract(vC.x + .5) - .5);              // 0 on the line, .5 between
  float a = clamp((c * .5 - d) / px + .5, 0., 1.);
  a = mix(a, c, smoothstep(.45, .9, px));
  float tooth = grain(vC.zw * vec2(620., 640.));
  a *= vInk * (.9 + .13 * tooth);
  vec3 col = mix(sheet, fountain(vT), min(a, 1.));

  float bank = texture(banks, vC.zw).r;
  float bx = max(length(vec2(dFdx(bank), dFdy(bank))), 1e-5);
  float wet = clamp(bank / bx + .5, 0., 1.) * vInk;
  if (wet > 0.) {
    float n = sqrt(max(bank, 0.) / .24) * 6.5, nx = max(length(vec2(dFdx(n), dFdy(n))), 1e-5);
    float line = clamp((.13 - abs(fract(n) - .5)) / nx + .5, 0., 1.) * smoothstep(.55, .18, nx) * step(1., n);
    float lit = press.w * (1. - smoothstep(1.1, 2.1, bank / bx));   // the embankment, by lamplight
    col = mix(col, mix(river, wave, max(line * (.75 - .1 * floor(n)), lit)), wet);
  }
  float l = clamp(vLight, -1., 1.) * press.x;
  col = l < 0. ? col * mix(vec3(1.), dusk, min(-l * press.y, 1.)) : mix(col, vec3(1.), l * press.z * (1. - .7 * wet));
  o = vec4(col, 1.);
}`;

const DOT_VS = `${COMMON}
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
uniform float radius;
out vec2 vC; out float vA;
void main() {
  vC = vec2(corner.x * 2. - 1., corner.y) * (radius + 1.);
  gl_Position = vec4(clip(mixPos(a0, b0, c0)) + vC / (view * .5), 0., 1.);
  vA = inked();
}`;

const DOT_FS = `#version 300 es
precision highp float;
in vec2 vC; in float vA; uniform float radius; uniform float dpr; uniform float soft; uniform vec4 colour; uniform vec4 fill;
out vec4 o;
void main() {
  float r = length(vC);
  if (soft > 0.) { float g = max(1. - r / radius, 0.); o = vec4(colour.rgb * g * g * soft * vA, 0.); return; }
  float outer = clamp((radius - r) * dpr + .5, 0., 1.), inner = clamp((radius * .52 - r) * dpr + .5, 0., 1.);
  vec3 c = mix(colour.rgb, fill.rgb, inner);
  float a = outer * colour.a * vA;
  o = vec4(c * a, a);
}`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name;
    u[name.replace("[0]", "")] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export function createRenderer(canvas, scene, antialias = true) {
  const gl = canvas.getContext("webgl2", { antialias, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  if (!gl) return null;
  const line = program(gl, LINE_VS, LINE_FS), dot = program(gl, DOT_VS, DOT_FS), cloth = program(gl, CLOTH_VS, CLOTH_FS);
  const shape = program(gl, SHAPE_VS, SHAPE_FS), blur = program(gl, WASH_VS, BLUR_FS), wash = program(gl, WASH_VS, WASH_FS);
  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);

  const F = 4, STRIDE = 14 * F; // ten position floats, four times
  const interleave = ({ pos, time, count }) => {
    const out = new Float32Array(count * 14);
    for (let i = 0; i < count; i++) {
      out.set(pos.subarray(i * 10, i * 10 + 10), i * 14);
      out.set(time.subarray(i * 4, i * 4 + 4), i * 14 + 10);
    }
    return out;
  };
  const buffer = (target, data) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return b;
  };
  const attr = (loc, size, stride, offset, divisor) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(loc, divisor);
  };
  const cornerAttr = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    attr(0, 2, 8, 0, 0);
  };

  // One instance per segment, so a segment never joins two separate lines.
  function lineLayer(layer) {
    const v = interleave(layer), segs = [];
    for (let l = 0; l + 1 < layer.starts.length; l++) {
      for (let i = layer.starts[l]; i + 1 < layer.starts[l + 1]; i++) segs.push(i);
    }
    const data = new Float32Array(segs.length * 28);
    segs.forEach((i, k) => data.set(v.subarray(i * 14, i * 14 + 28), k * 28));
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    cornerAttr();
    buffer(gl.ARRAY_BUFFER, data);
    const S = 28 * F;
    attr(1, 4, S, 0, 1); attr(2, 4, S, 4 * F, 1); attr(3, 2, S, 8 * F, 1); attr(7, 4, S, 10 * F, 1);
    attr(4, 4, S, 14 * F, 1); attr(5, 4, S, 18 * F, 1); attr(6, 2, S, 22 * F, 1); attr(8, 4, S, 24 * F, 1);
    return { vao, n: segs.length };
  }
  function meshLayer(layer, divisor) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    if (divisor) cornerAttr();
    buffer(gl.ARRAY_BUFFER, interleave(layer));
    attr(1, 4, STRIDE, 0, divisor); attr(2, 4, STRIDE, 4 * F, divisor);
    attr(3, 2, STRIDE, 8 * F, divisor); attr(7, 4, STRIDE, 10 * F, divisor);
    if (!divisor) buffer(gl.ELEMENT_ARRAY_BUFFER, layer.index);
    return { vao, n: divisor ? layer.count : layer.index.length };
  }

  const L = {
    ground: meshLayer(scene.ground, 0),
    edge: lineLayer(scene.edge),
    boroughs: lineLayer(scene.boroughs), rail: lineLayer(scene.rail),
    rings: scene.rings.map((set) => set.map((r) => ({ minutes: r.minutes, ...lineLayer(r) }))),
    stations: meshLayer(scene.stations, 1),
  };
  gl.bindVertexArray(L.ground.vao);
  const G = scene.ground, own = new Float32Array(G.count * 4), H = G.ys[G.ny] - G.ys[0];
  G.sure.forEach((v, i) => {
    const j = Math.floor(i / (G.nx + 1));
    own.set([j, v, (i % (G.nx + 1)) / G.nx, (G.ys[j] - G.ys[0]) / H], i * 4);
  });
  buffer(gl.ARRAY_BUFFER, own);
  attr(9, 4, 16, 0, 0);
  buffer(gl.ARRAY_BUFFER, (scene.slopes ??= relief(G)));
  attr(10, 4, 16, 0, 0);
  gl.bindVertexArray(null);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const texture = (w, h, inner, format, type, data) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return t;
  };
  const W = (scene.banks ??= scene.water());
  const banks = texture(W.w, W.h, gl.R16F, gl.RED, gl.FLOAT, W.data);
  // Two small pictures to blur the shadow in. Soft things need few pixels.
  const SOFT = 160;
  const pads = [0, 1].map(() => {
    const t = texture(SOFT, SOFT, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null), b = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, b);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, b };
  });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  return function draw(f) {
    const { width, height, dpr, motion: M, crest, inked = 2, lift = 0, centre, scale, offset, style: S, theme: P } = f;
    const cam = [centre[0] - offset[0] / scale, centre[1] + offset[1] / scale, (2 * scale) / width, (2 * scale) / height];
    const inkC = rgb(P.ink), sheetC = rgb(P.sheet), railC = rgb(P.rail);
    const roller = P.fountain.flatMap(([t, r, g, b]) => [t, r / 255, g / 255, b / 255]);
    const use = ({ p, u }) => {
      gl.useProgram(p);
      gl.uniform1fv(u.wa, M.from);
      gl.uniform1fv(u.wb, M.to);
      gl.uniform4f(u.beat, M.clock, M.lag, M.breath, M.lead);
      gl.uniform4f(u.beat2, M.over, M.rim, M.even, inked);
      gl.uniform4f(u.own, ...[0, 1, 2, 3].map((k) => +(k === M.k)));
      gl.uniform2fv(u.ref, M.refs);
      gl.uniform4fv(u.cam, cam);
      if (u.crest) gl.uniform4f(u.crest, crest?.at ?? 9, (crest?.high ?? 0) * P.swell, 0.1, 0);
      if (u.ca) { gl.uniform4fv(u.ca, M.colour); gl.uniform4fv(u.cb, M.colourTo); }
      if (u.view) gl.uniform2f(u.view, width, height);
      if (u.dpr) gl.uniform1f(u.dpr, dpr);
      if (u.roller) gl.uniform4fv(u.roller, roller);
    };
    const stroke = (layer, c, a, w, ramp = 0, arrive = 0) => {
      if (a < 0.004) return;
      gl.uniform4f(line.u.colour, ...c, a);
      gl.uniform1f(line.u.width, w);
      gl.uniform1f(line.u.useRamp, ramp);
      gl.uniform1f(line.u.arrive, arrive);
      gl.bindVertexArray(layer.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layer.n);
    };
    const ground = () => {
      gl.bindVertexArray(L.ground.vao);
      gl.drawElements(gl.TRIANGLES, L.ground.n, gl.UNSIGNED_SHORT, 0);
    };
    const flood = (to, from, along) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to);
      gl.bindTexture(gl.TEXTURE_2D, from);
      if (along) gl.uniform2f(blur.u.along, ...along);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    // The shadow the sheet throws on the table: tight at rest, long when lifted.
    gl.bindVertexArray(null);
    gl.viewport(0, 0, SOFT, SOFT);
    gl.clearColor(0, 0, 0, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, pads[0].b);
    gl.clear(gl.COLOR_BUFFER_BIT);
    use(shape);
    ground();
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.useProgram(blur.p);
    gl.uniform2f(blur.u.shift, 0, 0);
    const reach = (7 + 9 * lift) * scale / 42 / 3;
    flood(pads[1].b, pads[0].t, [reach / width, 0]);
    flood(pads[0].b, pads[1].t, [0, reach / height]);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); // can be less than asked for
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(wash.p);
    const drop = (scale / 42) * (7 + 12 * lift);
    gl.uniform2f(wash.u.shift, (0.55 * drop) / width, -drop / height);
    gl.uniform4f(wash.u.colour, ...rgb(P.shadow), P.depth * (1 - 0.25 * lift));
    flood(null, pads[0].t);

    use(cloth);
    gl.uniform3f(cloth.u.sheet, ...sheetC);
    gl.uniform3f(cloth.u.river, ...rgb(P.river));
    gl.uniform3f(cloth.u.wave, ...rgb(P.wave));
    gl.uniform3f(cloth.u.dusk, ...rgb(P.dusk));
    gl.uniform4f(cloth.u.press, P.relief, P.shade, P.glow ? 0.22 : 0.6, P.glow ? 0.95 : 0);
    gl.bindTexture(gl.TEXTURE_2D, banks);
    ground();
    use(line);
    stroke(L.boroughs, sheetC, 0.5, S.borough);
    stroke(L.edge, inkC, 1, S.edge, 1);
    L.rings.forEach((set, k) => {
      const before = M.colour[k], after = M.colourTo[k];
      if (Math.max(before, after) < 0.01) return;
      const a = before + (after - before) * f.done;
      for (const r of set) stroke(r, rgb(P.ring), a * P.ringInk, S.ring, 0, 1);
    });
    stroke(L.rail, sheetC, 0.9, S.rail * 2.9);
    stroke(L.rail, railC, 1, S.rail);
    use(dot);
    gl.bindVertexArray(L.stations.vao);
    gl.uniform4f(dot.u.fill, ...(P.glow ? [1, 0.86, 0.6] : sheetC), 1);
    if (P.glow) {
      gl.uniform1f(dot.u.soft, P.glow);
      gl.uniform1f(dot.u.radius, S.station * 5.5);
      gl.uniform4f(dot.u.colour, 1, 0.62, 0.3, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L.stations.n);
    }
    gl.uniform1f(dot.u.soft, 0);
    gl.uniform1f(dot.u.radius, S.station);
    gl.uniform4f(dot.u.colour, ...(P.glow ? sheetC : inkC), 1);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L.stations.n);
    gl.bindVertexArray(null);
  };
}
