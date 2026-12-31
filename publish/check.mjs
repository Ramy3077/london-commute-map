// Opens publish/unfold-london.html the way a stranger would, with nothing to
// load from, and fails on any console error or any request for anything else:
//
//   node publish/check.mjs [chromium] [webkit] [--shots folder]
//
// Needs Playwright and the browsers named (both, by default). Each engine gets
// a phone and a desktop, in a sandboxed frame under a strict content policy,
// where storage throws and downloads are refused; then the bare file once.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); } catch { playwright = require(`${execSync("npm root -g").toString().trim()}/playwright`); }

const args = process.argv.slice(2), at = args.indexOf("--shots"), shots = at >= 0 ? args.splice(at, 2)[1] : null;
const engines = args.length ? args : ["chromium", "webkit"];
if (shots) mkdirSync(shots, { recursive: true });
const file = new URL("unfold-london.html", import.meta.url), html = readFileSync(file);
assert.ok(html.length < 3e6, `${html.length} bytes is more than 3 MB`);

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const HOST = "http://frame.test/", INNER = "http://page.test/unfold";
const sizes = {
  phone: { viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  desktop: { viewport: { width: 1280, height: 680 } }, // a laptop, less the browser's own bars
};

async function visit(browser, engine, size, framed) {
  const name = `${engine} ${size} ${framed ? "sandboxed frame" : "bare file"}`, wrong = [];
  const context = await browser.newContext(sizes[size]), page = await context.newPage();
  page.on("console", (m) => { if (m.type() === "error") wrong.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => wrong.push(`error: ${e.message}`));
  page.on("request", (r) => { if (!/^(data|blob):/.test(r.url()) && ![HOST, INNER, file.href].includes(r.url())) wrong.push(`request: ${r.url()}`); });
  await context.route(/^https?:/, (route) => {
    const url = route.request().url();
    if (url === HOST) return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><title>frame</title><link rel="icon" href="data:,"><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style><iframe sandbox="allow-scripts" src="${INNER}"></iframe>` });
    if (url === INNER) return route.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": POLICY }, body: html });
    return route.abort();
  });
  // Every line the opening says, kept, so that a slow machine cannot miss one.
  await context.addInitScript(() => {
    window.said = [];
    new MutationObserver(() => { const t = document.getElementById("lede")?.textContent; if (t && t !== window.said.at(-1)) window.said.push(t); }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto(framed ? HOST : file.href);
  const f = framed ? page.frames().find((x) => x.url() === INNER) : page.mainFrame();
  const shot = async (n) => { if (shots && framed) await page.screenshot({ path: `${shots}/${engine}-${size}-${n}.png` }); };
  const until = (fn, arg) => f.waitForFunction(fn, arg, { timeout: 90000 });
  try {
    await until(() => window.unfold);
    if (framed) assert.equal(await f.evaluate(() => { try { return typeof localStorage; } catch { return "throws"; } }), "throws");
    assert.match(await f.title(), /^London in minutes/);
    await until(() => document.fonts.check("700 16px Archivo") && [...document.fonts].every((x) => x.status === "loaded"));

    // The opening tells its story and ends on the question.
    await until(() => window.said.some((t) => /nearly twice as far/.test(t)));
    await shot("1-opening");
    await until(() => !unfold.S.quiet && !unfold.S.anim);
    assert.deepEqual((await f.evaluate(() => window.said)).map((t) => t.split(" ").slice(0, 4).join(" ")), ["This is the London", "Manor Park is nearly", "But the journey from", "Distance is now time."]);
    assert.equal(await f.evaluate(() => unfold.S.fold), 1);
    await shot("2-landed");
    const seen = await f.evaluate(() => { const r = document.getElementById("q").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    assert.ok(seen, "the question is on the first screen");

    // Their own place.
    await f.fill("#q", "SE15 4AB");
    await f.press("#q", "Enter");
    await until(() => unfold.S.mine && !unfold.S.say && !unfold.S.anim);
    assert.match(await f.textContent("#reading"), /^Peckham, 43 minutes.*sooner\.$/);
    await page.waitForTimeout(400);
    await shot("3-yours");

    // The picture, which must be there even where nothing may be downloaded.
    await f.click("#picture");
    await until(() => document.getElementById("keep").open && document.getElementById("keep-img").naturalWidth === 1080);
    assert.equal(await f.isVisible("#keep-save"), !framed);
    await shot("4-picture");
    await f.click("#keep-close");
    assert.equal(await f.evaluate(() => document.activeElement.id), "picture", "focus goes back to the button");

    // Another station, the other paper, a find.
    await f.evaluate(() => document.querySelector('#dests input[value="3"]').click());
    await until(() => !unfold.S.anim && unfold.S.dest === 3);
    assert.match(await f.textContent("#reading"), /^Peckham, 56 minutes/);
    await f.evaluate(() => document.querySelector('#papers input[value="night"]').click());
    await page.waitForTimeout(700);
    await shot("5-night");
    assert.ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "scrolls sideways");
    assert.match(await f.textContent("footer"), /Powered by TfL Open Data, built 15 October 2026.*OpenStreetMap contributors/);

    // On a desktop the words must never run into the controls.
    if (size === "desktop") {
      const hits = await f.evaluate(() => {
        const bad = [];
        for (const k of [0, 1, 2, 3]) {
          unfold.go({ dest: k, fold: 1, ms: 0 });
          for (const p of unfold.places) {
            unfold.ask(p.id);
            const a = document.querySelector(".head").getBoundingClientRect(), b = document.getElementById("controls").getBoundingClientRect();
            if (a.bottom > b.top) bad.push([p.name, k, Math.round(a.bottom - b.top)]);
          }
        }
        return bad;
      });
      assert.deepEqual(hits.slice(0, 5), [], `${hits.length} places run into the controls`);
    }
  } catch (e) {
    if (shots) await page.screenshot({ path: `${shots}/${engine}-${size}-FAILED.png` }).catch(() => {});
    wrong.push(e.message);
  }
  await context.close();
  console.log(wrong.length ? `FAILED ${name}\n  ${wrong.join("\n  ")}` : `ok ${name}`);
  return wrong.length;
}

const failed = await Promise.all(engines.map(async (engine) => {
  const browser = await playwright[engine].launch();
  const n = await Promise.all([["phone", true], ["desktop", true], ["desktop", false]].map((run) => visit(browser, engine, ...run)));
  await browser.close();
  return n.some(Boolean);
}));
process.exit(failed.some(Boolean) ? 1 : 0);
