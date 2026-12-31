import { NextRequest } from "next/server";
import { serveStoredFile } from "@/lib/uploads/serveStoredFile";

/** Opens a receipt for a signed-in user of the same company. The folder is
 * private, so its stored web address no longer opens by itself. */
export async function GET(request: NextRequest) {
  return serveStoredFile(request, "expense-receipts");
}
