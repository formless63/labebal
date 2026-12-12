import { crc32, stableJson } from "@labebal/core";

/** Lightweight queue change indicator, insensitive to JSONB property order. */
export function designStamp(doc: unknown) {
  return crc32(new TextEncoder().encode(stableJson(doc))).toString(16);
}
