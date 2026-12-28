import "@render/core/tokens.css";
import "@render/core/atmosphere.css";
import "@render/reader/atmosphere.css";
import "@render/reader/stacked.css";
import { mount, unmount } from "svelte";
import ViewerShell from "@render/reader/ViewerShell.svelte";
import { memoryHost } from "@render/reader/memory-host";

/** `?narrow=<address>&wide=<address>`: where each reader starts. */
const start = new URLSearchParams(location.search);

for (const id of ["narrow", "wide"]) {
  const target = document.getElementById(id)!;
  let reader: Record<string, unknown>;
  const show = () => { reader = mount(ViewerShell, { target, props: { host } }); };
  const host = memoryHost(start.get(id)!, () => { void unmount(reader).then(show); }, location.origin + location.pathname);
  show();
}
