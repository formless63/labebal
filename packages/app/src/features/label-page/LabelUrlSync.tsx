"use client";
/**
 * Points `{{labelUrl}}` at the configured public URL (LABEBAL_PUBLIC_URL, from
 * /api/config). Until it loads, or when it is not set, core uses the page origin.
 */
import { useEffect } from "react";
import { setLabelUrlBase } from "@labebal/core";
import { useAppConfig } from "../settings/config";

export function LabelUrlSync() {
  const publicUrl = useAppConfig().data?.publicUrl;
  useEffect(() => {
    if (publicUrl) setLabelUrlBase(publicUrl);
  }, [publicUrl]);
  return null;
}
