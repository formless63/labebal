"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { drawIcon, parseIconSvg } from "@labebal/core";
import { toast } from "sonner";
import handling from "../../../packs/handling/handling.icons.json";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { useCan } from "../auth/me-client";
import { download } from "../library/export";
import { iconUrl } from "../labels/icons-client";
import { customIconId, customIconTitle, invalidateIcons, uploadCustomIcon, useCustomIcons } from "./custom-icons";
import { IconThumb } from "./IconThumb";
import { MAX_PACK_BYTES, parseIconPack, titleKey, type IconPack } from "./icon-pack";

function Preview({ svg }: { svg: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, 72, 72);
      drawIcon(ctx, parseIconSvg(svg), 72);
    }
  }, [svg]);
  return <canvas ref={ref} width={72} height={72} aria-hidden className="size-10 shrink-0 rounded bg-white p-1" />;
}

const downloadIcons = (pack: IconPack) => download(JSON.stringify(pack), "labebal.icons.json", "application/json");

export function IconPacks() {
  const editor = useCan("editor");
  const query = useCustomIcons();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<IconPack | "export" | null>(null);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const existing = new Set(query.data?.map((a) => titleKey(customIconTitle(a))));
  const icons = review && review !== "export" ? review.icons : [];
  const available = icons.filter((icon) => !existing.has(titleKey(icon.title)));
  const imports = available.filter((icon) => selected.has(icon.title));
  const exports = query.data?.filter((a) => selected.has(a.id)) ?? [];
  const show = (next: typeof review) => {
    setReview(next);
    setSelected(new Set());
    setIssue("");
  };

  async function load(file: File) {
    show(null);
    setBusy(true);
    try {
      if (file.size > MAX_PACK_BYTES) throw new Error("Icon packs must be under 2 MiB.");
      show(parseIconPack(JSON.parse(await file.text())));
    } catch (e) {
      setIssue(e instanceof SyntaxError ? "Choose a valid icon pack JSON file." : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!editor || busy) return;
    setBusy(true);
    setIssue("");
    let added = 0;
    try {
      if (review === "export") {
        const icons = [];
        for (const asset of exports) {
          const res = await fetch(iconUrl(customIconId(asset.id)), { cache: "no-store", redirect: "error" });
          if (!res.ok) throw new Error("Could not read a selected icon. Refresh the page and try again.");
          icons.push({ title: customIconTitle(asset), svg: await res.text() });
        }
        downloadIcons(parseIconPack({ format: "labebal-icons/1", name, icons }));
      } else {
        // Another operator may have imported these names while the review was open.
        const latest = await query.refetch({ throwOnError: true });
        const taken = new Set(latest.data?.map((a) => titleKey(customIconTitle(a))));
        if (imports.some((icon) => taken.has(titleKey(icon.title))))
          throw new Error("Some titles have just been added. Review the remaining icons.");
        for (const icon of imports) {
          await uploadCustomIcon(new File([icon.svg], "mark.svg", { type: "image/svg+xml" }), icon.title);
          added++;
        }
        toast.success(added + " added to Custom icons");
      }
      show(null);
    } catch (e) {
      setIssue((review === "export" ? "" : added + " added. Check the Custom list before retrying. ") + (e as Error).message);
      setSelected(new Set());
    } finally {
      if (review !== "export") await invalidateIcons(qc);
      setBusy(false);
    }
  }

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const exporting = review === "export";
  const count = exporting ? exports.length : imports.length;
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-medium">Icon packs</h3>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => show(parseIconPack(handling))}>Preview Handling marks</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>Open icon pack</Button>
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }} />
        {editor && <Button size="sm" variant="outline" disabled={busy || !query.data?.length} onClick={() => show("export")}>Export custom icons</Button>}
      </div>
      {issue && <p role="alert" className="text-destructive">{issue}</p>}
      {review && <>
        {review === "export" ? <>
          <Input aria-label="Icon pack name" value={name} maxLength={80} placeholder="Icon pack name" disabled={busy} onChange={(e) => setName(e.target.value)} />
          <p>Only the pack name, selected titles and sanitized artwork will be shared. Check them for private information.</p>
        </> : <>
          <p><b>{review.name}</b> · {icons.length} icons. {editor ? "Choose icons to add to the shared Custom set. Existing titles are skipped." : "Adding icons requires an editor."}</p>
          {query.isError && <p role="alert">Cannot check existing icons. Reload before importing.</p>}
        </>}
        <div className="grid max-h-72 gap-2 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
          {review === "export" ? query.data?.map((a) => (
            <label key={a.id} className="flex items-center gap-2 rounded-md border p-2">
              <Checkbox checked={selected.has(a.id)} disabled={busy} onCheckedChange={() => toggle(a.id)} />
              <IconThumb id={customIconId(a.id)} size={40} /><span className="min-w-0 wrap-anywhere">{customIconTitle(a)}</span>
            </label>
          )) : icons.map(({ title, svg }) => {
            const duplicate = existing.has(titleKey(title));
            return <label key={title} className="flex items-center gap-2 rounded-md border p-2">
              <Checkbox checked={selected.has(title) && !duplicate} disabled={!editor || busy || duplicate || !query.isSuccess} onCheckedChange={() => toggle(title)} />
              <Preview svg={svg} />
              <span className="min-w-0 wrap-anywhere">
                {title}
                {duplicate && <span className="block text-xs text-muted-foreground">· already here</span>}
              </span>
            </label>;
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          {editor && <Button size="sm" disabled={busy || !count || count > 64 || !query.isSuccess || (exporting && !name.trim())} onClick={() => void save()}>
            {busy ? "Working…" : (exporting ? "Download " : "Add ") + count + (count === 1 ? " icon" : " icons")}
          </Button>}
          {editor && !exporting && <Button size="sm" disabled={busy || !query.isSuccess} variant="outline" onClick={() => setSelected(new Set(available.map((i) => i.title)))}>Select all new</Button>}
          {review !== "export" && <Button size="sm" variant="outline" disabled={busy} onClick={() => downloadIcons(review)}>Download pack</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => show(null)}>Close</Button>
          {count > 64 && <p role="alert">Choose up to 64 icons.</p>}
        </div>
      </>}
    </div>
  );
}
