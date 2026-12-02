# eslint-plugin-llm-core-mcp

## 0.33.0

### Minor Changes

- 49ed4f5: Sandbox `configPath` in `get_active_instructions` to the project root (blocking relative traversals, outside absolute paths, and escaping symlinks before ESLint loads the file), declare read-only tool annotations and `outputSchema`/`structuredContent`, return structured `isError` responses for missing configs and invalid paths, and add optional `cwd` support to `generateInstructions` so config discovery respects `projectRoot`.
  
  Preserve the published `@typescript-eslint/utils` peer minimum of 8.72.2. The development dependency remains unchanged.

### Patch Changes

- Updated dependencies [49ed4f5]
  - eslint-plugin-llm-core@0.38.0

## 0.32.1

### Patch Changes

- Updated dependencies [5cfba30]
  - eslint-plugin-llm-core@0.37.8

## 0.32.0

### Minor Changes

- d03bfd5: Improve file-aware lint guidance: distinguish uncovered files, preserve
  per-file rule instructions, add exact file-scoped instruction lookup, and
  expose bounded advisory ESLint suggestions on request.

## 0.31.0

### Minor Changes

- 3b87cb8: `lint_file` now returns at most 100 violations per call so a large directory cannot produce an unbounded result. `violationCount` is the total found, the new `omittedViolationCount` field says how many were left out, and per-rule counts still cover every violation. When violations are omitted, a text block tells the caller to fix what is shown and lint again, or to narrow the path.

## 0.30.0

### Minor Changes

- 1ac65e2: `lint_file` results now name the file of each violation and send repeated text once. Each violation carries `filePath`, its location and the first paragraph of the rule message; the why/how-to-fix text moves to a shared `guidance` table referenced by `guidanceId`, and each rule's violation count and instruction move to `rules`. The first text block is the whole result as compact JSON rather than a violations array. The tool now declares an output schema and read-only annotations, and the no-config and over-the-file-cap responses are returned as error results.

## 0.29.17

### Patch Changes

- 11803cb: `lint_file` no longer returns an empty result for a file it could not lint. Files with a parse error, and files ESLint ignores or has no configuration for, are now listed in `unlintedFiles` with the reason; when nothing was linted the tool returns an error instead of `[]`.

## 0.29.16

### Patch Changes

- Updated dependencies [f219e26]
  - eslint-plugin-llm-core@0.37.7

## 0.29.15

### Patch Changes

- Updated dependencies [d5573cb]
  - eslint-plugin-llm-core@0.37.6

## 0.29.14

### Patch Changes

- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
  - eslint-plugin-llm-core@0.37.5

## 0.29.13

### Patch Changes

- Updated dependencies [7805b59]
  - eslint-plugin-llm-core@0.37.4

## 0.29.12

### Patch Changes

- Updated dependencies [060ba31]
  - eslint-plugin-llm-core@0.37.3

## 0.29.11

### Patch Changes

- Updated dependencies [38f26c0]
- Updated dependencies [38f26c0]
  - eslint-plugin-llm-core@0.37.2

## 0.29.10

### Patch Changes

- Updated dependencies [192635f]
  - eslint-plugin-llm-core@0.37.1

## 0.29.9

### Patch Changes

- Updated dependencies [9fd29dd]
- Updated dependencies [2a8c304]
- Updated dependencies [36d529e]
- Updated dependencies [34251a1]
- Updated dependencies [7e2f600]
- Updated dependencies [8e2fbf7]
- Updated dependencies [a76ebc7]
  - eslint-plugin-llm-core@0.37.0

## 0.29.8

### Patch Changes

- b42bb1e: Update typescript-eslint dependencies and the plugin utils peer minimum to 8.69.0.
- 9ce04d7: Update the ESLint runtime dependency to 10.10.0.
- Updated dependencies [b42bb1e]
  - eslint-plugin-llm-core@0.36.2

## 0.29.7

### Patch Changes

- bce1d45: Update the TypeScript ESLint utilities peer dependency and MCP parser dependency to 8.68.0.
- 1a58c4d: Update the runtime ESLint dependency to 10.9.1.
- 2cf1569: Update Zod to 4.5.4 for MCP tool schema validation.
- Updated dependencies [bce1d45]
  - eslint-plugin-llm-core@0.36.1

## 0.29.6

### Patch Changes

- 9cfd5d1: Bump `@typescript-eslint/parser` dependency from `^8.66.0` to `^8.67.0` (Dependabot).

## 0.29.5

### Patch Changes

- Updated dependencies [a5f621f]
  - eslint-plugin-llm-core@0.36.0

## 0.29.4

### Patch Changes

- 6f053d8: Build and test the MCP server against the local workspace copy of `eslint-plugin-llm-core`.
- Updated dependencies [6747353]
  - eslint-plugin-llm-core@0.35.1

## 0.29.3

### Patch Changes

- Updated dependencies [f12ba49]
  - eslint-plugin-llm-core@0.35.0

## 0.29.2

### Patch Changes

- Updated dependencies [3042105]
  - eslint-plugin-llm-core@0.34.0

## 0.29.1

### Patch Changes

- Updated dependencies [57ebbed]
  - eslint-plugin-llm-core@0.33.0

## 0.29.0

### Minor Changes

- 54c3202: Add the `no-dynamic-code-execution` rule to catch `eval`, `Function` constructors, and string-based timers with LLM-oriented remediation guidance.

### Patch Changes

- Updated dependencies [54c3202]
  - eslint-plugin-llm-core@0.32.0

## 0.28.0

### Minor Changes

- b9272e1: Add `no-weak-randomness-for-secrets` to catch predictable token, session, reset-code, nonce, salt, API-key, and credential generation.

### Patch Changes

- Updated dependencies [b9272e1]
  - eslint-plugin-llm-core@0.31.0

## 0.27.4

### Patch Changes

- Updated dependencies [f5744b3]
  - eslint-plugin-llm-core@0.30.0

## 0.27.3

### Patch Changes

- Updated dependencies [6089e32]
  - eslint-plugin-llm-core@0.29.0

## 0.27.2

### Patch Changes

- Updated dependencies [87c1131]
  - eslint-plugin-llm-core@0.28.0

## 0.27.1

### Patch Changes

- 5e1069f: Include full violation details in MCP lint_file `structuredContent` so clients
  that prefer structured responses over text content see the individual
  what/why/how-to-fix messages alongside the violation count.

## 0.27.0

### Minor Changes

- 969fb47: Add opt-in MCP server zero-config fallback mode via `LLM_CORE_MCP_ENABLE_FALLBACK=1`, with explicit project-config versus fallback source labeling.

### Patch Changes

- Updated dependencies [969fb47]
  - eslint-plugin-llm-core@0.27.0

## 0.26.0

### Minor Changes

- [#200](https://github.com/pertrai1/eslint-plugin-llm-core/pull/200) [`30be45d`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/30be45df92999c9381df98cc607208e2cb55706b) Thanks [@devin-ai-integration](https://github.com/apps/devin-ai-integration)! - Add the `no-async-promise-executor` rule.

### Patch Changes

- Updated dependencies [[`30be45d`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/30be45df92999c9381df98cc607208e2cb55706b)]:
  - eslint-plugin-llm-core@0.26.0

## 0.25.2

### Patch Changes

- [#194](https://github.com/pertrai1/eslint-plugin-llm-core/pull/194) [`2214c3b`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/2214c3b1f3f680283895c93a5a85d27a6e64ce4d) Thanks [@pertrai1](https://github.com/pertrai1)! - Add MCP package repository metadata required for npm provenance validation.

- Updated dependencies [[`2214c3b`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/2214c3b1f3f680283895c93a5a85d27a6e64ce4d)]:
  - eslint-plugin-llm-core@0.25.2

## 0.25.1

### Patch Changes

- [#192](https://github.com/pertrai1/eslint-plugin-llm-core/pull/192) [`497bc6e`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/497bc6e03ca725cf034272092cf768189ab67ea5) Thanks [@pertrai1](https://github.com/pertrai1)! - Fix MCP package publishing metadata and configure the release workflow to provide npm authentication for package publishing.

- Updated dependencies [[`497bc6e`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/497bc6e03ca725cf034272092cf768189ab67ea5)]:
  - eslint-plugin-llm-core@0.25.1

## 0.25.0

### Minor Changes

- [#190](https://github.com/pertrai1/eslint-plugin-llm-core/pull/190) [`0059efb`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/0059efb8f97fbab7734cafdf85bf92014c49f9e2) Thanks [@pertrai1](https://github.com/pertrai1)! - Finalize MCP server wiring, package documentation, bin setup guidance, and
  lockstep release metadata.

### Patch Changes

- Updated dependencies [[`0059efb`](https://github.com/pertrai1/eslint-plugin-llm-core/commit/0059efb8f97fbab7734cafdf85bf92014c49f9e2)]:
  - eslint-plugin-llm-core@0.25.0
