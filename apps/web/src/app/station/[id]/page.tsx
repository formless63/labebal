import { LabebalApp } from "@labebal/app";

// Never prerender the station or run the standalone theme/storage and service worker setup.
export const dynamic = "force-dynamic";

export default function Station() {
  return <LabebalApp colorScheme="system" />;
}
