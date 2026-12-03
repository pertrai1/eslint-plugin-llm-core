---
"eslint-plugin-llm-core-mcp": minor
---

Harden `lint_file` operational and contract behavior: include optional `endLine`/`endColumn` spans on violations (and declare them in `outputSchema`), reuse the ESLint instance across calls with automatic invalidation when flat config files or `tsconfig.json` change, allow in-root paths starting with two dots, and return structured `isError` responses for empty/missing paths and ESLint runtime/config errors.
