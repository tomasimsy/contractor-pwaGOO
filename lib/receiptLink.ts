/** Where "View receipt" goes. Receipts are saved with their storage web
 * address, but the folder is private, so the file opens through the app, which
 * checks the login. An address outside that folder is left as it is. */
export function receiptLink(storedUrl: string): string {
  const path = storedUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/expense-receipts\/([^?#]+)/)?.[1];
  if (!path) return storedUrl;
  // The stored address is already URL-encoded; decode once so it isn't encoded twice.
  let plain = path;
  try {
    plain = decodeURIComponent(path);
  } catch {
    // Not encoded: use it as it is.
  }
  return `/api/expense-receipts/download?path=${encodeURIComponent(plain)}`;
}

/** Where an expense's receipt is stored: the office form writes a receipt
 * record, the field job page writes it on the expense itself. Newest record first. */
export function storedReceiptUrl(
  expense: { receiptUrl: string | null },
  receipts: { receiptFileUrl: string }[] | undefined
): string | null {
  return receipts?.[0]?.receiptFileUrl ?? expense.receiptUrl;
}
