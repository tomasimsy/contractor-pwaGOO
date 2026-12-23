/** Send invoice: emails the customer's link once, then marks the invoice Sent. */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { NextRequest } from "next/server";

const { send, changeStatus, getById, enforce } = vi.hoisted(() => ({ send: vi.fn(), changeStatus: vi.fn(), getById: vi.fn(), enforce: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { company_id: "co", profile_id: null } }) }) }) }),
  }),
}));
vi.mock("@/lib/services/server", () => ({ createServerAppServices: () => ({ invoiceService: { getById, changeStatus } }) }));
vi.mock("@/lib/services/supabase/enforcePermission", () => ({ enforcePermission: enforce }));
vi.mock("@/lib/email/resendClient", () => ({ getResendClient: () => ({ emails: { send } }), getFromAddress: () => "office@example.com" }));
vi.mock("@/lib/email/emailTracking", () => ({ recordEmailSent: vi.fn() }));
vi.mock("@/lib/portalDomain", () => ({ resolvePortalOrigin: async () => "https://app.example.com" }));
vi.mock("@/lib/company", () => ({ getCompanySettingsByCompanyId: async () => ({ company_name: "Roof & Co", company_email: null, bcc_email: null }) }));

import { POST } from "../app/api/invoices/[id]/send-email/route";

const post = (body: object = { to: "jane@example.com", subject: "Invoice", message: "Hi <b>Jane</b>" }) =>
  POST({ json: async () => body } as unknown as NextRequest, { params: Promise.resolve({ id: "i1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getById.mockResolvedValue({ id: "i1", companyId: "co", estimateId: "e1", lifecycleStatus: "draft", customerToken: "t k", deletedAt: null });
  send.mockResolvedValue({ data: { id: "r1" }, error: null });
  changeStatus.mockResolvedValue({ valid: true, issues: [] });
  enforce.mockResolvedValue(undefined);
});

describe("send invoice", () => {
  test("emails the link, then marks it sent", async () => {
    expect((await post()).status).toBe(200);
    const mail = send.mock.calls[0][0];
    expect(mail.to).toBe("jane@example.com");
    expect(mail.html).toContain("https://app.example.com/invoice/i1?token=t%20k");
    expect(mail.html).toContain("Hi &lt;b&gt;Jane&lt;/b&gt;");
    expect(changeStatus).toHaveBeenCalledWith("i1", "sent");
  });
  test("an invoice already sent, another company's, or a role without access emails nobody", async () => {
    getById.mockResolvedValueOnce({ id: "i1", companyId: "co", lifecycleStatus: "sent", customerToken: "t" });
    expect((await post()).status).toBe(409);
    getById.mockResolvedValueOnce({ id: "i1", companyId: "other", lifecycleStatus: "draft", customerToken: "t" });
    expect((await post()).status).toBe(403);
    enforce.mockRejectedValueOnce(new Error("denied"));
    expect((await post()).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });
  test("a rejected email leaves the invoice a draft", async () => {
    send.mockResolvedValue({ data: null, error: { message: "bad address" } });
    expect((await post()).status).toBe(422);
    expect(changeStatus).not.toHaveBeenCalled();
  });
  test("emailed but not marked still reads as emailed", async () => {
    changeStatus.mockRejectedValue(new Error("db"));
    const res = await post();
    expect(res.status).toBe(200);
    expect((await res.json()).message).toContain("could not be marked");
  });
});
