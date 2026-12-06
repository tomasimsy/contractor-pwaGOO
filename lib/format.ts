// Single source of truth for money formatting across the app.
// Previously this one-liner was copy-pasted into ~13 files and duplicated
// again as `formatCurrency` in the PDF layer; they are unified here so the
// decimal, currency and negative-sign rules can never drift between screens.
//
// Non-finite input (NaN / null / undefined coming through loosely-typed data)
// renders as $0.00 rather than "$NaN", matching the old PDF `amount || 0`.

export const formatMoney = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });

/** Alias kept for the PDF layer, which historically named this formatCurrency. */
export const formatCurrency = formatMoney;
