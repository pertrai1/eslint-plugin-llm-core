---
"eslint-plugin-llm-core": minor
"eslint-plugin-llm-core-mcp": minor
---

Sandbox `configPath` in `get_active_instructions` to the project root (blocking relative traversals, outside absolute paths, and escaping symlinks before ESLint loads the file), declare read-only tool annotations and `outputSchema`/`structuredContent`, return structured `isError` responses for missing configs and invalid paths, and add optional `cwd` support to `generateInstructions` so config discovery respects `projectRoot`.

Preserve the published `@typescript-eslint/utils` peer minimum of 8.72.2. The development dependency remains unchanged.
