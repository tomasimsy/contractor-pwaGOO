import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { estimateHref, leftListFor, listHref, readListView, rememberLeftList, takeScrollFor, writeListView } from "../lib/estimateListUrl";

const PLAIN = { tab: "open", type: "all", sort: "createdAt", q: "", page: 1, open: null } as const;

describe("estimates list URL", () => {
  it("leaves the plain list's address bare", () => {
    expect(readListView(new URLSearchParams(""))).toEqual(PLAIN);
    expect(listHref(writeListView(PLAIN))).toBe("/estimates");
  });

  it("reads back exactly what it wrote", () => {
    const view = { tab: "sent", type: "roofing", sort: "total", q: "ridge & valley", page: 3, open: "abc" } as const;
    expect(readListView(new URLSearchParams(writeListView(view)))).toEqual(view);
  });

  it("falls back to the defaults for values it does not know", () => {
    expect(readListView(new URLSearchParams("tab=nope&type=tile&sort=drop&page=-2&open="))).toEqual(PLAIN);
    expect(readListView(new URLSearchParams("page=1.5")).page).toBe(1);
  });

  it("sends links to filters that are gone to where those estimates are now", () => {
    const tab = (t: string) => readListView(new URLSearchParams(`tab=${t}`)).tab;
    expect(["all", "invoiced", "rejected", "archived", "closed_out", "inactive"].map(tab)).toEqual(["open", "done", "done", "done", "inactive", "inactive"]);
  });

  it("opens roofing estimates in the roofing editor", () => {
    expect(estimateHref({ id: "e1", estimateType: "roofing" })).toBe("/estimates-roof/e1");
    expect(estimateHref({ id: "e1", estimateType: "standard" })).toBe("/estimates/e1");
  });
});

describe("the list someone left for a full page", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is remembered for that estimate only", () => {
    rememberLeftList({ estimateId: "e1", query: "tab=sent", scrollY: 400 });
    expect(leftListFor("e1")?.query).toBe("tab=sent");
    expect(leftListFor("e2")).toBeNull();
  });

  it("gives its scroll position back once, to the same view only", () => {
    rememberLeftList({ estimateId: "e1", query: "tab=sent", scrollY: 400 });
    expect(takeScrollFor("")).toBeNull();
    expect(takeScrollFor("tab=sent")).toBe(400);
    expect(takeScrollFor("tab=sent")).toBeNull();
  });

  it("does nothing when storage is blocked", () => {
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => rememberLeftList({ estimateId: "e1", query: "", scrollY: 1 })).not.toThrow();
    expect(leftListFor("e1")).toBeNull();
  });
});
