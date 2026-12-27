import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Archie-0c7f — the ONE claim the unit suite structurally cannot make.
//
// av-probe.test.ts drives the probe's orchestration through an injected seam with a fake element, and
// that is the right shape for timeouts and degradation. But jsdom decodes no media, so nothing there
// has ever seen a real frame. The ticket's whole point is "video plates render BLACK"; a gate that
// cannot look at pixels cannot say the black plate is fixed.
//
// This drives the REAL module in a REAL Chromium against REALLY-DECODED media: one second of one known
// colour, so "not black" is checkable rather than eyeballed. The file carries no length, like the recordings
// that a browser makes, so the probe takes its first frame without a seek. It is Full HD because a small
// frame is ready so fast that a poster taken too early often passed. Made with ffmpeg 8.0.1:
//   ffmpeg -f lavfi -i color=c=0xDC28A0:s=1920x1080:r=30:d=1 -c:v libvpx -deadline realtime -f webm pipe:1 > no-length-1080p.webm
const CLIP = fileURLToPath(new URL("./media/no-length-1080p.webm", import.meta.url));

const CANVAS_W = 1920;
const CANVAS_H = 1080;
/** The colour of every frame. Deliberately far from black in all three channels. */
const FILL = { r: 220, g: 40, b: 160 };

test.describe("AV poster extraction against really-decoded media (Archie-0c7f)", () => {
  test("a real video yields a poster whose pixels are NOT black, plus dimensions", async ({ page }) => {
    await page.goto("./");

    const result = await page.evaluate(async (base64) => {
      // ---- 1. the clip, as the file that an author picks ------------------------------------------
      const video = await (await fetch(`data:video/webm;base64,${base64}`)).blob();

      // ---- 2. run the REAL probe -----------------------------------------------------------------
      // The vite dev server serves the module graph, so this is the shipping module, not a copy.
      // Specifier held in a variable so TypeScript does not try to resolve a dev-server URL at
      // compile time (TS2307) — it is a runtime path, served by vite, not a module on disk from here.
      const spec = "/studio/src/av-probe.ts";  // vite base is /studio/
      const mod = (await import(/* @vite-ignore */ spec)) as {
        probeAvFile: (b: Blob, k: "video" | "audio") => Promise<{ duration?: number; width?: number; height?: number; poster?: Blob }>;
      };
      const probe = await mod.probeAvFile(video, "video");
      if (!probe.poster) {
        return { error: "no poster", width: probe.width, height: probe.height, duration: probe.duration, videoBytes: video.size };
      }

      // ---- 3. read the poster's actual pixels ----------------------------------------------------
      const bmp = await createImageBitmap(probe.poster);
      const oc = document.createElement("canvas");
      oc.width = bmp.width;
      oc.height = bmp.height;
      const octx = oc.getContext("2d")!;
      octx.drawImage(bmp, 0, 0);
      const { data } = octx.getImageData(0, 0, bmp.width, bmp.height);
      let rSum = 0, gSum = 0, bSum = 0, dark = 0;
      const px = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        rSum += data[i]!; gSum += data[i + 1]!; bSum += data[i + 2]!;
        if (data[i]! < 16 && data[i + 1]! < 16 && data[i + 2]! < 16) dark += 1;
      }
      return {
        width: probe.width,
        height: probe.height,
        duration: probe.duration,
        posterBytes: probe.poster.size,
        posterW: bmp.width,
        posterH: bmp.height,
        mean: { r: Math.round(rSum / px), g: Math.round(gSum / px), b: Math.round(bSum / px) },
        darkFraction: dark / px,
      };
    }, readFileSync(CLIP, "base64"));

    // Print the subject, not just the verdict — a probe that cannot say what it measured has measured
    // nothing (.claude/rules/post-review-fixes-are-unreviewed.md).
    expect(result.error, `probe failed: ${JSON.stringify(result)}`).toBeUndefined();

    // The dimensions came off a real decoded track.
    expect(result.width).toBe(CANVAS_W);
    expect(result.height).toBe(CANVAS_H);
    expect(result.posterW).toBe(CANVAS_W);
    expect(result.posterH).toBe(CANVAS_H);
    expect(result.posterBytes!).toBeGreaterThan(0);

    // THE CLAIM: the plate is not black. Asserted two independent ways so a single odd channel or a
    // mostly-black frame with one bright corner cannot pass.
    expect(result.darkFraction!, `poster is ${Math.round(result.darkFraction! * 100)}% near-black pixels`).toBeLessThan(0.1);
    const m = result.mean!;
    expect(m.r, `mean red ${m.r} (painted ${FILL.r})`).toBeGreaterThan(120);
    expect(m.b, `mean blue ${m.b} (painted ${FILL.b})`).toBeGreaterThan(80);

    // No particular duration is asserted, only that Infinity is not stored: this clip carries
    // no container duration, so video.duration reads Infinity and the probe correctly REFUSES to store
    // it (storing it would print "Infinity" at a reader). A real muxed file does carry one. Recording
    // the reason so nobody later "fixes" this by asserting a duration and gets a confusing red.
    expect(result.duration === undefined || Number.isFinite(result.duration)).toBe(true);
  });
});
