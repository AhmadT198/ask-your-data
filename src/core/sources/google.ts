// A Google Sheet shared as "Anyone with the link", read as CSV. Google doesn't document this address, so it may
// change one day; downloading the sheet as CSV and importing that file always works.
import { ImportError, MAX_BYTES } from "./spreadsheet";

/** The CSV address for a share link, or null if it isn't a Google Sheets link. */
export function googleCsvUrl(link: string): string | null {
  let u: URL;
  try { u = new URL(link); } catch { return null; }
  const id = /^\/spreadsheets\/d\/([\w-]{20,})(\/|$)/.exec(u.pathname)?.[1];
  if (u.protocol !== "https:" || u.host !== "docs.google.com" || !id) return null;
  const tab = u.searchParams.get("gid") ?? /gid=(\d+)/.exec(u.hash)?.[1];
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${tab && /^\d+$/.test(tab) ? `&gid=${tab}` : ""}`;
}

export async function fetchGoogleSheet(link: string, get: typeof fetch = fetch): Promise<Buffer> {
  const url = googleCsvUrl(link);
  if (!url) throw new ImportError("That isn't a Google Sheets link.");
  const r = await get(url, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new ImportError(`Google answered ${r.status} for that sheet. Check the link, and that it is shared with "Anyone with the link".`);
  // A private sheet redirects to a sign-in page, which is a success as far as HTTP is concerned.
  if (!/^text\/csv/i.test(r.headers.get("content-type") ?? "")) throw new ImportError('That sheet is private. Share it with "Anyone with the link", or download it as CSV and import the file.');
  if (Number(r.headers.get("content-length") ?? 0) > MAX_BYTES) throw new ImportError("That sheet is larger than 10 MB.");
  return Buffer.from(await r.arrayBuffer());
}
