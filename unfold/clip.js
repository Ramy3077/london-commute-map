// Makes a short film on the device: frames in, one MP4 out. Nothing is uploaded.
// WebCodecs compresses each frame as fast as the device can; the few boxes an
// MP4 needs around that are written here, so there is no library to load.

const bytes = (...parts) => {
  const all = parts.map((p) => (typeof p === "number" ? new Uint8Array([p >>> 24, p >>> 16, p >>> 8, p]) : typeof p === "string" ? new TextEncoder().encode(p) : p instanceof Uint8Array ? p : new Uint8Array(p)));
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  all.reduce((i, a) => (out.set(a, i), i + a.length), 0);
  return out;
};
const box = (type, ...body) => { const b = bytes(...body); return bytes(b.length + 8, type, b); };
const zero = (n) => new Uint8Array(n);
const short = (n) => [n >> 8, n & 255];
const UNITY = bytes(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// samples: [{ data, key }], all the same length. `codec` is { type, config }:
// the sample entry's name and its finished configuration box.
export function mp4(samples, { width, height, fps, codec }) {
  const scale = fps * 512, time = samples.length * 512, n = samples.length;
  const entry = box(codec.type, zero(6), short(1), zero(16), short(width), short(height), 0x480000, 0x480000, 0, short(1), zero(32), short(24), [255, 255], codec.config,
    box("colr", "nclx", short(1), short(1), short(1), [codec.full ? 128 : 0]));
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const head = (offset) => box("moov",
    box("mvhd", 0, 0, 0, scale, time, 0x10000, short(256), zero(10), UNITY, zero(24), 2),
    box("trak",
      box("tkhd", 3, 0, 0, 1, 0, time, zero(8), zero(8), UNITY, width << 16, height << 16),
      box("mdia",
        box("mdhd", 0, 0, 0, scale, time, 0x55c40000),
        box("hdlr", 0, 0, "vide", zero(12), "London\0"),
        box("minf",
          box("vmhd", 1, zero(8)),
          box("dinf", box("dref", 0, 1, box("url ", 1))),
          box("stbl",
            box("stsd", 0, 1, entry),
            box("stts", 0, 1, n, 512),
            box("stss", 0, keys.length, ...keys),
            box("stsc", 0, 1, 1, n, 1),
            box("stsz", 0, 0, n, ...samples.map((s) => s.data.length)),
            box("stco", 0, 1, offset))))));
  const type = box("ftyp", "isom", 512, "isom", "iso2", codec.type === "avc1" ? "avc1" : "vp09", "mp41");
  const moov = head(type.length + head(0).length + 8);
  return new Blob([type, moov, box("mdat", ...samples.map((s) => s.data))], { type: "video/mp4" });
}

const CODECS = [["avc1.640028", "avc1"], ["avc1.4d0028", "avc1"], ["avc1.42e028", "avc1"], ["vp09.00.40.08", "vp09"]];

async function* encodersFor(width, height, fps) {
  if (!globalThis.VideoEncoder) return;
  for (const [codec, type] of CODECS) {
    const config = { codec, width, height, framerate: fps, bitrate: 9e6 };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) yield { config, type }; } catch { /* try the next */ }
  }
}

// `draw(i)` paints frame i on `canvas`; `tell(share)` hears how far along it is.
// Saying yes to a codec is no promise: Firefox takes H.264 High and Main but
// hands frames back out of order, which these boxes cannot describe. It shows
// within a few frames, so the next codec is tried, and the recorder last.
export async function film(job) {
  for await (const use of encodersFor(job.canvas.width, job.canvas.height, job.fps)) {
    try { return await encode(use, job); } catch (e) { console.warn(use.config.codec, e); }
  }
  return record(job);
}

async function encode(use, { canvas, frames, fps, draw, tell }) {
  const { width, height } = canvas;
  const samples = [];
  const most = (4 * use.config.bitrate * frames) / fps / 8; // some encoders ignore the bitrate
  let failed = null, setup = null, last = -1, size = 0;
  const enc = new VideoEncoder({
    error: (e) => { failed = e; },
    output: (chunk, meta) => {
      if (chunk.timestamp <= last) failed = new Error("frames came back out of order");
      last = chunk.timestamp;
      if ((size += chunk.byteLength) > most) failed = new Error("the encoder ignored its bitrate");
      setup ??= meta?.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key" });
    },
  });
  enc.configure(use.config);
  for (let i = 0; i < frames && !failed; i++) {
    draw(i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
    frame.close();
    tell(i / frames);
    // Let the page breathe, and never queue more than the encoder can hold.
    do await new Promise((r) => setTimeout(r)); while (enc.encodeQueueSize > 4 && !failed);
  }
  if (!failed) await enc.flush();
  if (enc.state !== "closed") enc.close();
  if (failed) throw failed;
  const { description, colorSpace } = setup, full = !!colorSpace?.fullRange;
  const config = use.type === "avc1"
    ? box("avcC", new Uint8Array(description.buffer ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description))
    : box("vpcC", 0x1000000, [0, 40, 0x82 + full, 1, 1, 1], short(0));
  return mp4(samples, { width, height, fps, codec: { type: use.type, config, full } });
}

// Older browsers: play it through once in real time and record that.
async function record({ canvas, frames, fps, draw, tell }) {
  if (!globalThis.MediaRecorder || !canvas.captureStream) throw new Error("no recorder");
  const type = ["video/mp4", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("no recorder");
  draw(0);
  const rec = new MediaRecorder(canvas.captureStream(fps), { mimeType: type, videoBitsPerSecond: 9e6 }), parts = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const ended = new Promise((ok, no) => { rec.onstop = ok; rec.onerror = () => no(new Error("recording failed")); });
  rec.start();
  const t0 = performance.now();
  for (let i = 0; i < frames;) {
    await new Promise(requestAnimationFrame);
    i = Math.floor(((performance.now() - t0) / 1000) * fps);
    if (i < frames) draw(i);
    tell(Math.min(i / frames, 1));
  }
  rec.stop();
  await ended;
  return new Blob(parts, { type });
}
