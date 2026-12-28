import "@render/core/tokens.css";
import "@render/core/atmosphere.css";
import "../../src/atmosphere.css";
import "../../src/stacked.css";
import { mount, unmount } from "svelte";
import ViewerShell from "../../src/components/ViewerShell.svelte";
import { memoryHost } from "../../src/memory-host.js";

/** `?narrow=<address>&wide=<address>`: where each reader starts. */
const start = new URLSearchParams(location.search);

for (const id of ["narrow", "wide"]) {
  const target = document.getElementById(id)!;
  let reader: Record<string, unknown>;
  const show = () => { reader = mount(ViewerShell, { target, props: { host } }); };
  const host = memoryHost(start.get(id)!, () => { void unmount(reader).then(show); });
  show();
}
