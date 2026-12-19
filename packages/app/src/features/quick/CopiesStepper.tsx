"use client";
/** Copies with big minus / plus buttons (Quick print, one-off labels). */
import { IconMinus, IconPlus } from "@tabler/icons-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";

export function CopiesStepper({ value, onChange, label = "Copies" }: { value: number; onChange: (n: number) => void; label?: string }) {
  return (
    <div className="flex items-center rounded-xl border" role="group" aria-label="Copies">
      <Button variant="ghost" className="size-12 rounded-xl" aria-label="Fewer copies" disabled={value <= 1} onClick={() => onChange(Math.max(1, value - 1))}>
        <IconMinus className="size-5" />
      </Button>
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={999}
        className="h-12 w-16 border-0 text-center text-lg shadow-none"
        value={value}
        onChange={(e) => onChange(Math.min(999, Math.max(1, Math.trunc(e.target.valueAsNumber || 1))))}
        aria-label={label}
      />
      <Button variant="ghost" className="size-12 rounded-xl" aria-label="More copies" onClick={() => onChange(Math.min(999, value + 1))}>
        <IconPlus className="size-5" />
      </Button>
    </div>
  );
}
