// Puts the front page and the page for a wrong address into the site that is deployed: node build.mjs <site folder> </path/of/the/site/>
// It fails when one of the two leads to something that the site does not have.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [site, path] = process.argv.slice(2);
if (!site || !/^\/(.*\/)?$/.test(path ?? "")) throw new Error("Usage: node build.mjs <site folder> </path/of/the/site/>");
const here = dirname(fileURLToPath(import.meta.url));

for (const file of ["front-page.css", "rosettes.jpg"]) copyFileSync(join(here, file), join(site, file));
copyFileSync(join(here, "../../packages/render-core/src/tokens.css"), join(site, "tokens.css"));

const missing = [];
for (const page of ["index.html", "404.html"]) {
  const html = readFileSync(join(here, page), "utf8").replaceAll("{{SITE_PATH}}", path);
  writeFileSync(join(site, page), html);
  for (const [, to] of html.replace(/<base [^>]*>/, "").matchAll(/(?:href|src)="([^"]+)"/g)) {
    if (!existsSync(join(site, to.endsWith("/") ? `${to}index.html` : to))) missing.push(`${page}: ${to}`);
  }
}
if (missing.length) throw new Error(`The site does not have what these pages lead to:\n${missing.join("\n")}`);
