import { NextRequest, NextResponse } from "next/server";
import { requireCompanyUser } from "@/lib/api/requireCompanyUser";
import { deleteEstimate, archiveEstimate, estimateHasFinancialHistory } from "@/lib/queries/estimates";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: estimateId } = await params;
    const auth = await requireCompanyUser(request);
    if (!auth.ok) return auth.response;

    if (!estimateId) {
      return NextResponse.json({ error: "Estimate ID required" }, { status: 400 });
    }

    // Check if estimate has financial history
    const hasHistory = await estimateHasFinancialHistory(estimateId, auth.companyId, auth.supabase);

    if (hasHistory) {
      // If it has financial history, return an error instructing to archive instead
      return NextResponse.json(
        {
          error: "Cannot delete estimate with financial records",
          suggestion: "Archive this estimate instead",
          hasFinancialHistory: true,
        },
        { status: 400 }
      );
    }

    // If no financial history, proceed with deletion
    const result = await deleteEstimate(estimateId, auth.companyId, auth.supabase);

    if (result.error) {
      return NextResponse.json({ error: result.error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: "Estimate deleted" });
  } catch (error: any) {
    console.error("Delete estimate error:", error);
    return NextResponse.json({ error: error.message || "Failed to delete estimate" }, { status: 500 });
  }
}

/**
 * Archive an estimate instead of deleting it
 * Available for all estimates
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: estimateId } = await params;
    const auth = await requireCompanyUser(request);
    if (!auth.ok) return auth.response;

    if (!estimateId) {
      return NextResponse.json({ error: "Estimate ID required" }, { status: 400 });
    }

    const result = await archiveEstimate(estimateId, auth.companyId, auth.supabase);

    if (result.error) {
      return NextResponse.json({ error: result.error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: "Estimate archived" });
  } catch (error: any) {
    console.error("Archive estimate error:", error);
    return NextResponse.json({ error: error.message || "Failed to archive estimate" }, { status: 500 });
  }
}
