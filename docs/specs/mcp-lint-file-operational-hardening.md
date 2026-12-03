# `lint_file`: operational and contract hardening

## Proposal and scope

Four operational and contract gaps remain in `lint_file` after #463 and #471:

1. **Per-call cold start**: `lint_file` instantiates a fresh `ESLint` instance on every invocation, discarding loaded flat configs, parsers, and TypeScript `projectService` state between consecutive edit → re-lint turns.
2. **Dropped violation end spans**: `FlatLintMessage`, `LintViolation`, and `outputSchema` omit ESLint's `endLine` and `endColumn`, forcing callers to guess node extents when applying fixes.
3. **Input and error-handling edge cases**:
   - Empty or whitespace-only `path` (`""`, `"   "`) resolves to `projectRoot` and scans the workspace root instead of returning an error.
   - `isWithinRoot` uses `!relative.startsWith("..")`, falsely rejecting valid in-root names starting with two dots (e.g. `..configs/foo.ts`).
   - Missing/nonexistent target paths and non-config ESLint runtime/config errors fall through to raw uncaught `throw error` instead of actionable `isError: true` responses.

Scope budget:

- `packages/mcp-server/src/tools/lint-file.ts`
- `packages/mcp-server/tests/lint-file.test.ts`
- `packages/mcp-server/README.md`
- This specification and a `minor` changeset for `eslint-plugin-llm-core-mcp` (`endLine`/`endColumn` extend the declared `outputSchema`).

Do not modify `get_active_instructions`, resources, or `packages/eslint-plugin`.

## Requirements and scenarios

### Requirement 1: Violation end spans (`endLine` / `endColumn`)

`lint_file` SHALL include optional integer fields `endLine` and `endColumn` on each violation in `structuredContent.violations` (and declare them in `outputSchema`) whenever ESLint provides them on the lint message.

#### Scenario: Violation with end span

- **GIVEN** a file triggering an `llm-core/*` violation with ESLint `endLine` and `endColumn`
- **WHEN** `lint_file` runs on that file
- **THEN** the returned violation includes `endLine` and `endColumn` matching ESLint's reported end span.

### Requirement 2: Strict path validation and structured error responses

1. If `path` is empty or whitespace-only (`path.trim().length === 0`), `lint_file` SHALL return `isError: true` with an actionable message and SHALL NOT scan `projectRoot`.
2. `isWithinRoot` SHALL reject only the parent directory (`relative === ".."`) or paths beginning with a parent-directory segment (`..${path.sep}`), plus absolute relative paths — allowing valid in-root names beginning with two dots (e.g. `..configs/file.ts`).
3. If the target path does not exist within `projectRoot` (`stat` fails), `lint_file` SHALL return `isError: true` stating the path was not found, before invoking ESLint.
4. If ESLint throws a non-config runtime or config-load error (in either project-config or fallback mode), `lint_file` SHALL return `isError: true` with an actionable error message instead of throwing an uncaught exception.

### Requirement 3: ESLint instance reuse with config-change invalidation

`registerLintFile` SHALL reuse a cached `FlatESLintInstance` across calls within the same server registration while preserving correctness when files or configs change:

1. **Source edits**: Reusing the cached instance SHALL pick up edits to target source files on disk on subsequent `lint_file` calls.
2. **Config changes**: Before reusing a cached project-config instance, `lint_file` SHALL compute a config signature from the nearest discoverable flat config file (`eslint.config.{js,mjs,cjs,ts,mts,cts}` walking upward from `projectRoot`: canonical path, `mtimeMs`, `size`) plus `projectRoot/tsconfig.json` (`mtimeMs`, `size`) if present. When the signature changes (config created, edited, or deleted), the cached instance SHALL be replaced with a fresh `ESLint` instance.
3. **Failure recovery**: If a cached instance throws during `lintFiles`, the cache entry SHALL be cleared so subsequent calls recover after the underlying config/file error is fixed.
4. **Fallback reuse**: The static in-memory fallback `ESLint` instance SHALL be reused across fallback calls.

## Compatibility

Additive and backwards-compatible for valid callers: `endLine` and `endColumn` are optional fields on violation objects in `outputSchema`. Empty/missing paths and broken ESLint configs now return structured `isError: true` tool results instead of silently scanning `projectRoot` or throwing uncaught errors.
