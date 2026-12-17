/**
 * Company tax settings the CPA controls (owner decisions Dec 17 2026):
 *   - income_tax_rate: the rate the income-tax estimate uses (0..1).
 *     Replaces the old hard-coded 25%. Unset = 0, so no figure is
 *     invented before the CPA sets one.
 *   - sales_tax_state: where sales tax is collected (NC only today).
 * Kept in its own table, not company_settings: that row is sent to the
 * customer portal, and these are internal.
 * Before migration 20261218092000 runs the table is missing and reads
 * return the defaults.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface CompanyTaxSettings {
  incomeTaxRate: number;
  salesTaxState: string;
}

export const DEFAULT_TAX_SETTINGS: CompanyTaxSettings = { incomeTaxRate: 0, salesTaxState: "NC" };

export async function getCompanyTaxSettings(supabase: SupabaseClient, companyId: string): Promise<CompanyTaxSettings> {
  const { data, error } = await supabase
    .from("company_tax_settings")
    .select("income_tax_rate, sales_tax_state")
    .eq("company_id", companyId)
    .maybeSingle();
  if (error || !data) return DEFAULT_TAX_SETTINGS;
  return {
    incomeTaxRate: Number(data.income_tax_rate) || 0,
    salesTaxState: (data.sales_tax_state as string | null) || "NC",
  };
}

export async function saveIncomeTaxRate(supabase: SupabaseClient, companyId: string, rate: number): Promise<void> {
  if (!(rate >= 0 && rate <= 1)) throw new Error("The rate must be between 0% and 100%.");
  const { error } = await supabase
    .from("company_tax_settings")
    .upsert({ company_id: companyId, income_tax_rate: rate, updated_at: new Date().toISOString() }, { onConflict: "company_id" });
  if (error) throw new Error(`Failed to save the tax rate: ${error.message}`);
}
