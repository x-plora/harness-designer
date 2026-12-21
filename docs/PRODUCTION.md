# Production documents and revisions

[Italiano](PRODUCTION.it.md) · [Русский](PRODUCTION.ru.md)

Open **Production** in the editor to prepare manufacturing documents for the current harness. The preview and exports use the same physical wires, contacts, component assignments and production settings. Draft reports are available while data is incomplete. Check the list of issues in the preview before releasing the documents for manufacturing.

## Prepare the harness

1. Define the wire connections, routes and physical lengths. Enter the cut allowances, including explicit zero values where appropriate, and approve the cut lengths.
2. Assign connector housings, terminals, wire materials and protection components. Check part numbers, manufacturers and order multiples. Enter protection consumption rates and heat shrink lengths and add any other materials required for manufacture.
3. In **Production settings**, enter and confirm the crimping and assembly data for the physical contacts and connector housings. Use a confirmed manufacturing source for tool, die, strip length, dimensions, wire capacity and assembly instructions. A change to the corresponding components, wires or settings can require renewed confirmation.
4. Configure the wire labels and check the page preview. Specify paper and label dimensions, margins and gaps in millimetres.
5. Review the reports and resolve blocking issues. Enter the harness part number and revision.

In **Production settings**, open **Wire materials**. For wires without an assigned material, the application searches for materials with exactly the same cross-section and colour. A single match is preselected and shown in grey. If several materials match, they appear at the top of the list. You can also select a material manually. Check the wires to update and click **Assign material**. This confirms the selection for those wires in the dialog draft, updates their wire type to match the material and displays the assignment in the normal text colour. Click **Apply** to commit the changes to the harness. You can discard the draft by cancelling the dialog or undo the changes after applying them.

## Reports

| Report                   | Contents                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bill of materials (BOM)  | Wire cut length, housings, terminals, protection and other materials. Consumption, known subtotals and purchase quantities account for the component unit and order multiple.          |
| Crimping sheet           | One line per wire end, grouped by physical contact, with terminal, method, strip length, tooling, dimensions, capacity and source.                                                     |
| Wire labels              | Two labels per physical wire with configurable identifying fields and page layout.                                                                                                     |
| Continuity test sheet    | Electrical nets, expected continuity and isolation checks, with fields for results and notes. Parallel wires that cannot be distinguished by common continuity testing are identified. |
| Connector assembly sheet | One sheet per housing with saved connector geometry, orientations, cavity positions, wires, terminals, seals, plugs, secondary lock and assembly instructions.                         |

Use the desktop application to export PDF, Excel (.xlsx) and CSV. CSV contains tabular data. Label pages can also be exported as SVG. Multiple SVG pages are packaged in a ZIP file. Draft marking SVG and PDF label pages carry a visible Draft watermark in the selected language. Draft PDFs also include an information page with the status and any issues. SVG files retain this information in their metadata. Paper and label dimensions remain unchanged. Print them at their original size.

## Publish a revision

In the desktop application, choose **Publish revision**, enter the revision number and author, and select the project folder. The number accepts 1–64 ASCII characters. Start with a letter or digit, then use letters, digits, dots, underscores or hyphens. The number cannot end with a dot or match the previous revision. Publication requires all blocking issues to be resolved.

The application creates a complete revision in the selected project folder:

```text
revisions/
  Rev-<number>/
    harness.json
    … production reports in PDF, XLSX and CSV
    … label pages in SVG
```

Each revision contains its own complete harness JSON, including saved component data, project identifier, previous revision reference (when applicable), author, approval date and SHA-256 integrity checksum. If a report contains several tables, their CSV files are saved separately in the revision folder.

Publication prepares the complete set before making the revision available. An existing approved revision cannot be overwritten. If publication fails, the application reports the error and preserves the previously published revisions. If the complete revision package already exists when a final operation fails, the warning includes its path and the error. After successful publication, the working document records the published revision in its revision history. This metadata update is independent of Undo and Redo for drawing changes. If the working document changes during preparation, publication is cancelled. Run the command again. If it changes after the actual publication has started, publication can succeed while the application leaves the working document’s revision history as it was and reports this condition.

## Work with approved revisions

Use **Revisions** to browse the selected project folder and open a published revision. The application checks its integrity and opens it in read-only mode. To make changes, create a new draft based on the approved revision. The draft keeps the project identity and the reference to its predecessor. Enter a new revision number and, when prompted, save the working copy in a separate JSON file.

Select a published revision and compare it with another revision from the same project or the current document. The comparison uses stable identifiers to locate additions, removals and changed fields, including physical wires, contacts, drawing elements, components and production settings. Export the comparison to retain a record of the changes. When a new revision has a predecessor, its published package includes the comparison with that predecessor.

Older harness JSON files can be opened as working documents. Fill in the required physical wiring and manufacturing data before publishing them as approved revisions.
