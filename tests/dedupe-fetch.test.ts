import { describe, it, expect, vi, afterEach } from "vitest";
import { dedupeFetch, shareReads } from "../lib/supabase/dedupeFetch";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(gate: Promise<void>) {
  const fetchMock = vi.fn(async () => {
    await gate;
    return new Response(JSON.stringify([{ id: 1 }]), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("dedupeFetch", () => {
  it("shares one request between identical GETs that are in flight", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const fetchMock = stubFetch(gate);

    const a = dedupeFetch("https://db.test/rest/v1/estimates?select=*", { headers: { authorization: "Bearer t" } });
    const b = dedupeFetch("https://db.test/rest/v1/estimates?select=*", { headers: { authorization: "Bearer t" } });
    open();
    const [ra, rb] = await Promise.all([a, b]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await ra.json()).toEqual([{ id: 1 }]);
    expect(await rb.json()).toEqual([{ id: 1 }]);
  });

  it("does not share requests for different URLs or users", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const fetchMock = stubFetch(gate);

    const a = dedupeFetch("https://db.test/rest/v1/estimates", { headers: { authorization: "Bearer one" } });
    const b = dedupeFetch("https://db.test/rest/v1/invoices", { headers: { authorization: "Bearer one" } });
    const c = dedupeFetch("https://db.test/rest/v1/estimates", { headers: { authorization: "Bearer two" } });
    open();
    await Promise.all([a, b, c]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("never shares writes", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const fetchMock = stubFetch(gate);

    const a = dedupeFetch("https://db.test/rest/v1/estimates", { method: "PATCH" });
    const b = dedupeFetch("https://db.test/rest/v1/estimates", { method: "PATCH" });
    open();
    await Promise.all([a, b]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends a new request once the earlier one has finished", async () => {
    const fetchMock = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await dedupeFetch("https://db.test/rest/v1/estimates");
    await dedupeFetch("https://db.test/rest/v1/estimates");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("shareReads", () => {
  const URL_A = "https://db.test/rest/v1/estimates";
  let win: EventTarget;
  let fetchMock: ReturnType<typeof vi.fn>;
  let stop: () => void;

  function start(status = 200) {
    win = new EventTarget();
    vi.stubGlobal("window", win);
    fetchMock = vi.fn(async () => new Response("[]", { status }));
    vi.stubGlobal("fetch", fetchMock);
    stop = shareReads();
  }
  afterEach(() => stop());

  it("reuses a finished read while the page opens", async () => {
    start();
    await dedupeFetch(URL_A);
    expect(await (await dedupeFetch(URL_A)).json()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a write", () => dedupeFetch(URL_A, { method: "PATCH" })],
    ["a tap", async () => win.dispatchEvent(new Event("pointerdown"))],
    ["a key press", async () => win.dispatchEvent(new Event("keydown"))],
    ["the page closing", async () => stop()],
  ])("reads again after %s", async (_name, act) => {
    start();
    await dedupeFetch(URL_A);
    await act();
    fetchMock.mockClear();
    await dedupeFetch(URL_A);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a failed read", async () => {
    start(500);
    await dedupeFetch(URL_A);
    await dedupeFetch(URL_A);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a single-row read apart from a list read of the same URL", async () => {
    start();
    await dedupeFetch(URL_A, { headers: { accept: "application/vnd.pgrst.object+json" } });
    await dedupeFetch(URL_A, { headers: { accept: "application/json" } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shares the member list, which is a read made with POST", async () => {
    start();
    const url = "https://db.test/rest/v1/rpc/list_company_members";
    await dedupeFetch(url, { method: "POST", body: "{}" });
    await dedupeFetch(url, { method: "POST", body: "{}" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
