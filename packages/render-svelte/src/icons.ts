// The icons that Archie uses, from Lucide 1.96.0 (ISC licence, design/icons/LICENSE-lucide.txt). Each is one path on a
// 24 px square, for Icon.svelte. One constant for each icon, so that a bundle has only those that it shows.
export type IconShape = readonly [name: string, path: string];

export const close: IconShape = ["x", "M18 6 6 18M6 6l12 12"];
export const pencil: IconShape = ["pencil", "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4"];
export const grip: IconShape = ["grip-vertical", "M8 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M8 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M8 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M14 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M14 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M14 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"];
export const chevronDown: IconShape = ["chevron-down", "M6 9l6 6 6-6"];
export const chevronUp: IconShape = ["chevron-up", "M18 15l-6-6-6 6"];
export const chevronRight: IconShape = ["chevron-right", "M9 18l6-6-6-6"];
export const chevronLeft: IconShape = ["chevron-left", "M15 18l-6-6 6-6"];
export const arrowLeft: IconShape = ["arrow-left", "M12 19l-7-7 7-7M19 12H5"];
export const arrowRight: IconShape = ["arrow-right", "M5 12h14M12 5l7 7-7 7"];
export const arrowUp: IconShape = ["arrow-up", "M5 12l7-7 7 7M12 19V5"];
export const arrowDown: IconShape = ["arrow-down", "M12 5v14M19 12l-7 7-7-7"];
export const play: IconShape = ["play", "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"];
export const pause: IconShape = ["pause", "M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1zM6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z"];
export const music: IconShape = ["music", "M21 16V3a1 1 0 0 0-1.28-.96l-10 2.917a1 1 0 0 0-.72.96V19M15 16a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M3 19a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"];
export const mapPin: IconShape = ["map-pin", "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0M9 10a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"];
export const search: IconShape = ["search", "M21 21l-4.34-4.34M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0"];
export const check: IconShape = ["check", "M20 6 9 17l-5-5"];
export const ellipsis: IconShape = ["ellipsis", "M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"];
export const alert: IconShape = ["triangle-alert", "M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01"];
export const scan: IconShape = ["scan", "M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"];
export const captions: IconShape = ["captions", "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2zM7 15h4m4 0h2M7 11h2m4 0h4"];
export const minus: IconShape = ["minus", "M5 12h14"];
export const plus: IconShape = ["plus", "M5 12h14M12 5v14"];
export const arrowUpRight: IconShape = ["arrow-up-right", "M7 7h10v10M7 17 17 7"];
export const expand: IconShape = ["maximize-2", "M15 3h6v6M21 3l-7 7M3 21l7-7M9 21H3v-6"];
export const circle: IconShape = ["circle", "M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0"];
export const square: IconShape = ["square", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z"];
export const pentagon: IconShape = ["pentagon", "M10.83 2.38a2 2 0 0 1 2.34 0l8 5.74a2 2 0 0 1 .73 2.25l-3.04 9.26a2 2 0 0 1-1.9 1.37H7.04a2 2 0 0 1-1.9-1.37L2.1 10.37a2 2 0 0 1 .73-2.25z"];
export const undo: IconShape = ["undo-2", "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"];
export const redo: IconShape = ["redo-2", "M15 14l5-5-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"];
export const folderOpen: IconShape = ["folder-open", "M6 14l1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"];
export const link: IconShape = ["link", "M11 6l1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13M13 18l-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11M9 15l6-6"];
export const move: IconShape = ["move", "M12 2v20M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M5 9l-3 3 3 3M9 5l3-3 3 3"];
export const picture: IconShape = ["image", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2zM7 9a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21"];
