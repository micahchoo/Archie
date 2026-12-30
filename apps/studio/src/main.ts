// The SHARED token layer (Archie-ecf4) — render-core is layer zero, so the author, the reader and the
// embed all read ONE file. Studio kept a byte-copy here until 2026-07-27 and it had drifted both ways;
// see the header of packages/render-core/src/tokens.css. Must stay FIRST: atmosphere.css below
// resolves var()s declared by it, and source order is the cascade here. The looks of the drawing
// engine come with the canvas (editor-canvas.ts).
import "@render/core/tokens.css";
import "@render/core/atmosphere.css"; // the SHARED ground + grain + bloom
import "./atmosphere.css"; // Studio's utility layer — must load LAST (wins source order)
import { desktopKeys } from "@render/core/desktop-keys";
import { isTauri } from "@render/core/is-tauri";
import { mount } from "svelte";
import App from "./App.svelte";
import { clearSearchFirst } from "./clear-search.js";
import { leaveComposingKeys } from "./composing-keys.js";
import { watchForMissingParts } from "./missing-part.svelte.js";
import { watchPresses } from "./one-press.js";

const target = document.getElementById("app");
if (!target) throw new Error("missing #app mount target");

watchForMissingParts();
leaveComposingKeys(window);
watchPresses(window);
clearSearchFirst(window);
if (isTauri()) desktopKeys(window);
mount(App, { target });
target.querySelector("[data-archie-boot-shell]")?.remove();
