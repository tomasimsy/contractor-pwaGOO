import { describe, it, expect, vi } from "vitest";
import { plainError } from "@/lib/plainError";

describe("plainError", () => {
  it("keeps our own messages and hides technical ones", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(plainError(new Error("This shift is already closed."), "x")).toBe("This shift is already closed.");
    expect(plainError(new Error("Cannot coerce the result to a single JSON object"), "Couldn't load.")).toBe("Couldn't load.");
    expect(plainError("odd", "Couldn't load.")).toBe("Couldn't load.");
    log.mockRestore();
  });
});
