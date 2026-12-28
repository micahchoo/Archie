// Test helper: reads component wiring off the Svelte AST, for the tests in this directory that cannot
// mount a component. Paths resolve against this file, so it must stay beside the components.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "svelte/compiler";

export const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
export const astOf = (rel: string, filename: string) => parse(read(rel), { modern: true, filename });

function walk(node: unknown, visit: (n: Record<string, unknown>) => void): void {
  if (!node || typeof node !== "object") return;
  const n = node as Record<string, unknown>;
  visit(n);
  for (const v of Object.values(n)) {
    if (Array.isArray(v)) v.forEach((c) => walk(c, visit));
    else if (v && typeof v === "object") walk(v, visit);
  }
}

/** The names a component destructures from `$props()` — its public prop surface. */
export function propsOf(rel: string, filename: string): string[] {
  const ast = astOf(rel, filename);
  let props: string[] = [];
  walk((ast as unknown as { instance?: unknown }).instance, (n) => {
    if (
      n.type === "VariableDeclarator" &&
      (n.init as Record<string, unknown> | undefined)?.type === "CallExpression" &&
      ((n.init as Record<string, unknown>).callee as Record<string, unknown> | undefined)?.name === "$props" &&
      (n.id as Record<string, unknown> | undefined)?.type === "ObjectPattern"
    ) {
      props = ((n.id as { properties: Array<{ key?: { name?: string } }> }).properties)
        .map((p) => p.key?.name)
        .filter((x): x is string => !!x);
    }
  });
  return props;
}

/**
 * Every `<Name …/>` instance in a component, as the set of attribute names it is given — seeing
 * through the lazy-import holder.
 *
 * ExhibitView renders `<MediaPlayerLazy.current …/>` rather than `<MediaPlayer …/>` — the heavy
 * islands are behind dynamic imports so an exhibit page does not download the canvas engine to show
 * a grid (lib/lazy.svelte.ts). That is a LOADING change, not a wiring change, so a wiring contract
 * must still see through it. Matching only the bare name would let a guard go quietly
 * green-by-absence: zero instances found, zero instances missing the prop.
 */
export function instancesOf(rel: string, filename: string, component: string): string[][] {
  const ast = astOf(rel, filename);
  const found: string[][] = [];
  walk((ast as unknown as { fragment?: unknown }).fragment, (n) => {
    if (n.type !== "Component") return;
    const raw = (n.name as string | undefined)?.replace(/Lazy\.current$/, "");
    if (raw !== component) return;
    found.push(
      ((n.attributes as Array<Record<string, unknown>>) ?? [])
        .filter((a) => a.type === "Attribute")
        .map((a) => a.name as string),
    );
  });
  return found;
}
