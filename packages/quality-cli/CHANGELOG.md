# llm-core-quality

## 0.1.17

### Patch Changes

- 577ceeb: Align the declared Node engine range with the documented ESLint 10 runtime requirements (Node 20.19+ on 20.x, Node 22.13+ on 22.x, or Node 24 and later). Fresh strict installs failed at Node 20.19.0 and 22.13.0 due to transitive dependency requirements; this change does not resolve those failures (see [#489](https://github.com/pertrai1/eslint-plugin-llm-core/issues/489)).

## 0.1.16

### Patch Changes

- Updated dependencies [49ed4f5]
  - eslint-plugin-llm-core@0.38.0

## 0.1.15

### Patch Changes

- Updated dependencies [5cfba30]
  - eslint-plugin-llm-core@0.37.8

## 0.1.14

### Patch Changes

- Updated dependencies [f219e26]
  - eslint-plugin-llm-core@0.37.7

## 0.1.13

### Patch Changes

- Updated dependencies [d5573cb]
  - eslint-plugin-llm-core@0.37.6

## 0.1.12

### Patch Changes

- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
- Updated dependencies [0d70885]
  - eslint-plugin-llm-core@0.37.5

## 0.1.11

### Patch Changes

- Updated dependencies [7805b59]
  - eslint-plugin-llm-core@0.37.4

## 0.1.10

### Patch Changes

- Updated dependencies [060ba31]
  - eslint-plugin-llm-core@0.37.3

## 0.1.9

### Patch Changes

- Updated dependencies [38f26c0]
- Updated dependencies [38f26c0]
  - eslint-plugin-llm-core@0.37.2

## 0.1.8

### Patch Changes

- Updated dependencies [192635f]
  - eslint-plugin-llm-core@0.37.1

## 0.1.7

### Patch Changes

- Updated dependencies [9fd29dd]
- Updated dependencies [2a8c304]
- Updated dependencies [36d529e]
- Updated dependencies [34251a1]
- Updated dependencies [7e2f600]
- Updated dependencies [8e2fbf7]
- Updated dependencies [a76ebc7]
  - eslint-plugin-llm-core@0.37.0

## 0.1.6

### Patch Changes

- c549a8a: Update Knip to 6.35.1 for quality scans.

## 0.1.5

### Patch Changes

- 4b985dc: Update the Knip runtime dependency to 6.34.0.
- 9ce04d7: Update the ESLint runtime dependency to 10.10.0.
- Updated dependencies [b42bb1e]
  - eslint-plugin-llm-core@0.36.2

## 0.1.4

### Patch Changes

- 1a58c4d: Update the runtime ESLint dependency to 10.9.1.
- 22b292f: Update the runtime Knip dependency to 6.33.0.
- Updated dependencies [bce1d45]
  - eslint-plugin-llm-core@0.36.1

## 0.1.3

### Patch Changes

- Updated dependencies [a5f621f]
  - eslint-plugin-llm-core@0.36.0

## 0.1.2

### Patch Changes

- bd05468: Improve quality scan output and Knip execution defaults.

  - Hide verbose `llm-core/*` rule details in compact text output while preserving rule IDs and locations.
  - Show actionable Knip finding messages by category, such as unused files and dependencies.
  - Run Knip with `--cache` by default and add an optional `--production` flag for production-only Knip scans.

## 0.1.1

### Patch Changes

- c05f240: Improve terminal output with grouped findings, severity summaries, color controls, compact JSON/SARIF modes, and README documentation.

## 0.1.0

### Minor Changes

- d7148a2: Add the initial quality CLI package skeleton with `scan`, JSON/SARIF reporting, and CI command scaffolding for ESLint and Knip.
