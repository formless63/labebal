"use client";
import type { ComponentProps } from "react";
import { walk, type LabelNode } from "@labebal/core";
import { TemplateThumb } from "../templates/TemplateThumb";

const picture = (node: Partial<LabelNode>) => node.type === "image" || node.type === "component";

/** Uninstalled designs can bind arbitrary URLs to pictures, including in
 * variants and overrides. Keep those designs out of the asset preloader. */
export function PackThumb(props: ComponentProps<typeof TemplateThumb>) {
  const { template, label } = props;
  let blocked = false;
  walk(template.root, (node) => { if (picture(node)) blocked = true; });
  if (blocked || template.variants?.some((v) => Object.values(v.patches).some(picture)) || Object.values(label?.overrides ?? {}).some(picture)) {
    return <span className="inline-flex min-h-12 max-w-36 items-center rounded border px-2 text-xs text-muted-foreground">Pictures hidden before install</span>;
  }
  return <TemplateThumb {...props} />;
}
