
# Codebase Navigation
- Before reading full source files or running broad grep/file searches, query the `mindmap` MCP server (`mindmap_query` with `project: "C:\\Users\\Anandu\\Desktop\\GHCI"` using `C:\Users\Anandu\Desktop\GHCI\mindmap-out\code_graph.json`, plus `mindmap_audit` / `mindmap_flow` / `mindmap_review_context` as needed). Do NOT pass `"project": "."`.
- Only read the specific files/line ranges returned by the query.
- After significant edits, run `mindmap_build` with cache enabled (or `mindmap build C:\Users\Anandu\Desktop\GHCI -o C:\Users\Anandu\Desktop\GHCI\mindmap-out --cache --no-html`).
