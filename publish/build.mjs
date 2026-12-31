// Presses unfold.html and everything it needs into one file that asks the
// network for nothing:
//
//   node publish/build.mjs            writes publish/unfold-london.html
//   node publish/build.mjs --check    fails if that file is out of date
//
// Nothing to install. The same input always gives the same bytes. It fails,
// rather than shipping something half right, if the page stops looking the way
// it expects.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, posix } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), out = join(root, "publish/unfold-london.html");
const read = (f, as = "utf8") => readFileSync(join(root, f), as);

// Exactly one match, or stop.
function swap(text, what, to) {
  const n = typeof what === "string" ? text.split(what).length - 1 : [...text.matchAll(new RegExp(what, "g"))].length;
  if (n !== 1) throw new Error(`expected one ${what}, found ${n}`);
  return text.replace(what, () => to);
}

// ---------- the modules, each in a function of its own ----------

const order = [], seen = new Set();
function visit(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const names = [], src = read(file)
    .replace(/^import \{([^}]+)\} from "(\.\/[^"]+)";$/gm, (_, what, from) => {
      const dep = posix.join(posix.dirname(file), from);
      visit(dep);
      return `const {${what.replace(/ as /g, ": ")}} = $m[${JSON.stringify(dep)}];`;
    })
    .replace(/^export ((?:async )?function\*?|const|class) ([\w$]+)([^;\n]*)/gm, (all, kind, name, rest) => {
      // `export const A = 1, B = 2;` names two things.
      names.push(name, ...(kind === "const" ? [...rest.matchAll(/, ([A-Z][\w$]*) = /g)].map((m) => m[1]) : []));
      return `${kind} ${name}${rest}`;
    });
  if (/^(import|export)\b/m.test(src) || /\bimport\s*\(|import\.meta/.test(src)) throw new Error(`${file}: an import or export this build does not understand`);
  order.push({ file, names, src });
}
visit("unfold/app.js");
const code = ["const $m = {};", ...order.map(({ file, names, src }) =>
  `// ---------- ${file} ----------\n${names.length ? `$m[${JSON.stringify(file)}] = ` : ""}await (async () => {\n${src}\nreturn { ${names.join(", ")} };\n})();`)].join("\n");
if (/<\/script|<!--/i.test(code)) throw new Error("the code would end its own script element");

// ---------- the page ----------

const json = (n) => JSON.stringify(JSON.parse(read(`data/unfold-${n}.json`))).replace(/</g, "\\u003c");
const font = read("unfold/fonts/archivo.woff2", "base64"), licence = read("unfold/fonts/OFL.txt").trim();
if (licence.includes("*/")) throw new Error("the licence would end its own comment");
const css = swap(read("unfold/unfold.css"), "url(fonts/archivo.woff2)", `url(data:font/woff2;base64,${font})`);

let page = read("unfold.html");
page = swap(page, '<link rel="preload" href="unfold/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>\n', "");
page = swap(page, '<link rel="stylesheet" href="unfold/unfold.css">', `<style>\n/* Archivo, embedded under its licence:\n\n${licence}\n*/\n${css}</style>`);
page = swap(page, /    <p data-site-only>.*<\/p>\n/, "");
page = swap(page, ", viewport-fit=cover", ""); // some viewers would put their own bar over it
page = swap(page, "<title>London in minutes</title>", `<title>London in minutes: a map where distance is time</title>
<meta name="claude:search" content="An interactive map of London that stretches until distance is travel time. Look up a district or station, watch the city move, and see which places farther away get there sooner. Engraved lines, red for near and green for far, on day or night paper. Also called an isochrone map, time cartogram or travel-time map.">`);
page = swap(page, '<script type="module" src="unfold/app.js"></script>',
  `${["warp", "geo"].map((n) => `<script type="application/json" id="data-${n}">${json(n)}</script>`).join("\n")}\n<script type="module">\n${code}\n</script>`);

for (const m of page.matchAll(/(?:\bsrc|<link[^>]*?\bhref)="([^"]*)"|url\(([^)]*)\)|@import/g)) {
  if (!(m[1] ?? m[2] ?? "@").startsWith("data:")) throw new Error(`still refers to something outside: ${m[0].slice(0, 120)}`);
}

if (process.argv.includes("--check")) {
  let was = "";
  try { was = readFileSync(out, "utf8"); } catch { /* not built yet */ }
  if (was !== page) { console.error("publish/unfold-london.html is out of date. Run: node publish/build.mjs"); process.exit(1); }
  console.log("publish/unfold-london.html is up to date");
} else {
  writeFileSync(out, page);
  console.log(`publish/unfold-london.html ${(Buffer.byteLength(page) / 1e3).toFixed(0)} kB`);
}
