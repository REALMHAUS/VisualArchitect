# Visual Architecture Mapper

A browser-based MVP that lets you sketch architecture on a canvas and continuously compile to Mermaid and architecture JSON.

## Run

1. Open `index.html` directly in a modern browser.
2. Optional: use a local static server if your browser restricts clipboard/file behavior.

Example (PowerShell):

```powershell
python -m http.server 8080
```

Then open: `http://localhost:8080`

## Implemented MVP

- Create/move/resize nodes on a free-layout canvas
- Connect nodes with directional edges and edge labels
- Node/edge metadata editing in inspector
- Pan/zoom, marquee select, multi-select, delete
- Undo/redo keyboard shortcuts
- Autosave and backup history in `localStorage`
- Save/load project files (`project.archmap.json`)
- Live generated outputs:
  - Mermaid flowchart preview
  - Architecture JSON preview
  - LLM prompt pack preview
- Export Mermaid/JSON/both
- Validation warnings (dangling edges, duplicate titles, missing types, cycle detection)

## Notes

- Stable IDs are preserved when labels and metadata change.
- Mermaid is a projection; JSON is canonical metadata.
- Output order is deterministic via stable creation order.
- Since this is a browser app, file writes are done through export/download actions.
