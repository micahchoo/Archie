// `virtual:archie-tokens` — re-declared HERE because Studio is now a consumer of
// `@render/archie-viewer` (ViewerPreview.svelte lazy-imports it to render the publish preview).
//
// The canonical declaration lives in `packages/archie-viewer/src/css-text.d.ts`. svelte-check resolves
// `@render/archie-viewer` into that package's SOURCE and reaches `tokens.ts`'s import of the virtual id;
// a `.d.ts` inside a dependency is not in Studio's `include` (`["src"]`), so without this copy it
// reports TS2307.
//
// Two shapes were rejected before this one:
//   • Widening Studio's `include` to reach into a sibling package — that pulls the whole dependency's
//     source into Studio's program, which is worse than one duplicated declaration.
//   • Typing the dynamic import as `any` to stop TS traversing — that would hide REAL breakage at the
//     one boundary where a silent break is most costly.
//
// So: a deliberate, documented duplicate. If the virtual id is ever renamed, BOTH files change —
// `packages/archie-viewer/tokens-source.mjs` holds the single runtime declaration of the id, and a
// mismatch here surfaces immediately as TS2307 in this gate rather than silently.
declare module "virtual:archie-tokens" {
  const text: string;
  export default text;
}
