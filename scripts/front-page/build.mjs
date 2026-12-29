// Puts the front page and the page for a wrong address into the site that is deployed: node build.mjs <site folder> </path/of/the/site/>
// It fails when one of the two leads to something that the site does not have, or when it cannot find the first files of Studio.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [site, path] = process.argv.slice(2);
if (!site || !/^\/(.*\/)?$/.test(path ?? "")) throw new Error("Usage: node build.mjs <site folder> </path/of/the/site/>");
const here = dirname(fileURLToPath(import.meta.url));

for (const file of ["front-page.css", "rosettes.jpg"]) copyFileSync(join(here, file), join(site, file));
copyFileSync(join(here, "../../packages/render-core/src/tokens.css"), join(site, "tokens.css"));

/** What a browser asks for first when it opens Studio: the page, and the scripts and styles that the page names. */
function studioStart() {
  const page = join(site, "studio/index.html");
  if (!existsSync(page)) throw new Error(`The front page fetches the start of Studio, but the site has no ${page}. Build Studio into the site first.`);
  const tags = readFileSync(page, "utf8").replace(/<!--[\s\S]*?-->/g, "").match(/<(?:script|link)\b[^>]*>/g) ?? [];
  const named = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  const scripts = tags.filter((t) => t.startsWith("<script") && named(t, "src"));
  const styles = tags.filter((t) => named(t, "rel") === "stylesheet");
  if (!scripts.some((t) => named(t, "type") === "module")) throw new Error(`The front page fetches the start of Studio, but ${page} names no main script (<script type="module" src="…">).`);
  if (!styles.length) throw new Error(`The front page fetches the start of Studio, but ${page} names no style sheet (<link rel="stylesheet" href="…">).`);
  const parts = tags.filter((t) => named(t, "rel") === "modulepreload");
  const files = [...scripts.map((t) => named(t, "src")), ...[...styles, ...parts].map((t) => named(t, "href"))];
  for (const file of files) {
    if (!file.startsWith(`${path}studio/`) || !existsSync(join(site, file.slice(path.length)))) throw new Error(`The front page fetches the start of Studio, but ${page} names ${file}, which is not in the site at ${path}.`);
  }
  return [`${path}studio/`, ...files];
}

const start = JSON.stringify(studioStart());
const missing = [];
for (const page of ["index.html", "404.html"]) {
  const html = readFileSync(join(here, page), "utf8").replaceAll("{{SITE_PATH}}", path).replace("{{STUDIO_START}}", () => start);
  writeFileSync(join(site, page), html);
  for (const [, to] of html.replace(/<base [^>]*>/, "").matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (!existsSync(join(site, to.endsWith("/") ? `${to}index.html` : to))) missing.push(`${page}: ${to}`);
  }
}
if (missing.length) throw new Error(`The site does not have what these pages lead to:\n${missing.join("\n")}`);
