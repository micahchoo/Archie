import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../", import.meta.url));

/** Svelte's own class for a component has 13 characters and stands at each element. Four do. The number is
 *  made of the path from the repo, so it is the same in every checkout. Each build asks for its own, because two builds share no page.
 *  @returns {(of: { hash: (text: string) => string, filename: string }) => string} */
export function shortClasses() {
  const classes = new Map();
  return ({ hash, filename }) => {
    const name = `s${hash(relative(REPO, resolve(REPO, filename))).slice(0, 3)}`;
    if ((classes.get(name) ?? filename) !== filename) throw new Error(`${filename} and ${classes.get(name)} have one class: take four characters`);
    classes.set(name, filename);
    return name;
  };
}
