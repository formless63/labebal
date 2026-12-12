import { SYSTEM_FONTS, codeEncoderReady, iconStatus, imageStatus, type LaidOut, type RichText } from "@labebal/core";

function missingInline(rich?: RichText) {
  return rich?.lines.some((line) => line.some((piece) => piece.kind === "icon" && iconStatus(piece.icon) !== "loaded"));
}

const systemFonts = new Set([...SYSTEM_FONTS, "system-ui", "fantasy", "cursive"]);

/** Only inspect resolved, visible content. Other variants and blank bindings need no artwork. */
export function missingAsset(items: LaidOut[]) {
  const faces = typeof document === "undefined" ? null : new Set(
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")),
  );
  for (const { node, text, rich, table } of items) {
    if (text?.trim()) {
      if (node.type === "image" && imageStatus(text) !== "loaded") return "Picture unavailable";
      if (node.type === "icon" && iconStatus(text, !!node.filled) !== "loaded") return "Icon unavailable";
      if (node.type === "code" && !codeEncoderReady()) return "Barcode encoder unavailable";
    }
    if (missingInline(rich) || table?.cells.some((row) => row.some((cell) => missingInline(cell.rich)))) return "Inline icon unavailable";
    if (faces && (node.type === "text" || node.type === "table") && !systemFonts.has(node.font) && !faces.has(node.font)
      && (text?.trim() || table?.cells.some((row) => row.some((cell) => cell.text.trim()))))
      return `Font unavailable (${node.font})`;
  }
  return null;
}
