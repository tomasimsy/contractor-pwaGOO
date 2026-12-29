import { describe, expect, it } from "vitest";
import { SAVED_WORDING, matchSavedWording } from "@/lib/savedWording";

const best = (t: string) => matchSavedWording(t)[0]?.title;

describe("saved wording", () => {
  it("finds a defect from a short description, best match first", () => {
    expect(best("boot cracked")).toBe("Pipe boot defect");
    expect(best("lifted shingles")).toBe("Lifted shingles");
    expect(best("ponding")).toBe("Standing water");
    expect(best("rotted plywood")).toBe("Soft decking");
    expect(best("nail pops")).toBe("Exposed ridge cap fasteners");
    expect(best("pitch pan")).toBe("Failed pitch pan sealer");
    expect(best("hole in tpo")).toBe("Punctured membrane");
    expect(best("open seam tpo")).toBe("Open membrane seams");
    expect(best("gutter clogged")).toBe("Gutter debris");
    expect(best("coping bent")).toBe("Damaged coping cap");
  });
  it("offers nothing for blank, generic or unknown text", () => {
    for (const t of ["", "ro", "roof defect", "skylight"]) expect(matchSavedWording(t)).toEqual([]);
  });
  it("is complete, with unique titles and no finished work under recommended", () => {
    expect(new Set(SAVED_WORDING.map((w) => w.title)).size).toBe(SAVED_WORDING.length);
    for (const w of SAVED_WORDING) {
      expect(w.title && w.found && w.recommended && w.corrected && w.materials).toBeTruthy();
      expect(w.recommended).not.toMatch(/\b(installed|applied|cleaned|cleared|removed|replaced|secured|performed)\b/i);
      expect(w.corrected.split(/\s+/)[0]).toMatch(/ed$|^Cut$|^Thoroughly$/);
    }
  });
});
