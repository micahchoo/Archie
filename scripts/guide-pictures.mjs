// Takes all pictures of the tutorial (docs/learn) and the guide (docs/guide), in one go:
//
//   pnpm guide:pictures              builds Studio first
//   pnpm guide:pictures --built      takes apps/studio/dist as it is
//
// It does the steps of the tutorial in the real app, in the order of its text, so a step that is no longer true stops it here.
// Take them again after a change of the screen; scripts/lib/learn-images.test.mjs watches their size and their words.
// The pictures in the exhibit are pages of the Voynich Manuscript (Beinecke Library, public domain), from this repo. The
// sound is made here.

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launchBrowser, settle, sleep } from "./lib/driver.mjs";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PORT = Number(process.env.PORT ?? 5529), STUDIO = `http://localhost:${PORT}/studio/`;
const WINDOW = { width: 1280, height: 800 }; // narrower, and the header puts its buttons under “More”
const WIDE = 960; // no picture is shown wider
/** What a picture shows of the window. A part is as sharp as the screen; all of it is made smaller. */
const ALL = { x: 0, y: 0, ...WINDOW }, RIGHT = { x: 320, y: 0, width: 960, height: 600 };
const TITLE = "An unread book";

if (!process.argv.includes("--built")) execFileSync("pnpm", ["--filter", "./apps/studio", "build"], { cwd: at(""), stdio: "inherit" });
const server = spawn(process.execPath, [at("apps/studio/node_modules/vite/bin/vite.js"), "preview", "--port", String(PORT), "--strictPort"], { cwd: at("apps/studio"), stdio: "ignore" });
const browser = await launchBrowser();
try {
  for (let tries = 0; !(await fetch(STUDIO).then((r) => r.ok, () => false)); tries++) {
    if (tries > 50 || server.exitCode !== null) throw new Error(`Studio does not answer at ${STUDIO}`);
    await sleep(200);
  }
  await takeAll(await browser.newPage({ viewport: WINDOW, reducedMotion: "reduce", colorScheme: "light" }));
} finally {
  await browser.close();
  server.kill();
}

async function takeAll(page) {
  page.setDefaultTimeout(15_000);
  const press = (name, where = page) => where.getByRole("button", { name }).first().click();
  const tab = (name) => page.getByRole("link", { name }).first().click();
  const dialog = () => page.getByRole("dialog").last();
  const type = (text) => page.keyboard.type(text);
  /** A place in the open picture, from its left and top edge: 0 to 1. The picture stands in the middle, as large as it fits. */
  const inPicture = async (canvas, ratio, x, y) => {
    const box = await canvas.boundingBox(), width = Math.min(box.width, box.height * ratio), height = width / ratio;
    return [box.x + (box.width - width) / 2 + x * width, box.y + (box.height - height) / 2 + y * height];
  };
  const drag = async (from, to) => {
    await page.mouse.move(...from); await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 }); await page.mouse.up();
  };
  const FLOWER = [[0.51, 0.06], [0.92, 0.35]], HERBAL = 1143 / 1536;
  const take = async (file, part = ALL) => {
    await settle(page, 700);
    const png = await page.screenshot({ clip: part });
    writeFileSync(at(file), await toWebp(png, Math.min(WIDE, part.width)));
    console.log(file);
  };
  const learn = (name) => `docs/learn/assets/img/${name}.webp`, guide = (name) => `docs/guide/img/${name}.webp`;
  for (const dir of ["docs/learn/assets/img", "docs/guide/img"]) mkdirSync(at(dir), { recursive: true });

  // Tutorial, page 1: a finished exhibit
  await page.goto(STUDIO);
  await press(/Reading the Unreadable/);
  await tab(/^Narrative/);
  await take(learn("example"));
  await press("Exhibits");

  // Page 2: an exhibit from pictures
  await press(/New exhibit/);
  await page.getByText("From this computer", { exact: true }).click();
  const files = { "A plant": "herbal", "Bathers": "cosmological", "Circles": "balneological" }; // these two files have each other's name
  await page.getByLabel("Choose images", { exact: true }).setInputFiles(Object.entries(files).map(([name, file]) =>
    ({ name: `${name}.jpg`, mimeType: "image/jpeg", buffer: readFileSync(at(`apps/studio/public/voynich/${file}.jpg`)) })));
  await page.getByRole("textbox", { name: "Exhibit title" }).fill(TITLE);
  await press("Create exhibit");
  await take(learn("items"));

  // Page 3: two notes
  await page.locator("button.plate").first().click();
  await settle(page);
  await press("Box");
  const picture = page.locator(".canvas-plate");
  await drag(await inPicture(picture, HERBAL, ...FLOWER[0]), await inPicture(picture, HERBAL, ...FLOWER[1]));
  await type("The flower looks like no flower that we know.");
  await take(learn("note"), RIGHT);
  await press("Done");
  await press("Whole image");
  await type("One of more than a hundred pages with a plant.");
  await press("Done");

  // Page 4: the story
  await tab(/^Narrative/);
  await page.getByRole("textbox", { name: "Title of section 1" }).click();
  await type("A plant without a name");
  await page.keyboard.press("Enter");
  await type("Somebody drew this plant with care. Nobody has found it in a garden or in a field.");
  await press("Set the view");
  await settle(page);
  const stage = page.locator(".stage .media");
  await drag(await inPicture(stage, HERBAL, ...FLOWER[0]), await inPicture(stage, HERBAL, ...FLOWER[1]));
  await press("Add a section");
  await page.getByRole("menuitem", { name: "Empty section" }).click();
  await type("Women in green water");
  await page.keyboard.press("Enter");
  await type("Other pages show people in pools and pipes.");
  await page.getByRole("textbox", { name: "Title of section 1" }).click();
  await take(learn("narrative"));

  // Page 5: as visitors see it
  await press("Preview");
  await settle(page, 2500);
  await take(learn("preview"));
  await press("Close", dialog());

  // Guide
  await tab(/^Items/);
  await press("Add media");
  await take(guide("add-media"));
  await dialog().getByText("From this computer").click();
  await page.getByLabel("Choose images", { exact: true }).setInputFiles({ name: "Reading aloud.wav", mimeType: "audio/wav", buffer: voice(40) });
  await press(/^Add .*to exhibit$/);
  await settle(page);

  await page.locator("button.plate").last().click();
  await settle(page, 1500);
  const wave = await page.locator(".wave").first().boundingBox();
  const moment = (from, to) => drag([wave.x + wave.width * from, wave.y + wave.height / 2], [wave.x + wave.width * to, wave.y + wave.height / 2]);
  await moment(0.1, 0.3); await type("The reader stops before the first word."); await press("Done");
  await moment(0.5, 0.75); await type("Here the voice becomes slower.");
  await page.waitForTimeout(1500); // the bar under the waveform has the text when it is saved
  await take(guide("recording"));
  await press("Done");

  await tab(/^Items/);
  await press("Select");
  for (const i of [1, 2]) await page.locator("button.plate").nth(i).click();
  await take(guide("items-select"));
  await press("Done");

  await page.locator("button.plate").nth(2).click();
  await settle(page);
  await page.getByRole("checkbox", { name: "Hide from visitors" }).click();
  await page.getByRole("checkbox", { name: "Hide from visitors" }).scrollIntoViewIfNeeded();
  await take(guide("hide"), { ...RIGHT, y: WINDOW.height - RIGHT.height });
  await press("Undo"); // it is seen again

  await press("Export…");
  await take(guide("export"));
  await press("Close", dialog());

  await press("Exhibits");
  await press(/^Examples/); // they are folded when there is an exhibit of one's own
  await take(guide("library"));
  await press("Publish library");
  await press(/^Put it on the web/, dialog());
  await page.getByRole("textbox", { name: /Name/ }).first().fill("Strange books");
  await press("Next", dialog());
  await take(guide("publish"));
}

/** Made in the browser, so that this script needs no other program. */
async function toWebp(png, width) {
  const page = await browser.newPage();
  const url = await page.evaluate(async ([src, w]) => {
    const image = new Image(); image.src = src; await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: Math.round(image.height * w / image.width) });
    const pen = canvas.getContext("2d"); pen.imageSmoothingQuality = "high"; pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  }, [`data:image/png;base64,${png.toString("base64")}`, width]);
  await page.close();
  return Buffer.from(url.split(",")[1], "base64");
}

/** A sound that goes up and down as speech does. */
function voice(seconds) {
  const rate = 8000, n = rate * seconds, wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate, loud = Math.abs(Math.sin(t * 5)) * (0.4 + 0.6 * Math.abs(Math.sin(t * 0.9))) * (Math.sin(t * 0.7) > -0.8 ? 1 : 0);
    wav.writeInt16LE(Math.round(20_000 * loud * Math.sin(t * 900)), 44 + i * 2);
  }
  return wav;
}
