// @render/mount/read — what an app needs to SHOW notes on an image, without the code that draws new ones.
//
// The Viewer and the embed import from here. The package's main entry also exports `createMount`, and so
// reaches Annotorious and PixiJS: a bundler drops them (`sideEffects: false`), a dev server does not.
// read-mount-no-eval.test.ts walks the imports of this file.
export type { ReadSurface, SelectionId, MarkerStyle, FrameOverlay } from "./surface.js";
export { createReadOnlyMount } from "./read-mount.js";
export { rectCenter, type ScreenRect } from "./marker-dots.js";
export type { SmallPicture } from "./picture.js";
export type { HeldBack, PageGestures } from "./page-gestures.js";
