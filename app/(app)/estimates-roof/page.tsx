import { redirect } from "next/navigation";

/** The roofing list is now the Estimates page with the type filter set to Roofing. */
export default function EstimatesRoofPage() {
  redirect("/estimates?type=roofing");
}
