"use client";
/** Save, discard or keep editing: asked when leaving a one-off that was neither printed nor saved. */
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";

export type LeaveChoice = "save" | "discard" | "keep";

export function LeaveDialog({ open, saved, canSave, printing, onChoose }: { open: boolean; saved: boolean; canSave: boolean; printing: boolean; onChoose: (c: LeaveChoice) => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onChoose("keep")}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{saved ? "Save your changes?" : "Save this label?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {printing ? "It is still printing, and that goes on either way. " : "It hasn't been printed like this. "}
            {canSave ? (saved ? "Discard keeps the label as it was last saved." : "Discard forgets it.") : "Saving needs the editor role, so leaving forgets it."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:h-11">Keep editing</AlertDialogCancel>
          <Button variant="destructive" className="max-sm:h-11" onClick={() => onChoose("discard")}>
            Discard
          </Button>
          {canSave && (
            <Button className="max-sm:h-11" onClick={() => onChoose("save")}>
              Save…
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
