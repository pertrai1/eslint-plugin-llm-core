# `get_active_instructions`: sandbox `configPath`, declare schema & annotations, handle errors

## Proposal and scope

`get_active_instructions` currently forwards its optional `configPath` argument directly to `generateInstructions({ configPath })` → `new ESLint({ overrideConfigFile: configPath })` with no path boundary check. Because ESLint flat configs are executable JavaScript modules, a relative traversal (`../`), absolute path, or symlink pointing outside the project root causes the MCP server to load and execute arbitrary code outside the workspace.

In addition, `get_active_instructions`:

- Ignores `projectRoot` and implicitly relies on `process.cwd()` for ESLint config discovery.
- Declares no read-only tool `annotations` and no `outputSchema` / `structuredContent` (unlike `lint_file`).
- Lets missing-config and invalid-path failures throw uncaught errors instead of returning actionable `isError: true` tool results.

Scope budget:

- `packages/eslint-plugin/src/instructions/types.ts`, `packages/eslint-plugin/src/generate-instructions.ts`, `packages/eslint-plugin/src/instructions/config-resolver.ts`, and `packages/eslint-plugin/tests/instructions/config-resolver.test.ts` — add optional `cwd?: string` to `GenerateInstructionsOptions` / `resolveActiveRules` (backwards-compatible; omitted when unspecified).
- `packages/mcp-server/src/tools/get-active-instructions.ts`, `packages/mcp-server/tests/helpers/make-test-server.ts`, `packages/mcp-server/tests/get-active-instructions.test.ts`, `packages/mcp-server/README.md`.
- This spec and changeset entries for `eslint-plugin-llm-core` and `eslint-plugin-llm-core-mcp`.

Do not modify `lint_file`, resources, or unrelated plugin rules.

## Requirements and scenarios

### Requirement 1: `generateInstructions` accepts optional `cwd`

`GenerateInstructionsOptions` SHALL accept an optional `cwd?: string`. When omitted, `resolveActiveRules` SHALL preserve its existing behavior (`new ESLint({})` / `new ESLint({ overrideConfigFile })` and `process.cwd()`). When provided, `resolveActiveRules` SHALL pass `cwd` to `new ESLint(...)` and resolve virtual probe files under `cwd`.

#### Scenario: `cwd` provided

- **GIVEN** a project directory containing an ESLint flat config with `llm-core` rules
- **WHEN** `generateInstructions({ cwd })` is called from a different working directory
- **THEN** ESLint discovers and evaluates the config using `cwd`, not `process.cwd()`.

### Requirement 2: `get_active_instructions` sandboxes `configPath` to `projectRoot`

`registerGetActiveInstructions(server, options?)` SHALL accept `{ projectRoot?: string }` (defaulting to `path.resolve(process.cwd())`). When `configPath` is provided:

1. `configPath` MUST be a non-empty string after trimming (`z.string().trim().min(1).optional()`).
2. The resolved path MUST lie within `projectRoot`.
3. The path MUST exist and be a regular file (not missing, not a directory).
4. Its canonical `realpath` MUST lie within the canonical `realpath` of `projectRoot` (blocking symlinks escaping the workspace; fail closed if `realpath` fails).
5. On any violation, the tool SHALL return `{ isError: true }` with an actionable error message and SHALL NOT invoke ESLint or execute the target file.

#### Scenario: Relative or absolute escape

- **GIVEN** an executable JS file outside `projectRoot`
- **WHEN** `get_active_instructions` is called with a relative traversal (`../outside.mjs`) or absolute path to that file
- **THEN** the tool returns `isError: true` stating it resolves outside the project root, and the file is never executed.

#### Scenario: Symlink escape

- **GIVEN** a symlink inside `projectRoot` pointing to an executable JS file outside `projectRoot`
- **WHEN** `get_active_instructions` is called with that symlink path
- **THEN** the tool returns `isError: true` stating it resolves outside the project root, and the target file is never executed.

#### Scenario: Missing file or directory

- **GIVEN** a `configPath` inside `projectRoot` that does not exist or points to a directory
- **WHEN** `get_active_instructions` is called
- **THEN** the tool returns `isError: true` explaining that the config file was not found or is not a file.

#### Scenario: Valid config inside `projectRoot`

- **GIVEN** a valid ESLint flat config file inside `projectRoot`
- **WHEN** `get_active_instructions` is called with its relative or absolute path
- **THEN** the tool loads that config within `projectRoot` and returns the generated guidelines and scope counts.

### Requirement 3: Tool metadata, output schema, and error handling

- `get_active_instructions` SHALL declare read-only `annotations` (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`).
- `get_active_instructions` SHALL declare an `outputSchema` with `{ content: string, scopeCounts: { allFilesRules, javascriptRules, typescriptRules } }` and return matching `structuredContent` on success, while preserving existing `content[0].text` and `_meta.scopeCounts` for backwards compatibility.
- When no ESLint config is discoverable in `projectRoot` (with `configPath` omitted), the tool SHALL return `{ isError: true }` with actionable setup instructions rather than throwing an uncaught error.

## Compatibility

Backwards-compatible for existing callers of `generateInstructions` and `get_active_instructions` (`content[0].text` and `_meta.scopeCounts` are unchanged; `structuredContent`, `outputSchema`, `annotations`, `cwd`, and `projectRoot` are additive; only out-of-root/invalid `configPath` calls are newly rejected).
