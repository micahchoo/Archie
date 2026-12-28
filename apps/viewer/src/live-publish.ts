// The publisher is about a quarter of the app's start code, and only a reader with a Studio library in
// this browser needs it. home-library.ts imports this file when it finds one, so no other reader downloads it.
export { publishLibrary } from "@render/core";
