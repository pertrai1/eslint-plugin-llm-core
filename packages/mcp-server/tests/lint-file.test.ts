import { describe, it, expect, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  makeTestServer,
  type MakeTestServerOptions,
} from "./helpers/make-test-server.js";
import {
  createCachedESLintLoader,
  splitRuleMessage,
} from "../src/tools/lint-file.js";

/**
 * Integration tests for the lint_file tool (Task 3).
 * Drives the tool over an in-memory transport per Assumption A2.
 *
 * Fixture: tests/fixtures/project-with-config/
 *   eslint.config.js  — flat config: llm-core/no-empty-catch + core no-debugger
 *   src/bad.ts        — violates no-empty-catch and no-debugger
 */

interface LintViolation {
  filePath: string;
  ruleId: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  severity: number;
  message: string;
  guidanceId?: string;
  instructionId?: string;
  suggestions?: Array<{
    desc: string;
    fix: { range: [number, number]; text: string };
  }>;
  omittedSuggestionCount?: number;
}

interface LintReport {
  source: "project-config" | "fallback";
  violationCount: number;
  violations: LintViolation[];
  rules: Record<string, { count: number; instruction?: string }>;
  guidance: Record<string, string>;
  instructions?: Record<string, string>;
  coveredFileCount: number;
  uncoveredFileCount: number;
  omittedViolationCount: number;
  unlintedFileCount: number;
  unlintedFiles: unknown[];
}

interface LintToolResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: LintReport;
}

const PROJECT_WITH_CONFIG = fileURLToPath(
  new URL("./fixtures/project-with-config/", import.meta.url),
);
const BAD_FILE = fileURLToPath(
  new URL("./fixtures/project-with-config/src/bad.ts", import.meta.url),
);
const CONFIGURABLE_DEFAULT_FILE = fileURLToPath(
  new URL(
    "./fixtures/project-with-config/configurable/default/fn.ts",
    import.meta.url,
  ),
);
const CONFIGURABLE_EXPLICIT_FILE = fileURLToPath(
  new URL(
    "./fixtures/project-with-config/configurable/explicit/fn.ts",
    import.meta.url,
  ),
);
const SRC_DIR = fileURLToPath(
  new URL("./fixtures/project-with-config/src", import.meta.url),
);
const PRECEDENCE_FILE = fileURLToPath(
  new URL(
    "./fixtures/project-with-config/precedence/empty-catch.ts",
    import.meta.url,
  ),
);

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  clients.length = 0;
});

async function connectClient(options?: MakeTestServerOptions): Promise<Client> {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  clients.push(client);

  const server = await makeTestServer(options);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

function readReport(result: unknown): LintReport {
  const report = (result as LintToolResult).structuredContent;
  if (!report) {
    throw new Error("lint_file returned no structuredContent");
  }
  return report;
}

function readViolations(result: unknown): LintViolation[] {
  return readReport(result).violations;
}

describe("lint_file tool", () => {
  it("returns a violation for no-empty-catch with instruction attached", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = await client.callTool({
      name: "lint_file",
      arguments: { path: BAD_FILE },
    });

    expect(result.isError).toBeFalsy();
    const violations = readViolations(result as LintToolResult);

    expect(Array.isArray(violations)).toBe(true);
    const violation = violations.find(
      (v) => v.ruleId === "llm-core/no-empty-catch",
    );
    expect(violation).toBeDefined();
    expect(violation?.line).toBeGreaterThan(0);
    expect(violation?.column).toBeGreaterThan(0);
    expect(violation?.severity).toBe(2);
    expect(typeof violation?.message).toBe("string");
    expect(violation?.message.length).toBeGreaterThan(0);
    const report = readReport(result);
    expect(report).toMatchObject({
      source: "project-config",
      violationCount: violations.length,
    });
    // The rule's instruction is sent once, in the rules table.
    expect(report.rules["llm-core/no-empty-catch"]).toEqual({
      count: 1,
      instruction:
        "Never leave catch blocks empty — handle, rethrow, or log the error",
    });
  });

  it("excludes non-llm-core diagnostics (e.g. no-debugger) from results", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = await client.callTool({
      name: "lint_file",
      arguments: { path: BAD_FILE },
    });

    const violations = readViolations(result);

    // The fixture also trips core no-debugger; it must not appear in results,
    // and every returned violation must be an llm-core/ rule.
    expect(violations.some((v) => v.ruleId === "no-debugger")).toBe(false);
    expect(violations.length).toBeGreaterThan(0);
    for (const v of violations) {
      expect(v.ruleId.startsWith("llm-core/")).toBe(true);
    }
  });
});

describe("lint_file option-template interpolation", () => {
  function findInstruction(
    result: unknown,
    ruleId: string,
  ): string | undefined {
    return readReport(result).rules[ruleId]?.instruction;
  }

  it("interpolates explicit option values into the optionTemplate", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = await client.callTool({
      name: "lint_file",
      arguments: { path: CONFIGURABLE_EXPLICIT_FILE },
    });

    const instruction = findInstruction(result, "llm-core/max-params");

    // max-params optionTemplate interpolated with the configured { max: 1,
    // maxConstructor: 1 }; no literal {placeholder} tokens may remain.
    expect(instruction).toBe(
      "Limit function parameters to 1 (constructors: 1) — use object parameter patterns",
    );
    expect(instruction).not.toMatch(/\{[a-zA-Z]+\}/);
  });

  it("interpolates the rule's default options when none are configured", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = await client.callTool({
      name: "lint_file",
      arguments: { path: CONFIGURABLE_DEFAULT_FILE },
    });

    const instruction = findInstruction(result, "llm-core/max-params");

    // No options configured: defaults { max: 2, maxConstructor: 5 } must be
    // merged in and interpolated, with no {placeholder} leaks.
    expect(instruction).toBe(
      "Limit function parameters to 2 (constructors: 5) — use object parameter patterns",
    );
    expect(instruction).not.toMatch(/\{[a-zA-Z]+\}/);
  });
});

describe("lint_file with no discoverable ESLint config", () => {
  it("returns an actionable install/configure message, not an empty array", async () => {
    // A temp dir outside the repo so ESLint's upward search finds no config.
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-noconfig-"));
    try {
      const target = path.join(dir, "foo.ts");
      await writeFile(target, "export const x = 1;\n");

      const client = await connectClient({ projectRoot: dir });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };

      const text = result.content[0].text;
      // Must be an actionable message, not a JSON violations array.
      expect(() => JSON.parse(text)).toThrow();
      expect(text).toContain("eslint-plugin-llm-core");
      expect(text.toLowerCase()).toMatch(/install/);
      expect(text.toLowerCase()).toMatch(/configure|config/);
      // The requested lint did not happen, so it is a tool error result.
      expect(result.isError).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("runs fallback linting when fallback mode is enabled", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-fallback-"));
    try {
      const target = path.join(dir, "foo.ts");
      await writeFile(
        target,
        [
          "try {",
          '  throw new Error("boom");',
          "} catch (error) {",
          "}",
          "",
        ].join("\n"),
      );

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as LintToolResult;

      const violations = readViolations(result);
      const violation = violations.find(
        (v) => v.ruleId === "llm-core/no-empty-catch",
      );

      expect(violation).toBeDefined();
      expect(result.structuredContent).toMatchObject({
        source: "fallback",
        violationCount: violations.length,
      });
      expect(
        result.structuredContent!.rules["llm-core/no-empty-catch"],
      ).toMatchObject({
        instruction:
          "Never leave catch blocks empty — handle, rethrow, or log the error",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("uses the project config instead of fallback when both are available", async () => {
    const client = await connectClient({
      projectRoot: PROJECT_WITH_CONFIG,
      fallbackEnabled: true,
    });

    const result = (await client.callTool({
      name: "lint_file",
      arguments: { path: PRECEDENCE_FILE },
    })) as LintToolResult;

    expect(readViolations(result)).toEqual([]);
    expect(result.structuredContent).toMatchObject({
      source: "project-config",
      violationCount: 0,
    });
    expect(result.structuredContent!.violations).toEqual([]);
  });

  it("parses TypeScript syntax in fallback mode", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-ts-"));
    try {
      const target = path.join(dir, "types.ts");
      await writeFile(target, "const values: Array<any> = [];\n");

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as LintToolResult;

      expect(readViolations(result)).toEqual([
        expect.objectContaining({
          ruleId: "llm-core/no-any-in-generic",
        }),
      ]);
      expect(result.structuredContent!.source).toBe("fallback");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("parses JSX syntax in fallback mode without parser errors", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-jsx-"));
    try {
      const target = path.join(dir, "component.jsx");
      await writeFile(
        target,
        [
          "function Greeting({ name }) {",
          "  return <div>Hello, {name}!</div>;",
          "}",
          "",
        ].join("\n"),
      );

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as LintToolResult;

      const violations = readViolations(result);
      // JSX must parse without fatal errors; violations are valid llm-core rules
      for (const v of violations) {
        expect(v.ruleId.startsWith("llm-core/")).toBe(true);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not create config or cache files when fallback mode runs", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-readonly-"));
    try {
      const target = path.join(dir, "foo.ts");
      await writeFile(target, "try {} catch (error) {}\n");

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      const before = await readdir(dir);
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as LintToolResult;
      const after = await readdir(dir);

      expect(before).toEqual(["foo.ts"]);
      expect(readViolations(result)).toHaveLength(1);
      expect(result.structuredContent!.source).toBe("fallback");
      expect(after).toEqual(["foo.ts"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

interface UnlintedFile {
  filePath: string;
  reason: "parse-error" | "ignored";
  message: string;
  line?: number;
  column?: number;
}

interface UnlintedToolResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
  structuredContent?: {
    violationCount?: number;
    unlintedFileCount?: number;
    unlintedFiles?: UnlintedFile[];
  };
}

describe("lint_file files that could not be linted", () => {
  async function lintInTempProject(
    files: Record<string, string>,
    target: string,
  ): Promise<UnlintedToolResult> {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-unlinted-"));
    try {
      for (const [relativePath, contents] of Object.entries(files)) {
        const filePath = path.join(dir, relativePath);
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, contents);
      }

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      return (await client.callTool({
        name: "lint_file",
        arguments: { path: target },
      })) as UnlintedToolResult;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("reports a parse error as an error instead of an empty result", async () => {
    const result = await lintInTempProject(
      { "broken.ts": "export function f( {\n" },
      "broken.ts",
    );

    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    expect(result.content[0].text).toMatch(
      /- broken\.ts:\d+:\d+ — parse error/,
    );
    expect(result.structuredContent).toMatchObject({
      violationCount: 0,
      unlintedFileCount: 1,
    });
    expect(result.structuredContent!.unlintedFiles).toEqual([
      {
        filePath: "broken.ts",
        reason: "parse-error",
        message: expect.stringMatching(/Parsing error/),
        line: expect.any(Number),
        column: expect.any(Number),
      },
    ]);
  });

  it("keeps violations and lists the unparseable file when a directory is partly lintable", async () => {
    const result = await lintInTempProject(
      {
        "src/broken.ts": "export function f( {\n",
        "src/empty-catch.ts": "try {} catch (error) {}\n",
      },
      "src",
    );

    expect(result.isError).toBeFalsy();
    expect(result.content).toHaveLength(2);
    const violations = (
      JSON.parse(result.content[0].text) as { violations: LintViolation[] }
    ).violations;
    expect(violations.map((v) => v.ruleId)).toContain(
      "llm-core/no-empty-catch",
    );
    expect(result.content[1].text).toContain(
      `- ${path.join("src", "broken.ts")}:`,
    );
    expect(result.structuredContent).toMatchObject({
      violationCount: violations.length,
      unlintedFileCount: 1,
      unlintedFiles: [
        { filePath: path.join("src", "broken.ts"), reason: "parse-error" },
      ],
    });
  });

  it("reports a file matched by an ignore pattern as not linted", async () => {
    const result = await lintInTempProject(
      { "dist/out.ts": "try {} catch (error) {}\n" },
      "dist/out.ts",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(path.join("dist", "out.ts"));
    expect(result.structuredContent!.unlintedFiles).toEqual([
      {
        filePath: path.join("dist", "out.ts"),
        reason: "ignored",
        message: expect.stringMatching(/^File ignored/),
      },
    ]);
  });

  it("does not list ignored descendants when the target is a directory", async () => {
    const result = await lintInTempProject(
      {
        "pkg/ok.ts": "export const ok = 1;\n",
        "pkg/dist/out.ts": "try {} catch (error) {}\n",
      },
      "pkg",
    );

    expect(result.isError).toBeFalsy();
    expect(result.content).toHaveLength(1);
    expect(result.structuredContent).toMatchObject({
      unlintedFileCount: 0,
      unlintedFiles: [],
    });
  });

  it("reports a file type no configuration matches as not linted", async () => {
    const result = await lintInTempProject(
      { "styles.css": "body {}\n" },
      "styles.css",
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent!.unlintedFiles).toEqual([
      {
        filePath: "styles.css",
        reason: "ignored",
        message: expect.stringMatching(/^File ignored/),
      },
    ]);
  });

  it("does not treat an unused disable directive as an unlinted file", async () => {
    const result = await lintInTempProject(
      { "unused-directive.js": "// eslint-disable-next-line no-debugger\n" },
      "unused-directive.js",
    );

    expect(result.isError).toBeFalsy();
    expect(result.content).toHaveLength(1);
    expect(
      Array.isArray(
        (JSON.parse(result.content[0].text) as { violations: unknown })
          .violations,
      ),
    ).toBe(true);
    expect(result.structuredContent).toMatchObject({
      unlintedFileCount: 0,
      unlintedFiles: [],
    });
  });
});

describe("lint_file path sandboxing", () => {
  async function callWithPath(targetPath: string) {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });
    return (await client.callTool({
      name: "lint_file",
      arguments: { path: targetPath },
    })) as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };
  }

  it("rejects a relative path that escapes the project root", async () => {
    const result = await callWithPath("../../../../package.json");

    expect(result.isError).toBe(true);
    expect(result.content[0].text.toLowerCase()).toContain("project root");
  });

  it("rejects an absolute path outside the project root", async () => {
    const result = await callWithPath("/etc/hosts");

    expect(result.isError).toBe(true);
    expect(result.content[0].text.toLowerCase()).toContain("project root");
  });

  it("rejects an absolute path outside the project root before fallback can run", async () => {
    const client = await connectClient({
      projectRoot: PROJECT_WITH_CONFIG,
      fallbackEnabled: true,
    });
    const result = (await client.callTool({
      name: "lint_file",
      arguments: { path: "/etc/hosts" },
    })) as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };

    expect(result.isError).toBe(true);
    expect(result.content[0].text.toLowerCase()).toContain("project root");
  });

  it("rejects a symlink inside the project root that resolves outside it", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-root-"));
    const outsideRoot = await mkdtemp(
      path.join(tmpdir(), "llmcore-mcp-outside-"),
    );

    try {
      const outsideFile = path.join(outsideRoot, "outside.ts");
      const linkPath = path.join(projectRoot, "outside-link.ts");
      await writeFile(outsideFile, "export const outside = true;\n");
      await symlink(outsideFile, linkPath);

      const client = await connectClient({ projectRoot });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: "outside-link.ts" },
      })) as {
        isError?: boolean;
        content: Array<{ type: string; text: string }>;
      };

      expect(result.isError).toBe(true);
      expect(result.content[0].text.toLowerCase()).toContain("project root");
    } finally {
      await rm(projectRoot, { recursive: true, force: true });
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });
});

describe("lint_file directory file-count guard", () => {
  it("lints a directory that is within the file cap", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = await client.callTool({
      name: "lint_file",
      arguments: { path: SRC_DIR },
    });

    const violations = readViolations(result);
    // src/ is well under the default cap, so it lints normally.
    expect(violations.some((v) => v.ruleId === "llm-core/no-empty-catch")).toBe(
      true,
    );
  });

  it("warns instead of linting when a directory exceeds the configurable cap", async () => {
    const client = await connectClient({
      projectRoot: PROJECT_WITH_CONFIG,
      maxFiles: 1,
    });

    const result = (await client.callTool({
      name: "lint_file",
      arguments: { path: PROJECT_WITH_CONFIG },
    })) as {
      isError?: boolean;
      content: Array<{ type: string; text: string }>;
    };

    const text = result.content[0].text;
    // A warning string, not a JSON violations array.
    expect(() => JSON.parse(text)).toThrow();
    expect(text.toLowerCase()).toContain("narrow");
    expect(text).toContain("1");
    // The requested lint did not happen, so it is a tool error result.
    expect(result.isError).toBe(true);
  });
});

describe("lint_file registration", () => {
  it("is exposed as a tool with a required string `path` input", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "lint_file");

    expect(tool).toBeDefined();
    const schema = tool?.inputSchema as {
      properties?: Record<string, { type?: string }>;
      required?: string[];
    };
    expect(schema?.properties?.path?.type).toBe("string");
    expect(schema?.properties?.includeSuggestions?.type).toBe("boolean");
    expect(schema?.required).not.toContain("includeSuggestions");
    expect(schema?.required).toContain("path");
  });

  it("declares itself read-only and publishes its output schema", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "lint_file");

    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    const outputSchema = tool?.outputSchema as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(Object.keys(outputSchema?.properties ?? {}).sort()).toEqual([
      "coveredFileCount",
      "guidance",
      "instructions",
      "omittedViolationCount",
      "rules",
      "source",
      "uncoveredFileCount",
      "unlintedFileCount",
      "unlintedFiles",
      "violationCount",
      "violations",
    ]);
  });
});

describe("lint_file result shape", () => {
  const EMPTY_CATCH = "try {\n  g();\n} catch (error) {}\n";

  async function lintTempProject(
    files: Record<string, string>,
    target: string,
    options: { maxViolations?: number; includeSuggestions?: boolean } = {},
  ): Promise<LintToolResult> {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-shape-"));
    try {
      for (const [relativePath, contents] of Object.entries(files)) {
        const filePath = path.join(dir, relativePath);
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, contents);
      }

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
        maxViolations: options.maxViolations,
      });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: {
          path: target,
          ...(options.includeSuggestions === undefined
            ? {}
            : { includeSuggestions: options.includeSuggestions }),
        },
      })) as LintToolResult;
      for (const [relativePath, contents] of Object.entries(files)) {
        expect(await readFile(path.join(dir, relativePath), "utf8")).toBe(
          contents,
        );
      }
      return result;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  function emptyCatches(report: LintReport): LintViolation[] {
    return report.violations.filter(
      (v) => v.ruleId === "llm-core/no-empty-catch",
    );
  }

  it("names the file of each violation relative to the project root", async () => {
    const report = readReport(
      await lintTempProject(
        { "src/one.js": EMPTY_CATCH, "src/nested/two.js": EMPTY_CATCH },
        "src",
      ),
    );

    expect(
      emptyCatches(report)
        .map((v) => v.filePath)
        .sort(),
    ).toEqual([
      path.join("src", "nested", "two.js"),
      path.join("src", "one.js"),
    ]);
  });

  it("sends a rule's why/how text once when violations share it", async () => {
    const report = readReport(
      await lintTempProject(
        { "src/one.js": EMPTY_CATCH, "src/two.js": EMPTY_CATCH },
        "src",
      ),
    );
    const violations = emptyCatches(report);

    expect(violations).toHaveLength(2);
    expect(violations.map((v) => v.guidanceId)).toEqual([
      "llm-core/no-empty-catch#1",
      "llm-core/no-empty-catch#1",
    ]);
    expect(report.guidance["llm-core/no-empty-catch#1"]).toMatch(/^Why: /);
    expect(report.guidance["llm-core/no-empty-catch#1"]).toContain(
      "How to fix:",
    );
    // The per-violation message is only the first paragraph.
    for (const violation of violations) {
      expect(violation.message).not.toContain("\n\n");
      expect(violation.message).not.toContain("Why:");
    }
    expect(report.rules["llm-core/no-empty-catch"]).toMatchObject({ count: 2 });
  });

  it("keeps separate guidance entries when a rule's why/how text differs", async () => {
    const report = readReport(
      await lintTempProject(
        {
          "three.js": "function three(a, b, c) {\n  return a + b + c;\n}\n",
          "four.js":
            "function four(a, b, c, d) {\n  return a + b + c + d;\n}\n",
        },
        ".",
      ),
    );
    const violations = report.violations.filter(
      (v) => v.ruleId === "llm-core/max-params",
    );

    expect(violations).toHaveLength(2);
    const [first, second] = violations.map((v) => v.guidanceId as string);
    expect(new Set([first, second])).toEqual(
      new Set(["llm-core/max-params#1", "llm-core/max-params#2"]),
    );
    expect(report.guidance[first]).not.toBe(report.guidance[second]);
  });

  const pluginImport = `import plugin from ${JSON.stringify(
    new URL("../../eslint-plugin/dist/index.js", import.meta.url).href,
  )};`;
  const instructionsFor = (report: LintReport) =>
    report.violations.map((violation) =>
      violation.instructionId
        ? report.instructions?.[violation.instructionId]
        : report.rules[violation.ruleId]?.instruction,
    );

  const processorConfig =
    pluginImport +
    `
    const blocks = {
      preprocess: (text) => text.split("// next block\\n"),
      postprocess: (messages) => messages.flat(),
    };
    export default [
      {
        files: ["src/*.js"],
        plugins: { "llm-core": plugin },
        rules: { "llm-core/no-empty-catch": "error", "no-debugger": "error" },
      },
      { files: ["src/mixed.js"], processor: blocks },
    ];
  `;

  function processorProject(secondBlock: string): Record<string, string> {
    return {
      "eslint.config.mjs": processorConfig,
      "src/mixed.js": "function (\n// next block\n" + secondBlock,
      "src/clean.js": "const clean = 1;\n",
    };
  }

  it.each([
    ["src/mixed.js", 0, 100],
    ["src", 1, 100],
    ["src/mixed.js", 0, 0],
  ])(
    "preserves partly linted findings for %s with a cap of %s covered and %s violations",
    async (target, coveredFileCount, maxViolations) => {
      const result = await lintTempProject(
        processorProject("try {} catch (error) {}\n"),
        target,
        { maxViolations },
      );
      expect(result.isError).toBeFalsy();
      const report = readReport(result);
      expect(JSON.parse(result.content[0].text)).toEqual(report);
      expect(report).toMatchObject({
        coveredFileCount,
        uncoveredFileCount: 0,
        unlintedFileCount: 1,
        unlintedFiles: [
          {
            filePath: path.join("src", "mixed.js"),
            reason: "parse-error",
            partial: true,
          },
        ],
        violationCount: 1,
        omittedViolationCount: maxViolations === 0 ? 1 : 0,
        rules: { "llm-core/no-empty-catch": { count: 1 } },
      });
      if (maxViolations === 0) {
        expect(report.violations).toEqual([]);
      } else {
        expect(report.violations).toMatchObject([
          {
            filePath: path.join("src", "mixed.js"),
            ruleId: "llm-core/no-empty-catch",
          },
        ]);
      }
      expect(result.content.at(-1)?.text).toContain("partially linted");
      expect(result.content.at(-1)?.text).toContain("parse error");
    },
  );

  it("labels observable partial parsing even with no llm-core diagnostics", async () => {
    const result = await lintTempProject(
      processorProject("debugger;\n"),
      "src/mixed.js",
    );
    expect(result.isError).toBeFalsy();
    const report = readReport(result);
    expect(JSON.parse(result.content[0].text)).toEqual(report);
    expect(report).toMatchObject({
      violationCount: 0,
      violations: [],
      coveredFileCount: 0,
      uncoveredFileCount: 0,
      unlintedFileCount: 1,
      unlintedFiles: [{ reason: "parse-error", partial: true }],
    });
    expect(result.content.at(-1)?.text).toContain("partially linted");
  });

  it("does not infer coverage from a silent processor block", async () => {
    const result = await lintTempProject(
      processorProject("const clean = 1;\n"),
      "src/mixed.js",
    );
    expect(result.isError).toBe(true);
    const report = readReport(result);
    expect(report).toMatchObject({
      violationCount: 0,
      coveredFileCount: 0,
      uncoveredFileCount: 0,
      unlintedFileCount: 1,
      unlintedFiles: [{ reason: "parse-error" }],
    });
    expect(report.unlintedFiles[0]).not.toHaveProperty("partial");
    expect(result.content[0].text).toContain("No file was linted");
  });

  it("distinguishes covered, uncovered, and unlinted files without falling back", async () => {
    const files = {
      "eslint.config.mjs":
        pluginImport +
        `
        export default [
          { files: ["src/*.js"], rules: { "no-debugger": "error" } },
          {
            files: ["src/covered.js", "src/broken.js"],
            plugins: { "llm-core": plugin },
            rules: { "llm-core/no-empty-catch": "warn" },
          },
          {
            files: ["src/uncovered.js"],
            plugins: { "llm-core": plugin },
            rules: { "llm-core/no-empty-catch": "off" },
          },
        ];
      `,
      "src/covered.js": "const answer = 42;\n",
      "src/uncovered.js": "debugger;\n",
      "src/broken.js": "function (\n",
    };
    const covered = readReport(await lintTempProject(files, "src/covered.js"));
    expect(covered).toMatchObject({
      source: "project-config",
      violationCount: 0,
      coveredFileCount: 1,
      uncoveredFileCount: 0,
      unlintedFileCount: 0,
    });
    const uncovered = await lintTempProject(files, "src/uncovered.js");
    expect(uncovered.isError).toBeFalsy();
    expect(readReport(uncovered)).toMatchObject({
      source: "project-config",
      violationCount: 0,
      coveredFileCount: 0,
      uncoveredFileCount: 1,
      unlintedFileCount: 0,
    });
    expect(uncovered.content[1]?.text).toContain("no enabled llm-core rules");
    const mixed = await lintTempProject(files, "src");
    const expected = {
      violationCount: 0,
      coveredFileCount: 1,
      uncoveredFileCount: 1,
      unlintedFileCount: 1,
      unlintedFiles: [
        { filePath: path.join("src", "broken.js"), reason: "parse-error" },
      ],
    };
    expect(readReport(mixed)).toMatchObject(expected);
    expect(JSON.parse(mixed.content[0].text)).toMatchObject(expected);
  });

  it.each([
    [1, 2],
    [2, 1],
  ])(
    "resolves per-file instructions in the %s then %s file order",
    async (firstLimit, secondLimit) => {
      const sample = "function example(a, b, c) { return a + b + c; }\n";
      const files = {
        "eslint.config.mjs":
          pluginImport +
          `
          export default [
            {
              files: ["src/*.js"], plugins: { "llm-core": plugin },
              rules: { "llm-core/max-params": ["error", { max: ${secondLimit}, maxConstructor: 5 }] },
            },
            {
              files: ["src/a.js"],
              rules: { "llm-core/max-params": ["error", { max: ${firstLimit}, maxConstructor: 5 }] },
            },
          ];
        `,
        "src/a.js": sample,
        "src/b.js": sample,
        "src/c.js": sample,
      };
      const result = await lintTempProject(files, "src");
      const report = readReport(result);
      const expected = [firstLimit, secondLimit, secondLimit].map(
        (limit) =>
          `Limit function parameters to ${limit} (constructors: 5) — use object parameter patterns`,
      );
      expect(instructionsFor(report)).toEqual(expected);
      expect(
        instructionsFor(JSON.parse(result.content[0].text) as LintReport),
      ).toEqual(expected);
      expect(report.rules["llm-core/max-params"]?.count).toBe(3);
      expect(Object.values(report.instructions ?? {})).toEqual([expected[1]]);
      expect(report.violations[1].instructionId).toBe(
        report.violations[2].instructionId,
      );
      const capped = readReport(
        await lintTempProject(files, "src", { maxViolations: 1 }),
      );
      expect(capped).toMatchObject({
        violationCount: 3,
        omittedViolationCount: 2,
      });
      expect(capped.rules).toEqual(report.rules);
      expect(instructionsFor(capped)).toEqual([expected[0]]);
      expect(capped.instructions).toBeUndefined();
    },
  );

  it("returns exact advisory suggestions only when requested and never writes", async () => {
    const files = {
      "eslint.config.mjs":
        pluginImport +
        `
        export default [{
          files: ["*.js"],
          plugins: { "llm-core": plugin },
          rules: { "llm-core/no-redundant-logic": "error" },
        }];
      `,
      "input.js":
        'const enabled = 123 > 2;\nif (enabled === true) { console.log("enabled"); }\n',
    };
    const expected = [
      {
        desc: "Remove redundant boolean comparison",
        fix: { range: [29, 45], text: "enabled" },
      },
    ];
    const defaultResult = readReport(await lintTempProject(files, "input.js"));
    expect(defaultResult.violations[0].suggestions).toBeUndefined();
    const result = await lintTempProject(files, "input.js", {
      includeSuggestions: true,
    });
    expect(readReport(result).violations[0].suggestions).toEqual(expected);
    expect(
      (JSON.parse(result.content[0].text) as LintReport).violations[0]
        .suggestions,
    ).toEqual(expected);
  });

  it("bounds advisory suggestions and omits oversized edits whole", async () => {
    const files = {
      "eslint.config.mjs": `
        const testRule = {
          meta: { hasSuggestions: true, schema: [] },
          create(context) {
            return {
              ExpressionStatement(node) {
                context.report({
                  node,
                  message: "Test problem",
                  suggest: ["x".repeat(513), "one", "two", "three", "four"].map(
                    text => ({ desc: "Replace expression", fix: fixer => fixer.replaceText(node, text) }),
                  ),
                });
              },
            };
          },
        };
        export default [{
          files: ["*.js"],
          plugins: { "llm-core": { rules: { "test-suggestions": testRule } } },
          rules: { "llm-core/test-suggestions": "error" },
        }];
      `,
      "input.js": "start;\n".repeat(7),
    };
    const report = readReport(
      await lintTempProject(files, "input.js", { includeSuggestions: true }),
    );
    expect(
      report.violations[0].suggestions?.map(({ fix }) => fix.text),
    ).toEqual(["one", "two", "three"]);
    expect(report.violations[0].omittedSuggestionCount).toBe(2);
    expect(
      report.violations.flatMap((item) => item.suggestions ?? []),
    ).toHaveLength(20);
    expect(report.violations[6].omittedSuggestionCount).toBe(3);
  });

  it("returns the whole report as compact JSON in the first text block", async () => {
    const result = await lintTempProject({ "one.js": EMPTY_CATCH }, "one.js");

    expect(result.content).toHaveLength(1);
    expect(result.content[0].text).toBe(
      JSON.stringify(result.structuredContent),
    );
  });
});

describe("lint_file violation cap", () => {
  const EMPTY_CATCH = "try {\n  g();\n} catch (error) {}\n";
  const THREE_FILES = {
    "src/a.js": EMPTY_CATCH,
    "src/b.js": EMPTY_CATCH,
    "src/c.js": EMPTY_CATCH,
  };

  async function lintThreeFiles(
    options: MakeTestServerOptions,
  ): Promise<LintToolResult> {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-cap-"));
    try {
      await mkdir(path.join(dir, "src"));
      for (const [relativePath, contents] of Object.entries(THREE_FILES)) {
        await writeFile(path.join(dir, relativePath), contents);
      }

      const client = await connectClient({
        ...options,
        projectRoot: dir,
        fallbackEnabled: true,
      });
      return (await client.callTool({
        name: "lint_file",
        arguments: { path: "src" },
      })) as LintToolResult;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  it("returns only the first maxViolations violations and counts the rest", async () => {
    const uncapped = readReport(await lintThreeFiles({}));
    const total = uncapped.violationCount;
    expect(total).toBeGreaterThan(2);

    const result = await lintThreeFiles({ maxViolations: 2 });
    const report = readReport(result);

    expect(result.isError).toBeFalsy();
    expect(report.violations).toEqual(uncapped.violations.slice(0, 2));
    expect(report.violationCount).toBe(total);
    expect(report.omittedViolationCount).toBe(total - 2);
  });

  it("counts omitted violations per rule but keeps only cited guidance", async () => {
    const uncapped = readReport(await lintThreeFiles({}));
    const report = readReport(await lintThreeFiles({ maxViolations: 1 }));

    expect(report.rules).toEqual(uncapped.rules);
    expect(Object.keys(report.guidance)).toEqual(
      report.violations.flatMap((v) => (v.guidanceId ? [v.guidanceId] : [])),
    );
  });

  it("tells the caller how many violations are shown and what to do next", async () => {
    const result = await lintThreeFiles({ maxViolations: 2 });
    const report = readReport(result);

    expect(result.content).toHaveLength(2);
    expect(result.content[0].text).toBe(JSON.stringify(report));
    expect(result.content[1].text).toContain(
      `first 2 of ${report.violationCount} violations`,
    );
    expect(result.content[1].text.toLowerCase()).toContain("narrow");
  });

  it("omits nothing and adds no note when the result is within the cap", async () => {
    const result = await lintThreeFiles({});
    const report = readReport(result);

    expect(report.omittedViolationCount).toBe(0);
    expect(report.violations).toHaveLength(report.violationCount);
    expect(result.content).toHaveLength(1);
  });
});

describe("splitRuleMessage", () => {
  it("splits a message at its first blank line", () => {
    expect(splitRuleMessage("What.\n\nWhy: a\n\nHow to fix: b")).toEqual({
      message: "What.",
      guidance: "Why: a\n\nHow to fix: b",
    });
  });

  it("keeps a message without a blank line whole", () => {
    expect(splitRuleMessage("Only one paragraph.")).toEqual({
      message: "Only one paragraph.",
      guidance: undefined,
    });
  });
});

describe("lint_file operational and contract hardening", () => {
  const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../..",
  );
  const PLUGIN_DIST_URL = pathToFileURL(
    path.join(REPO_ROOT, "packages/eslint-plugin/dist/index.js"),
  ).href;

  it("includes endLine and endColumn spans on violations and declares them in outputSchema", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-spans-"));
    try {
      await writeFile(
        path.join(dir, "sample.ts"),
        "try {\n  run();\n} catch (error) {}\n",
      );

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });

      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === "lint_file");
      const violationProps = (
        tool?.outputSchema as {
          properties?: {
            violations?: { items?: { properties?: Record<string, unknown> } };
          };
        }
      )?.properties?.violations?.items?.properties;

      expect(violationProps?.endLine).toMatchObject({ type: "integer" });
      expect(violationProps?.endColumn).toMatchObject({ type: "integer" });

      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.ts" },
      })) as LintToolResult;
      const report = readReport(result);
      const emptyCatch = report.violations.find(
        (v) => v.ruleId === "llm-core/no-empty-catch",
      );

      expect(emptyCatch).toMatchObject({
        line: 3,
        column: 17,
        endLine: 3,
        endColumn: 19,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects empty and whitespace-only paths without scanning projectRoot", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    for (const emptyPath of ["", "   "]) {
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: emptyPath },
      })) as LintToolResult;

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/non-empty/i);
    }
  });

  it("allows valid in-root paths whose names start with two dots", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-dotdot-"));
    try {
      const nestedDir = path.join(dir, "..configs");
      await mkdir(nestedDir);
      await writeFile(
        path.join(nestedDir, "bad.ts"),
        "try {\n  run();\n} catch (error) {}\n",
      );

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });
      const result = (await client.callTool({
        name: "lint_file",
        arguments: { path: "..configs/bad.ts" },
      })) as LintToolResult;

      expect(result.isError).not.toBe(true);
      const report = readReport(result);
      expect(
        report.violations.some((v) => v.ruleId === "llm-core/no-empty-catch"),
      ).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns an actionable error when the target path does not exist", async () => {
    const client = await connectClient({ projectRoot: PROJECT_WITH_CONFIG });

    const result = (await client.callTool({
      name: "lint_file",
      arguments: { path: "src/does-not-exist.ts" },
    })) as LintToolResult;

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/not found/i);
  });

  it("returns an actionable error for a broken ESLint config and recovers after it is fixed", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-broken-cfg-"));
    try {
      const configPath = path.join(dir, "eslint.config.mjs");
      const filePath = path.join(dir, "sample.js");
      await writeFile(configPath, 'throw new Error("broken config boom");\n');
      await writeFile(filePath, "try {\n  run();\n} catch (error) {}\n");

      const client = await connectClient({ projectRoot: dir });

      const brokenResult = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(brokenResult.isError).toBe(true);
      expect(brokenResult.content[0].text).toContain("broken config boom");

      // Fix the config and confirm the next call succeeds on the same server.
      await writeFile(
        configPath,
        [
          `import plugin from ${JSON.stringify(PLUGIN_DIST_URL)};`,
          "export default [",
          "  {",
          '    files: ["**/*.js"],',
          '    plugins: { "llm-core": plugin },',
          '    rules: { "llm-core/no-empty-catch": "error" },',
          "  },",
          "];",
        ].join("\n"),
      );

      const fixedResult = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(fixedResult.isError).not.toBe(true);
      const report = readReport(fixedResult);
      expect(report.violationCount).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reuses the ESLint instance across source edits and invalidates when eslint.config changes", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-cache-"));
    try {
      const counterFile = path.join(dir, "config-loads.txt");
      const configPath = path.join(dir, "eslint.config.mjs");
      const filePath = path.join(dir, "sample.js");

      const makeConfig = (extraRule: string) =>
        [
          'import { appendFileSync } from "node:fs";',
          `appendFileSync(${JSON.stringify(counterFile)}, "load\\n");`,
          `import plugin from ${JSON.stringify(PLUGIN_DIST_URL)};`,
          "export default [",
          "  {",
          '    files: ["**/*.js"],',
          '    plugins: { "llm-core": plugin },',
          "    rules: {",
          '      "llm-core/no-empty-catch": "error",',
          extraRule,
          "    },",
          "  },",
          "];",
        ].join("\n");

      await writeFile(configPath, makeConfig(""));
      await writeFile(filePath, "try {\n  run();\n} catch (error) {}\n");

      const client = await connectClient({ projectRoot: dir });

      // Call 1: loads config once and detects no-empty-catch.
      const first = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(readReport(first).violationCount).toBe(1);
      expect(
        (await readFile(counterFile, "utf8")).trim().split("\n"),
      ).toHaveLength(1);

      // Call 2: edit source file only — cached ESLint instance is reused (load count stays 1).
      await writeFile(
        filePath,
        "try {\n  run();\n} catch (error) {\n  throw error;\n}\nconsole.log('debug');\n",
      );
      const second = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(readReport(second).violationCount).toBe(0);
      expect(
        (await readFile(counterFile, "utf8")).trim().split("\n"),
      ).toHaveLength(1);

      // Call 3: edit eslint.config.mjs to enable no-debug-scaffolding — cache invalidates (load count becomes 2).
      await writeFile(
        configPath,
        makeConfig('      "llm-core/no-debug-scaffolding": "error",'),
      );
      const third = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      const thirdReport = readReport(third);
      expect(
        thirdReport.violations.some(
          (v) => v.ruleId === "llm-core/no-debug-scaffolding",
        ),
      ).toBe(true);
      expect(
        (await readFile(counterFile, "utf8")).trim().split("\n"),
      ).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("detects when eslint.config is added or removed between calls", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-cfg-toggle-"));
    try {
      const configPath = path.join(dir, "eslint.config.mjs");
      const filePath = path.join(dir, "sample.js");
      await writeFile(filePath, "try {\n  run();\n} catch (error) {}\n");

      const client = await connectClient({
        projectRoot: dir,
        fallbackEnabled: true,
      });

      // Initially no project config -> fallback mode.
      const fallbackResult = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(readReport(fallbackResult).source).toBe("fallback");

      // Add a project config -> next call uses project-config.
      await writeFile(
        configPath,
        [
          `import plugin from ${JSON.stringify(PLUGIN_DIST_URL)};`,
          "export default [",
          "  {",
          '    files: ["**/*.js"],',
          '    plugins: { "llm-core": plugin },',
          '    rules: { "llm-core/no-empty-catch": "error" },',
          "  },",
          "];",
        ].join("\n"),
      );
      const projectResult = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(readReport(projectResult).source).toBe("project-config");

      // Remove project config -> next call returns to fallback mode.
      await rm(configPath);
      const fallbackAgain = (await client.callTool({
        name: "lint_file",
        arguments: { path: "sample.js" },
      })) as LintToolResult;
      expect(readReport(fallbackAgain).source).toBe("fallback");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("caches ESLint instances while config and tsconfig are unchanged and invalidates on edits or errors", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "llmcore-mcp-loader-"));
    try {
      const configPath = path.join(dir, "eslint.config.mjs");
      const tsconfigPath = path.join(dir, "tsconfig.json");
      await writeFile(configPath, "export default [];\n");

      let creations = 0;
      const loader = createCachedESLintLoader(dir, async () => {
        creations += 1;
        return { id: creations };
      });

      const first = await loader.get();
      const second = await loader.get();
      expect(first).toBe(second);
      expect(creations).toBe(1);

      // Modifying eslint.config.mjs creates a new instance.
      await writeFile(configPath, "export default [{}];\n");
      const third = await loader.get();
      expect(third).not.toBe(first);
      expect(creations).toBe(2);

      // Adding or modifying tsconfig.json creates a new instance.
      await writeFile(tsconfigPath, '{"compilerOptions": {}}\n');
      const fourth = await loader.get();
      expect(fourth).not.toBe(third);
      expect(creations).toBe(3);

      // Explicit invalidation (used on lint error) drops the cached instance.
      loader.invalidate();
      const fifth = await loader.get();
      expect(fifth).not.toBe(fourth);
      expect(creations).toBe(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
