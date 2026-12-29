// The reader of shapes that Archie does not write. It is 2.5 KB, so the first load has it not: `readyForShapes` (core)
// brings it when stored notes need it. The editor and the publishing part have it always, because there a note can come
// at any time, also after the network went away.
import { readShapesWith } from "@render/core";
import { outlineOf } from "@render/core/shapes";

readShapesWith(outlineOf);
