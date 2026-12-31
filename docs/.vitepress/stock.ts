import { sizesFor, type LabelSize, type PrinterProfile } from "../../packages/core/src/media";

// Lengths along the feed, indexed by the physical width of the roll.
// Keep the dimensions in reading orientation throughout the editor.
const rolls = [
  [10, 20, 25, 30, 40],
  [12, 20, 25, 30, 40, 50, 60],
  [14, 22, 25, 28, 30, 40, 50, 60, 75, 100],
  [15, 25, 30, 40, 50, 60],
  [20, 30, 40, 50, 60],
  [25, 40, 50, 60],
  [30, 40, 50, 60],
  [40, 40, 50, 60],
  [50, 50, 80, 100],
  [150, 100],
];

export function stockFor(profile?: PrinterProfile): LabelSize[] {
  const phomemo = profile?.family === "phomemo";
  const narrow = phomemo || profile?.model === "N1" || profile?.model === "D110";
  const native = profile && !phomemo ? sizesFor(profile.model).filter((s) => !s.kind || s.kind === "die-cut") : [];
  if (profile && !narrow) return native;
  const sizes = [...native];
  for (const [heightMm, ...lengths] of rolls) {
    if (narrow && (heightMm < 12 || heightMm > 15)) continue;
    for (const widthMm of lengths) {
      if (native.some((s) => s.widthMm === widthMm && s.heightMm === heightMm)) continue;
      sizes.push({
        id: widthMm + "x" + heightMm,
        name: widthMm + " × " + heightMm + " mm",
        widthMm,
        heightMm,
        printer: profile?.model ?? "system",
        feed: narrow ? "left" : "top",
      });
    }
  }
  return sizes.sort((a, b) => a.heightMm - b.heightMm || a.widthMm - b.widthMm);
}
