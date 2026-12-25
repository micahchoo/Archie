import { createRequire } from "node:module";
import path from "node:path";

/** Path of vite-node's CLI, resolved through a package that depends on it (apps/viewer) — not a
 *  hardcoded pnpm-store hash path, which is unstable across installs/pnpm versions. */
export function viteNodeCli(viewerDir) {
  const req = createRequire(path.join(viewerDir, "package.json"));
  const pkgPath = req.resolve("vite-node/package.json");
  return path.join(path.dirname(pkgPath), req(pkgPath).bin["vite-node"]);
}
