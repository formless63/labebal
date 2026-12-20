# Design labels

A **template** is the design. A **label** fills in its fields. One template can
have hundreds of labels, and editing it updates them all.

## Start a label

![The new label dialog](/screens/new-label-light.png)

**New label** asks which design to use. Pick an existing one to fill in its
fields, or start a **new design**, which opens the editor. More starting points
are under **Templates > New from gallery**.

Search **Templates** or filter **New from gallery** by purpose. Use
**Printer** and **Compatible media** to compare designs at the target size.
**Current size** uses the toolbar selection. Clear **Close fits only** to
see more options, then check the reflow and print warnings. For ready-made
labels and icon sets, see [Community packs](./community).

## Edit many labels

Editors can choose **Grid** in the Print library. Filter by template before
pasting a block of spreadsheet cells. Shift-click a range or use the header
checkbox to select all matches across pages. Duplicate rows, move them to a
folder, change tags or fill a shared field. Copies are independent of linked
data. Open **Review edits**, undo unwanted rows and choose **Save all**.
Changing filters clears the selection and keeps staged edits.

## The editor

![The template editor with the Label Muncher open](/screens/editor-light.png)

- **Layers** (left): everything on the label. Drag to reorder, or into a group.
- **Canvas** (middle): drag to move, drag corners to resize. Arrow keys nudge by
  one printer dot, <kbd>Shift</kbd> + arrow by 1 mm.
- **Properties** (right): the selected element, the template, its fields, and
  per-size variants.
- **Sizes** (bottom): the same design on other label sizes, live.

Press <kbd>?</kbd> for all keyboard shortcuts.

## Make it fit every size

Groups lay out their contents as a **row**, a **column** or **freely**. Each
element's width and height can be:

| Sizing | Means |
| --- | --- |
| Fixed | Always this many millimetres |
| Hug | Just big enough for its contents |
| Fill | Takes the space that is left |

Text can shrink to fit, or grow to fill its box. When a size needs something
different, add a **variant**: for example, hide the barcode on labels under
20 mm wide.

## Fields and automatic values

Write a field name in double braces and each label fills it in:

```
{{title}}
Made {{date}}, use by {{date+30d:DD MMM}}
Box {{counter:box:0000}}
```

**Insert field** lists what you can use, including team-wide values such as your
company name. The full list is in [Template text](/templates).

### Rename a field

Change the **Key** under **Fields**. Review the affected elements, rules, labels,
record URL and dataset links before confirming. Undo and redo preview the same
changes in reverse or forward. Resolve any conflicting destination values first.

If a counter uses either key to select a serial range or restart numbering, the
rename is blocked. Change the field’s display name instead to keep its key and
numbering intact. Shared counters stay unchanged.

### Recover an edit

If saving fails, keep the tab open. **Retry** sends the latest edit. Drafts stay
with this operator in this tab across navigation and reloads when browser storage
is available. If somebody else changed the saved document, choose **Export draft**,
verify the JSON download, then **Reopen saved** to compare with the saved version.

## Codes, icons and pictures

- **Codes**: QR, Data Matrix, Code 128, EAN/UPC, GS1, postal codes and more. They
  are drawn at whole printer dots so they scan.
- **Icons**: several thousand from open icon sets, plus your own SVGs. Type a
  word to search.
- **Pictures**: dithered for one-colour printing, with several styles to choose.
- **Fonts**: upload your own. Pixel fonts are detected and kept crisp: they
  grow in whole steps (each font pixel 1, 2, 3... dots). To let one fill its
  box between steps, turn on **In-between pixel sizes** on the text; some
  pixels then print a dot wider than others.

## Share designs

Export a template or a folder as a [pack](/packs), keep packs in a GitHub repo,
and other people get your updates.

## See it on the object

![A label mocked up on a parts drawer](/screens/mockups-light.png)

Choose **Mockup** on a label, or after ticking several, to see them at true size
on a drawer, box, bag or cable, on the stock and ribbon you chose. Download the
picture for a listing or a document.

[Packs](/packs#mockups) can add their own objects, for example a wall plate for
switch labels. They are listed under the pack's name, and a label from that pack
opens on its object. To link straight to one, add `?scene=wall-plate` to the
Mockups address.
