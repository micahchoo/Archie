import { vi } from "vitest";

vi.mock("./reader-files.js", () => import("./fake-reader-files.js"));
