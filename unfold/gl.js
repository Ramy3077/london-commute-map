// Live renderer. All geometry is uploaded once, with its position in all five
// states; a frame only changes a handful of uniforms, so the morph costs the
// same whatever it is doing.
import { COVER, FOUNTAIN, INK, SHEET } from "./core.js";

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const COMMON = `#version 300 es
precision highp float;
uniform float w[5];
uniform float cw[4];
uniform vec4 cam;      // centre x, y (km); clip units per km x, y
uniform vec2 view;     // css px
vec2 mixPos(vec4 a, vec4 b, vec2 c) {
  return w[0]*a.xy + w[1]*a.zw + w[2]*b.xy + w[3]*b.zw + w[4]*c;
}
float mixTime(vec4 t) { return t.x*cw[0] + t.y*cw[1] + t.z*cw[2] + t.w*cw[3]; }
vec2 clip(vec2 p) { return (p - cam.xy) * cam.zw; }
`;

const RAMP = `
vec3 fountain(float t) {
  const float T[${FOUNTAIN.length}] = float[](${FOUNTAIN.map((f) => f[0].toFixed(1)).join(",")});
  const vec3 C[${FOUNTAIN.length}] = vec3[](${FOUNTAIN.map((f) => `vec3(${f.slice(1).map((v) => (v / 255).toFixed(4)).join(",")})`).join(",")});
  vec3 c = C[0];
  for (int i = 1; i < ${FOUNTAIN.length}; i++) c = mix(c, C[i], clamp((t - T[i-1]) / (T[i] - T[i-1]), 0., 1.));
  return c;
}`;

const LINE_VS = `${COMMON}
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
layout(location=4) in vec4 a1; layout(location=5) in vec4 b1; layout(location=6) in vec2 c1;
layout(location=7) in vec4 t0; layout(location=8) in vec4 t1;
uniform float width; uniform float dpr;
out float vSide; out float vHalf; out float vT;
void main() {
  vec2 p = clip(mixPos(a0, b0, c0)) * view * .5, q = clip(mixPos(a1, b1, c1)) * view * .5;
  vec2 d = q - p; float L = max(length(d), 1e-4); d /= L;
  vT = mixTime(mix(t0, t1, corner.x));
  float h = .5 * width;
  float o = h + .75 / dpr;
  float cap = min(h * .5, .4);
  vec2 s = mix(p, q, corner.x) + d * (corner.x * 2. - 1.) * cap + vec2(-d.y, d.x) * corner.y * o;
  vSide = corner.y * o; vHalf = h;
  gl_Position = vec4(s / (view * .5), 0., 1.);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in float vSide; in float vHalf; in float vT;
uniform vec4 colour; uniform float useRamp; uniform float dpr;
out vec4 o;
${RAMP}
void main() {
  float cover = clamp((vHalf - abs(vSide)) * dpr + .5, 0., 1.) * min(1., vHalf * 2. * dpr);
  float a = cover * colour.a;
  o = vec4(mix(colour.rgb, fountain(vT), useRamp) * a, a);
}`;

const MESH_VS = `${COMMON}
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
layout(location=7) in vec4 t0;
out float vT; out vec2 vP;
void main() { vec2 p = mixPos(a0, b0, c0); vP = p; vT = mixTime(t0); gl_Position = vec4(clip(p), 0., 1.); }`;

const MESH_FS = `#version 300 es
precision highp float;
in float vT; in vec2 vP;
uniform vec4 colour; uniform float useRamp;
out vec4 o;
${RAMP}
void main() { o = vec4(mix(colour.rgb, fountain(vT), useRamp) * colour.a, colour.a); }`;

// The ruling is printed on the cloth, not drawn on the screen: ink is decided
// by where a pixel sits on the unwarped sheet, so lines swell and narrow with
// the stretch. Where they crowd below a pixel it settles to an even tint.
const CLOTH_VS = MESH_VS.replace("out float vT; out vec2 vP;", "layout(location=9) in vec2 cloth; out float vT; out vec2 vC;")
  .replace("vP = p;", "vC = cloth;");
const CLOTH_FS = `#version 300 es
precision highp float;
in float vT; in vec2 vC;
uniform vec3 sheet;
out vec4 o;
${RAMP}
void main() {
  float far = smoothstep(${COVER.from.toFixed(1)}, ${COVER.to.toFixed(1)}, vT);
  float c = mix(${COVER.unsure.toFixed(3)}, mix(${COVER.near.toFixed(3)}, ${COVER.far.toFixed(3)}, far), vC.y);
  float px = max(length(vec2(dFdx(vC.x), dFdy(vC.x))), 1e-5);
  float d = abs(fract(vC.x + .5) - .5);              // 0 on the line, .5 between
  float a = clamp((c * .5 - d) / px + .5, 0., 1.);
  a = mix(a, c, smoothstep(.45, .9, px));
  o = vec4(mix(sheet, fountain(vT), a), 1.);
}`;

const DOT_VS = `${COMMON}
layout(location=0) in vec2 corner;
layout(location=1) in vec4 a0; layout(location=2) in vec4 b0; layout(location=3) in vec2 c0;
uniform float radius;
out vec2 vC;
void main() {
  vC = vec2(corner.x * 2. - 1., corner.y) * (radius + 1.);
  gl_Position = vec4(clip(mixPos(a0, b0, c0)) + vC / (view * .5), 0., 1.);
}`;

const DOT_FS = `#version 300 es
precision highp float;
in vec2 vC; uniform float radius; uniform float dpr; uniform vec4 colour; uniform vec4 fill;
out vec4 o;
void main() {
  float r = length(vC);
  float outer = clamp((radius - r) * dpr + .5, 0., 1.), inner = clamp((radius * .52 - r) * dpr + .5, 0., 1.);
  vec3 c = mix(colour.rgb, fill.rgb, inner);
  float a = outer * colour.a;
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

export function createRenderer(canvas, scene) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: "high-performance" });
  if (!gl) return null;
  const line = program(gl, LINE_VS, LINE_FS), tri = program(gl, MESH_VS, MESH_FS), dot = program(gl, DOT_VS, DOT_FS), cloth = program(gl, CLOTH_VS, CLOTH_FS);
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
    ground: meshLayer(scene.ground, 0), river: meshLayer(scene.river, 0),
    edge: lineLayer(scene.edge),
    boroughs: lineLayer(scene.boroughs), rail: lineLayer(scene.rail), riverRing: lineLayer(scene.riverRing),
    rings: scene.rings.map((set) => set.map((r) => ({ minutes: r.minutes, ...lineLayer(r) }))),
    stations: meshLayer(scene.stations, 1),
  };
  gl.bindVertexArray(L.ground.vao);
  const own = new Float32Array(scene.ground.count * 2);
  scene.ground.sure.forEach((v, i) => { own[i * 2] = Math.floor(i / (scene.ground.nx + 1)); own[i * 2 + 1] = v; });
  buffer(gl.ARRAY_BUFFER, own);
  attr(9, 2, 8, 0, 0);
  gl.bindVertexArray(null);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const inkC = rgb(INK), sheetC = rgb(SHEET);

  return function draw(f) {
    const { width, height, dpr, weights, colour, centre, scale, offset, style: S } = f;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const cam = [centre[0] - offset[0] / scale, centre[1] + offset[1] / scale, (2 * scale) / width, (2 * scale) / height];
    const use = (prog) => {
      gl.useProgram(prog.p);
      gl.uniform1fv(prog.u.w, weights);
      if (prog.u.cw) gl.uniform1fv(prog.u.cw, colour);
      gl.uniform4fv(prog.u.cam, cam);
      if (prog.u.view) gl.uniform2f(prog.u.view, width, height);
      if (prog.u.dpr) gl.uniform1f(prog.u.dpr, dpr);
    };
    const fill = (layer, c, a, ramp = 0) => {
      gl.uniform4f(tri.u.colour, ...c, a);
      gl.uniform1f(tri.u.useRamp, ramp);
      gl.bindVertexArray(layer.vao);
      gl.drawElements(gl.TRIANGLES, layer.n, gl.UNSIGNED_SHORT, 0);
    };
    const stroke = (layer, c, a, w, ramp = 0) => {
      if (a < 0.004) return;
      gl.uniform4f(line.u.colour, ...c, a);
      gl.uniform1f(line.u.width, w);
      gl.uniform1f(line.u.useRamp, ramp);
      gl.bindVertexArray(layer.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layer.n);
    };

    use(cloth);
    gl.uniform3f(cloth.u.sheet, ...sheetC);
    gl.bindVertexArray(L.ground.vao);
    gl.drawElements(gl.TRIANGLES, L.ground.n, gl.UNSIGNED_SHORT, 0);
    use(tri);
    fill(L.river, rgb(S.riverInk), 1);
    use(line);
    stroke(L.boroughs, sheetC, 1, S.borough);
    stroke(L.edge, inkC, 1, S.edge, 1);
    L.rings.forEach((set, k) => {
      const a = colour[k];
      if (a < 0.01) return;
      for (const r of set) stroke(r, sheetC, a, S.ring);
    });
    stroke(L.rail, sheetC, 0.9, S.rail * 2.7);
    stroke(L.rail, inkC, 1, S.rail);
    use(dot);
    gl.uniform1f(dot.u.radius, S.station);
    gl.uniform4f(dot.u.colour, ...inkC, 1);
    gl.uniform4f(dot.u.fill, ...sheetC, 1);
    gl.bindVertexArray(L.stations.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, L.stations.n);
    gl.bindVertexArray(null);
  };
}
