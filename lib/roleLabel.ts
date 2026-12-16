/** How a profiles.role value reads on screen. The stored value never changes (field_lead stays field_lead). */
export function roleLabel(role: string): string {
  if (role === "field_lead") return "field agent";
  if (role === "agent") return "sales agent";
  return role.replace(/_/g, " ");
}
