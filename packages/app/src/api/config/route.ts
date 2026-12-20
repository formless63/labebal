import { featureOn } from "../../server/host";
import { publicUrlFromEnv } from "../../server/label-page";

/**
 * Runtime settings the browser needs. `publicUrl`: base of the label page links
 * that `{{labelUrl}}` prints (LABEBAL_PUBLIC_URL); null = use the page's origin.
 * `features`: parts the host may have turned off, so their screens are hidden.
 */
export async function GET() {
  const features = { backups: featureOn("backups"), apiTokens: featureOn("apiTokens") };
  return Response.json({ publicUrl: publicUrlFromEnv() ?? null, features }, { headers: { "cache-control": "no-store" } });
}
