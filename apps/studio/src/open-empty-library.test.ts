// A library without exhibits is refused by the replace itself, so that no way in can forget the check.
import { expect, it, vi } from "vitest";
import { asLibraryId } from "@render/core";
import { createIngestFlows, type IngestContext } from "./ingest-flows.js";

it("refuses an empty library before it touches the one in the browser", async () => {
  const finishReplace = vi.fn();
  const flows = createIngestFlows({ finishReplace } as unknown as IngestContext);
  await expect(flows.replaceProjectFrom({ library: { id: asLibraryId("lib"), title: "L", exhibits: [] }, logs: {} } as never)).rejects.toThrow(/no exhibits/);
  expect(finishReplace).not.toHaveBeenCalled();
});
