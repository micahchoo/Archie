// The SHARED token layer (Archie-ecf4) — render-core is layer zero, so the author, the reader and the
// embed all read ONE file. Studio kept a byte-copy here until 2026-07-27 and it had drifted both ways;
// see the header of packages/render-core/src/tokens.css. Must stay FIRST: markers.css and
// atmosphere.css below resolve var()s declared by it, and source order is the cascade here.
import "@render/core/tokens.css";
import "@annotorious/openseadragon/annotorious-openseadragon.css";
import "@annotorious/plugin-tools/annotorious-plugin-tools.css";
import "@render/core/markers.css"; // A2 + stroke-over-stroke marker styling — must load AFTER Annotorious CSS
import "@render/core/atmosphere.css"; // the SHARED ground + grain + bloom — must load after markers.css
import "./atmosphere.css"; // Studio's utility layer — must load LAST (wins source order)
import { mount } from "svelte";
import App from "./App.svelte";
import { watchForMissingParts } from "./missing-part.svelte.js";

const target = document.getElementById("app");
if (!target) throw new Error("missing #app mount target");

watchForMissingParts();
mount(App, { target });
target.querySelector("[data-archie-boot-shell]")?.remove();
