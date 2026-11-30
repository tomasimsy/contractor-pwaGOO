import { supabase } from "@/lib/supabase/client";
import { filterActive } from '@/lib/queries/softDeleteFilter';

// Read-then-write: the caller must still handle a unique collision on insert
// (see saveEstimate in lib/queries/estimates.ts, which retries).
export const generateEstimateNumber = async (companyId?: string) => {
  const currentYear = new Date().getFullYear();

  // Get the highest number for this year from estimates
  let query = supabase
    .from("estimates")
    .select("estimate_number")
    .ilike("estimate_number", `OSR${currentYear}%`);
  if (companyId) query = query.eq("company_id", companyId);
  const { data: estimates } = await query.order("created_at", { ascending: false });
  
  let maxNum = 0;
  
  if (estimates && estimates.length > 0) {
    estimates.forEach(est => {
      const match = est.estimate_number?.match(new RegExp(`OSR${currentYear}(\\d+)`));
      if (match) {
        const num = parseInt(match[1]);
        if (num > maxNum) maxNum = num;
      }
    });
  }
  
  const nextNum = maxNum + 1;
  const paddedNum = nextNum.toString().padStart(4, '0');
  
  return `OSR${currentYear}${paddedNum}`;
};