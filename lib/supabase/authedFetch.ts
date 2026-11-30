"use client";

import { supabase } from "@/lib/supabase/client";

/**
 * fetch() that attaches the current session's access token as a Bearer
 * header, for calls to API routes that verify the caller with
 * requireCompanyUser(). Never put the token in a URL.
 */
export async function authedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers = new Headers(init.headers);
  if (session?.access_token) {
    headers.set("Authorization", `Bearer ${session.access_token}`);
  }
  return fetch(input, { ...init, headers });
}

/**
 * Opens a PDF route in a new tab with the auth header attached. A plain
 * window.open(url) cannot send headers, so this fetches the document,
 * then points the already-open tab at a blob URL. The tab is opened
 * synchronously first so popup blockers don't stop it after the await.
 */
export async function openAuthedPdf(url: string): Promise<void> {
  const win = window.open("", "_blank");
  try {
    const res = await authedFetch(url);
    if (!res.ok) throw new Error(`PDF request failed (${res.status})`);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    if (win) win.location.href = objectUrl;
    else window.open(objectUrl, "_blank");
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (err) {
    if (win) win.close();
    throw err;
  }
}
