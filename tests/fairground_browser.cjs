// Drives fairground.html in Chromium. Not part of CI. Needs Playwright:
//   python3 -m http.server 8123 &  then  node tests/fairground_browser.cjs
const assert = require("node:assert/strict");
const { chromium, devices } = require("playwright");
const URL_ = process.env.URL || "http://localhost:8123/fairground.html";

(async () => {
  const browser = await chromium.launch();
  const run = async (name, options, fn) => {
    const ctx = await browser.newContext(options), page = await ctx.newPage(), problems = [], asked = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("console", m => m.type() === "error" && problems.push(m.text()));
    page.on("request", r => { if (!r.url().startsWith(new URL(URL_).origin) && !r.url().startsWith("data:")) asked.push(r.url()); });
    try { await fn(page, ctx); assert.deepEqual(problems, []); assert.deepEqual(asked, [], "nothing leaves the site"); console.log("ok", name); }
    catch (e) { console.log("FAILED", name, "\n", e.message); process.exitCode = 1; }
    await ctx.close();
  };
  const place = p => p.textContent("#signName");
  const phone = devices["iPhone 13"], desk = { viewport: { width: 1280, height: 800 } };
  const centre = async l => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const AT = "#at=brixton,walthamstow-central,hampstead,greenwich";
  const FEW = "#at=tooting,wood-lane,bromley-north,highams-park";

  await Promise.all([
    run("phone: eight people by typing, inside the screen, race ends", phone, async p => {
      await p.goto(URL_); await p.tap("[data-add]");
      for (const q of ["brix", "waltham", "hamps", "greenw", "strat", "clapham j", "hammer", "wood gr"]) {
        await p.keyboard.type(q);
        if (await p.locator("#hits li").count()) await p.tap("#hits li >> nth=0"); else { for (const _ of q) await p.keyboard.press("Backspace"); await p.keyboard.type("oval"); await p.keyboard.press("Enter"); }
      }
      assert.equal(await p.locator("#chips li").count(), 8);
      await p.tap("#adderDone"); await p.waitForFunction(() => !document.body.classList.contains("racing"));
      assert.equal(await p.locator(".row").count(), 8);
      assert.ok(await p.isHidden("#addMore"));
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      const stage = await p.locator("#stage").boundingBox(), tools = await p.locator(".tools").boundingBox();
      for (const t of await p.locator(".token").all()) {
        const [x, y] = await centre(t);
        assert.ok(x > 15 && x < stage.width - 15 && y > 20 && y < stage.height - 25, `token at ${x},${y}`);
        assert.ok(x < tools.x || y < tools.y, "token under the buttons");
      }
    }),
    run("dragging changes the answer while the finger is still down", desk, async p => {
      await p.goto(URL_ + AT); await p.waitForFunction(() => !document.body.classList.contains("racing"));
      const before = await place(p), [x, y] = await centre(p.locator(".token").nth(3));
      const [tx, ty] = await centre(p.locator(".token").nth(2));
      await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(tx, ty, { steps: 12 });
      assert.notEqual(await place(p), before);
      await p.mouse.up();
      assert.match(p.url(), /hampstead,hampstead|hampstead,/);
      assert.ok(!p.url().includes("greenwich"));
    }),
    run("keyboard only", desk, async p => {
      await p.goto(URL_); await p.waitForSelector("#intro");
      await p.focus("[data-add]"); await p.keyboard.press("Enter");
      for (const q of ["angel", "oval"]) { await p.keyboard.type(q); await p.keyboard.press("Enter"); }
      await p.keyboard.press("Enter");
      await p.waitForFunction(() => !document.body.classList.contains("racing"));
      await p.waitForFunction(() => /Longest journey about/.test(document.getElementById("live").textContent));
      const url = p.url();
      await p.locator(".token").first().focus(); await p.keyboard.press("ArrowUp");
      assert.notEqual(p.url(), url);
      await p.keyboard.press("Delete"); assert.equal(await p.locator(".row").count(), 1);
      await p.locator(".row .who").focus(); await p.keyboard.press("Enter");
      assert.ok(await p.isVisible("#adder")); await p.keyboard.press("Escape"); assert.ok(await p.isHidden("#adder"));
    }),
    run("reduced motion shows the answer at once", { ...desk, reducedMotion: "reduce" }, async p => {
      await p.goto(URL_ + AT); await p.waitForSelector("#answer:not([hidden])");
      assert.ok(!(await p.evaluate(() => document.body.classList.contains("racing"))));
      await p.waitForSelector("#signName");
      assert.ok(await p.isVisible("#signName") && await p.isHidden("#clock") && await p.isHidden("#replay"));
    }),
    run("fairest against least total, other places, and the way back", desk, async p => {
      await p.goto(URL_ + AT); await p.waitForSelector("#answer:not([hidden])");
      const fair = await place(p);
      await p.click("[data-mode=total]"); assert.notEqual(await place(p), fair); assert.match(p.url(), /by=total/);
      await p.reload(); await p.waitForSelector("#answer:not([hidden])"); assert.notEqual(await place(p), fair);
      await p.click("[data-mode=fair]");
      assert.ok(await p.isHidden("#others"), "no more places when there are already four good ones");
      const top = await p.textContent("#group [aria-pressed=true] span"), row = await p.textContent(".row.far .min em");
      assert.equal(row.replace("longest, ", ""), top.replace("longest ", ""), "one range for the longest journey");
      await p.goto("about:blank"); await p.goto(URL_ + FEW); await p.waitForSelector(".other");
      const few = await place(p); await p.locator(".other").first().click();
      assert.notEqual(await place(p), few); await p.click("#back"); assert.equal(await place(p), few);
    }),
    run("good places are offered as equals, by touch and by keyboard", phone, async p => {
      await p.goto(URL_ + AT); await p.waitForFunction(() => !document.body.classList.contains("racing"));
      const names = p.locator("#group button"), n = await names.count();
      assert.ok(n > 1 && await p.isHidden("#place") && await p.isVisible("#close"));
      const before = await p.textContent("#rows");
      await names.nth(1).tap();
      assert.equal(await place(p), await names.nth(1).locator("b").textContent());
      assert.equal(await names.nth(1).getAttribute("aria-pressed"), "true"); assert.equal(await names.count(), n);
      assert.notEqual(await p.textContent("#rows"), before); assert.match(p.url(), /meet=/);
      assert.ok(await p.isHidden("#back"));
      await names.nth(0).focus(); await p.keyboard.press("Enter");
      assert.equal(await p.evaluate(() => document.activeElement.closest("#group") && document.activeElement.getAttribute("aria-pressed")), "true");
      assert.ok(!p.url().includes("meet="));
      for (const b of await names.all()) assert.ok((await b.boundingBox()).height >= 44);
    }),
    run("names go in the shared link only", { ...desk, permissions: ["clipboard-read", "clipboard-write"] }, async (p, ctx) => {
      await p.goto(URL_ + AT); await p.waitForSelector("#answer:not([hidden])");
      await p.click("#shareBtn"); await p.waitForTimeout(100);
      assert.ok(!(await p.evaluate(() => navigator.clipboard.readText())).includes("names"));
      await p.click("#names summary"); await p.fill("#nameFields input >> nth=0", "<b>Ana</b>");
      await p.click("#shareBtn"); await p.waitForTimeout(100);
      const link = await p.evaluate(() => navigator.clipboard.readText());
      assert.ok(link.includes("names=") && !p.url().includes("names"));
      const q = await ctx.newPage(); await q.goto(link); await q.waitForSelector(".row");
      assert.match(await q.textContent(".row .who b"), /<b>Ana<\/b>, Brixton/);
    }),
    run("a tap on the map adds someone, then tries a place", phone, async p => {
      await p.goto(URL_); await p.waitForTimeout(400);
      await p.touchscreen.tap(150, 200); await p.waitForSelector(".row");
      await p.waitForTimeout(700); await p.touchscreen.tap(300, 120);
      await p.waitForSelector("#answer:not([hidden])"); assert.equal(await p.locator(".row").count(), 2);
    }),
    run("data that fails to load says so", desk, async p => {
      await p.route("**/fairground.json", r => r.fulfill({ status: 200, body: "" }));
      await p.goto(URL_); await p.waitForFunction(() => /didn't load/.test(document.querySelector("#intro p").textContent));
    }),
  ]);
  await browser.close();
})();
