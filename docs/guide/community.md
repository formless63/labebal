# Community templates and icons

Start in **Settings → Library**. Opening a preview makes no changes. An editor
can add icons to the shared library. An administrator can install template
packs for the whole team.

## Try the packing bench example

1. Under **Built-in packs**, find **Handling labels**. Select **Review and
   install** to see the designs. Choose Fragile, This way up, Keep dry, or
   all three. Choose **Install and enable**.
2. Open **Print** and look in the **Handling** folder. The labels work
   with the built-in icons alone. Check the preview at your actual size.
   To use them on a [station](./stations), add copies to a board and set
   the size and quantity of each tile.
3. For alternative artwork, return to **Settings → Library → Preview Handling
   marks**. Select the drawings you want, then **Add**. These are ordinary
   **Custom** icons in the editor. You can also copy an icon's
   `custom:…` ID from **Settings → Library → Icons** into a handling label's
   **Icon ID** field. Editing a shared label changes it for everyone.
4. Disable a template pack to hide its templates and labels. Manage the
   separately imported icons in **Settings → Library → Icons**. Check for designs
   using a drawing before deleting it.

## Use a shared template pack

An administrator can add a repository or manifest link in **Settings →
Library**. Prefer a pinned revision from a trusted source. Keep credentials
out of URLs. Private sources need HTTPS and a read-only token or a connected
account. The server reads the listing before you install anything.

Review the templates, label values, file counts and warnings. Uninstalled
designs containing pictures or components have a placeholder during
review. Installed designs can load external images. The review checks the
template and label documents again at installation. It does not verify the
contents of every dataset or binary file.

Choosing some labels still includes all templates and other files. Future
updates respect that selection. Use **Review** to compare changes before
updating. **Export as pack** makes a ZIP for sharing designs, labels and their
assets together. Check the contents for private values and permission to
redistribute artwork and fonts. See [Pack authoring](/packs).

## Exchange an icon file

Choose **Open icon pack** to inspect a JSON file locally. Select drawings
and choose **Add**. Existing titles are skipped. Each chosen icon is saved
separately. If the connection fails, check **Settings → Library → Icons** before
retrying. The receiving library assigns new IDs.

Use **Export custom icons** to choose individual drawings and name the pack.
The file contains the pack name, the selected titles and sanitized shapes.
Check those visible details before sharing. **Download pack** in a preview
saves the entire sanitized pack, including unselected drawings.

A minimal file looks like this.

```json
{
  "format": "labebal-icons/1",
  "name": "Markers",
  "icons": [
    {
      "title": "Solid diamond",
      "svg": "<svg viewBox=\"0 0 24 24\"><path d=\"M12 1 23 12 12 23 1 12Z\"/></svg>"
    }
  ]
}
```

Use 1–64 unique titles, names and titles up to 80 characters, SVG strings
up to 131,072 characters and files up to 2 MiB. Simple black shapes work
best. White cuts out the paper color. Scripts, links, external images and
embedded descriptions are removed. The preview uses the label renderer's
shape drawing code.
