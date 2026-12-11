import { redirect } from "next/navigation";

/** The estimate form's back link points at its basePath; in this app the list lives at /field. */
export default function FieldEstimatesIndex() {
  redirect("/field");
}
