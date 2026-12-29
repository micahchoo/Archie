// The canvas of the editor with the looks of its drawing engine. Nothing else on a page has them, so they load with it.
import "@annotorious/openseadragon/annotorious-openseadragon.css";
import "@annotorious/plugin-tools/annotorious-plugin-tools.css";
import "@render/core/markers.css"; // the looks of a mark: the same strength as those above, so it must come after them
export { default } from "@render/svelte/Canvas.svelte";
