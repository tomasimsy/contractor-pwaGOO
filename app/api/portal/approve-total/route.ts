import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "@/lib/supabase/env";
import { createServerAppServices } from "@/lib/services/server";
import { sendPushToCompany } from "@/lib/push/sendPush";
import { approvePendingTotal } from "@/lib/services/totalApprovalWorkflow";

/**
 * Customer-portal one-tap approval of a changed total on a signed estimate
 * (lib/services/totalApproval.ts). Same security model as
 * app/api/portal/sign/route.ts — read that header first:
 *
 * 1. SUPABASE_SERVICE_ROLE_KEY only here, server-only env.
 * 2. The estimate is found by its `customer_token` (never by id), must not
 *    be deleted and must be signed. Every failure before that point returns
 *    the same generic message, so tokens can't be probed.
 * 3. The rest is approvePendingTotal(), which also checks that the amount
 *    the customer saw (`total`) is still the pending one.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const token = typeof body.token === "string" ? body.token : "";
    const total = typeof body.total === "number" && Number.isFinite(body.total) ? body.total : null;
    if (!token || total === null) {
      return NextResponse.json({ ok: false, message: "Missing required fields." }, { status: 400 });
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceRoleKey) {
      console.error("SUPABASE_SERVICE_ROLE_KEY is not set — portal total approval cannot run.");
      return NextResponse.json(
        { ok: false, message: "This could not be approved right now. Please try again shortly or contact us." },
        { status: 500 }
      );
    }

    const supabase = createClient(SUPABASE_URL, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: estimateRow, error: lookupError } = await supabase
      .from("estimates")
      .select("id, signature")
      .eq("customer_token", token)
      .is("deleted_at", null)
      .maybeSingle();
    if (lookupError) {
      console.error("Portal total approval lookup failed:", lookupError.message);
      return NextResponse.json({ ok: false, message: "This could not be approved." }, { status: 500 });
    }
    if (!estimateRow || !estimateRow.signature) {
      return NextResponse.json({ ok: false, message: "This could not be approved." }, { status: 200 });
    }

    const services = createServerAppServices(supabase, async () => null);
    const result = await approvePendingTotal(
      { estimateService: services.estimateService, invoiceService: services.invoiceService, paymentService: services.paymentService },
      estimateRow.id,
      total
    );
    if (!result.ok) {
      return NextResponse.json({ ok: false, message: result.message ?? "This could not be approved." }, { status: 200 });
    }

    const estimate = await services.estimateService.getById(estimateRow.id);
    if (estimate) {
      const invoiceNote = result.invoiceSync?.message ? ` ${result.invoiceSync.message}` : "";
      after(() =>
        sendPushToCompany(services.pushSubscriptionService, estimate.companyId, {
          title: "New total approved",
          body: `${estimate.title || "An estimate"} (#${estimate.estimateNumber ?? estimate.id.slice(0, 8)}): the customer approved ${total.toLocaleString("en-US", { style: "currency", currency: "USD" })}.${invoiceNote}`,
          url: `/estimates/${estimate.id}`,
        })
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Portal total approval error:", error);
    return NextResponse.json({ ok: false, message: "This could not be approved. Please try again." }, { status: 500 });
  }
}
