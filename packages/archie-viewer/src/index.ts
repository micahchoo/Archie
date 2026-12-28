// <archie-viewer> (ADR-0019): the reader of Archie's own Viewer (packages/reader) as one custom element. To load this
// module is to register the element.
import { defineArchieViewer } from "@render/reader/element";

export { ArchieViewerElement, defineArchieViewer } from "@render/reader/element";

defineArchieViewer();
