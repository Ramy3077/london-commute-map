// Drives unfold.html in Chromium. Not part of CI (it needs a browser):
//   python3 -m http.server 8123 &  node tests/unfold_browser.cjs [screenshot folder]
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const URL_ = process.env.URL || "http://localhost:8123/unfold.html";
const out = process.argv[2];

(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const open = async (opts, hash = "") => {
    const page = await (await browser.newContext(opts)).newPage();
    page.on("pageerror", (e) => { throw e; });
    await page.goto(URL_ + hash);
    await page.waitForFunction(() => window.unfold);
    await page.waitForTimeout(300);
    return page;
  };
  const wide = { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: "reduce" };
  const check = (name) => console.log("ok", name);

  await Promise.all([
    (async () => {
      const p = await open(wide);
      await p.focus("#map");
      await p.keyboard.press("Enter");
      assert.equal(await p.textContent("#unit"), "minutes");
      assert.equal(await p.getAttribute("#go", "aria-pressed"), "true");
      await p.keyboard.press("ArrowUp");
      assert.match(await p.textContent("#reading"), /minutes? door to desk/);
      await p.keyboard.press("Escape");
      assert.equal(await p.textContent("#reading"), "");
      check("map by keyboard");
      await p.focus("#q");
      await p.keyboard.type("kings c");
      assert.equal(await p.getAttribute("#q", "aria-expanded"), "true");
      await p.keyboard.press("Enter");
      assert.match(await p.textContent("#reading"), /King's Cross/);
      check("search by keyboard");
      await p.focus('#dests input[value="0"]');
      await p.keyboard.press("ArrowDown");
      assert.match(p.url(), /from=kings-cross&in=minutes&follow=/);
      check("stations by keyboard, and a link that remembers");
      await p.focus("#fold");
      await p.keyboard.press("Home");
      assert.equal(await p.textContent("#unit"), "miles");
      check("fold slider by keyboard");
      await p.click(".table summary");
      await p.waitForSelector("#rows tr"); // the toggle event is asynchronous
      assert.equal(await p.locator("#rows tr").count(), 145);
      check("text table lists every district");
      const size = await p.evaluate(async () => {
        const c = window.unfold.poster();
        const b = await new Promise((r) => c.toBlob(r));
        return [c.width, c.height, b.size];
      });
      assert.deepEqual(size.slice(0, 2), [3400, 4808]);
      check(`poster ${size}`);
    })(),
    (async () => {
      const p = await open(phone);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
      await p.tap("#go");
      assert.equal(await p.textContent("#unit"), "minutes");
      const box = await p.locator("#map").boundingBox();
      await p.touchscreen.tap(box.x + 250, box.y + 260);
      assert.match(await p.textContent("#reading"), /miles? from Liverpool Street/);
      check("phone: no sideways scroll, tap to redraw, tap to follow");
      const small = await p.evaluate(() => [...document.querySelectorAll("button, #q, .dests label, summary")]
        .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 32).map((e) => e.textContent));
      assert.deepEqual(small, []);
      check("phone: touch targets");
    })(),
    (async () => {
      const p = await open({ ...wide, reducedMotion: "no-preference" });
      await p.click("#finds li:nth-child(1) button");
      await p.waitForFunction(() => window.unfold.S.dest === 2 && window.unfold.S.fold === 1 && !window.unfold.S.anim, null, { timeout: 20000 });
      assert.match(await p.textContent("#reading"), /Dalston.*Stoke Newington/);
      check("a find plays through");
      // Change of mind half way: no jump, ends where asked.
      await p.evaluate(() => { window.unfold.go({ dest: 3, fold: 1 }); setTimeout(() => window.unfold.go({ dest: 1, fold: 1 }), 900); });
      await p.waitForTimeout(1500);
      await p.waitForFunction(() => !window.unfold.S.anim, null, { timeout: 20000 });
      assert.deepEqual(await p.evaluate(() => window.unfold.S.weights), [0, 0, 1, 0, 0]);
      check("interrupted journeys settle");
      // There, onward, and back again, each in mid-air: the last frame before
      // rest must already look like rest.
      const jump = await p.evaluate(async () => {
        const { S, go } = window.unfold, wait = (ms) => new Promise((r) => setTimeout(r, ms));
        go({ dest: 0, fold: 1, ms: 0 });
        go({ dest: 1 }); await wait(1200);
        go({ dest: 2 }); await wait(1300);
        go({ dest: 1 });
        let before = S.colour;
        while (S.anim) { before = S.colour; await new Promise(requestAnimationFrame); }
        return Math.max(...S.colour.map((c, i) => Math.abs(c - before[i])));
      });
      assert.ok(jump < 0.2, `colour jumps by ${jump}`);
      check("there, onward and back again lands without a jump");
      // The fairest place visits four maps. Each must land before the next leaves.
      const landed = await p.evaluate(async () => {
        const { S } = window.unfold, seen = new Set(), t0 = performance.now();
        document.querySelectorAll("#finds button")[3].click();
        while (seen.size < 4 && performance.now() - t0 < 45000) {
          await new Promise(requestAnimationFrame);
          if (!S.anim && S.fold === 1 && S.follow.length) seen.add(S.dest);
        }
        return [...seen];
      });
      assert.deepEqual(landed, [0, 1, 2, 3]);
      check("the fairest place lands on every map");
    })(),
    (async () => {
      const p = await open({ ...wide, reducedMotion: "no-preference" });
      assert.equal(await p.evaluate(() => location.hash), "");
      await p.waitForFunction(() => window.unfold.S.demo.length === 2 && window.unfold.S.fold === 1, null, { timeout: 40000 });
      await p.waitForFunction(() => window.unfold.S.demo.length === 0 && location.hash, null, { timeout: 40000 });
      assert.match(p.url(), /from=liverpool-street&in=minutes/);
      check("the opening plays and hands over");
    })(),
    (async () => {
      const p = await open({ ...wide, reducedMotion: "no-preference" });
      await p.keyboard.press("Tab");
      assert.deepEqual(await p.evaluate(() => [window.unfold.S.inked, window.unfold.S.demo.length, document.body.className]), [2, 0, ""]);
      check("any key ends the opening at once");
      await p.focus('#papers input[value="day"]');
      await p.keyboard.press("ArrowRight");
      assert.match(p.url(), /paper=night/);
      assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor && document.documentElement.dataset.paper), "night");
      check("night paper by keyboard, kept in the link");
      if (process.env.FILM) { // slow without a graphics chip
        const film = await p.evaluate(async () => { const b = await window.unfold.clip(() => {}); return [b.type, b.size]; });
        assert.match(film[0], /^video\//);
        assert.ok(film[1] > 500000);
        check(`film ${film}`);
        // Sharing refused, then merely cancelled.
        await p.evaluate(() => {
          navigator.canShare = () => true;
          navigator.share = () => Promise.reject(new DOMException("no", window.why));
          window.why = "NotAllowedError";
        });
        await p.click("#clip");
        await p.waitForFunction(() => /^Ready/.test(document.getElementById("clip-note").textContent), null, { timeout: 90000 });
        await p.evaluate(() => { window.why = "AbortError"; });
        await p.click("#film-share");
        assert.match(await p.textContent("#clip-note"), /^Ready/);
        await p.evaluate(() => { window.why = "NotAllowedError"; });
        await p.click("#film-share");
        await p.waitForFunction(() => /Save the film instead/.test(document.getElementById("clip-note").textContent), null, { timeout: 5000 });
        check("a failed share says so, a cancelled one does not");
      }
    })(),
    (async () => {
      const ctx = await browser.newContext(wide);
      await ctx.addInitScript(() => {
        const g = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (t, ...a) { return t === "webgl2" ? null : g.call(this, t, ...a); };
      });
      const p = await ctx.newPage();
      await p.goto(`${URL_}#from=paddington&in=minutes`);
      await p.waitForTimeout(1200);
      const inked = await p.evaluate(() => {
        const c = document.getElementById("ink"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) n += d[i] > 200;
        return n / (d.length / 4);
      });
      assert.ok(inked > 0.25);
      check("draws without WebGL");
      if (out) await p.screenshot({ path: `${out}/no-webgl.png` });
    })(),
  ]);
  await browser.close();
})().catch((e) => { console.error("FAILED", e); process.exit(1); });
