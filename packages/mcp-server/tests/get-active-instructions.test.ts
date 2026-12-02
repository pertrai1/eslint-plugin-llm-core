import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGetActiveInstructions } from "../src/tools/get-active-instructions.js";

const FIXTURE_ROOT = fileURLToPath(
  new URL("./fixtures/project-with-config/", import.meta.url),
);
const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const PLUGIN_DIST_URL = pathToFileURL(
  path.join(REPO_ROOT, "packages/eslint-plugin/dist/index.js"),
).href;

interface ToolCallResult {
  isError?: boolean;
  _meta?: {
    scopeCounts?: {
      allFilesRules: number;
      javascriptRules: number;
      typescriptRules: number;
    };
  };
  structuredContent?: {
    content: string;
    scopeCounts?: {
      allFilesRules: number;
      javascriptRules: number;
      typescriptRules: number;
    };
  };
  content: Array<{ type: string; text: string }>;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

describe("get_active_instructions tool", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    await Promise.all(clients.map((client) => client.close()));
    clients.length = 0;
  });

  async function connect(projectRoot?: string): Promise<Client> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.0" });
    clients.push(client);
    const server = new McpServer({ name: "test-server", version: "0.0.0" });
    registerGetActiveInstructions(server, projectRoot);
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return client;
  }

  it("preserves the no-path markdown and scope counts but labels its overview approximate", async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: {},
    })) as ToolCallResult;

    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: expect.stringMatching(
          /# Coding Guidelines[\s\S]*approximate[\s\S]*scope counts:/i,
        ),
      },
    ]);
    expect(result._meta?.scopeCounts).toEqual({
      allFilesRules: expect.any(Number),
      javascriptRules: expect.any(Number),
      typescriptRules: expect.any(Number),
    });
    expect(result.structuredContent).toEqual({
      content: expect.stringContaining("# Coding Guidelines"),
      scopeCounts: result._meta?.scopeCounts,
    });
  });

  it("declares read-only annotations and publishes an output schema", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find(
      (entry) => entry.name === "get_active_instructions",
    );

    expect(tool?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool?.outputSchema).toMatchObject({
      type: "object",
      properties: {
        content: { type: "string" },
        scopeCounts: {
          type: "object",
          properties: {
            allFilesRules: { type: "integer" },
            javascriptRules: { type: "integer" },
            typescriptRules: { type: "integer" },
          },
        },
      },
    });
  });

  it("still accepts an explicit configPath for the approximate overview", async () => {
    const client = await connect();
    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: { configPath: join(FIXTURE_ROOT, "eslint.config.js") },
    })) as ToolCallResult;

    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([
      { type: "text", text: expect.stringContaining("Approximate overview") },
    ]);
    expect(result._meta?.scopeCounts).toEqual({
      allFilesRules: 0,
      javascriptRules: 0,
      typescriptRules: 0,
    });
  });

  it("loads an explicit configPath inside projectRoot (relative and absolute)", async () => {
    const projectDir = await mkdtemp(
      path.join(tmpdir(), "llmcore-mcp-instructions-valid-"),
    );

    try {
      const configFile = path.join(projectDir, "eslint.custom.mjs");
      await writeFile(
        configFile,
        [
          `import plugin from ${JSON.stringify(PLUGIN_DIST_URL)};`,
          "export default [",
          "  {",
          '    files: ["**/*.ts", "**/*.js"],',
          '    plugins: { "llm-core": plugin },',
          '    rules: { "llm-core/no-empty-catch": "error" },',
          "  },",
          "];",
        ].join("\n"),
      );

      const client = await connect(projectDir);

      for (const configPath of ["eslint.custom.mjs", configFile]) {
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath },
        })) as ToolCallResult;

        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          content: expect.stringContaining(
            "Never leave catch blocks empty — handle, rethrow, or log the error",
          ),
          scopeCounts: {
            allFilesRules: 1,
            javascriptRules: 0,
            typescriptRules: 0,
          },
        });
        expect(result._meta?.scopeCounts).toEqual({
          allFilesRules: 1,
          javascriptRules: 0,
          typescriptRules: 0,
        });
      }
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("allows in-root configPath names starting with two dots", async () => {
    const projectDir = await mkdtemp(
      path.join(tmpdir(), "llmcore-mcp-instructions-dotdot-"),
    );

    try {
      const configDir = path.join(projectDir, "..configs");
      const configFile = path.join(configDir, "eslint.config.mjs");
      await mkdir(configDir);
      await writeFile(
        configFile,
        [
          `import plugin from ${JSON.stringify(PLUGIN_DIST_URL)};`,
          "export default [",
          "  {",
          '    files: ["**/*.ts", "**/*.js"],',
          '    plugins: { "llm-core": plugin },',
          '    rules: { "llm-core/no-empty-catch": "error" },',
          "  },",
          "];",
        ].join("\n"),
      );

      const client = await connect(projectDir);
      const result = (await client.callTool({
        name: "get_active_instructions",
        arguments: { configPath: "..configs/eslint.config.mjs" },
      })) as ToolCallResult;

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({
        content: expect.stringContaining(
          "Never leave catch blocks empty — handle, rethrow, or log the error",
        ),
        scopeCounts: {
          allFilesRules: 1,
          javascriptRules: 0,
          typescriptRules: 0,
        },
      });
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["configurable/default/fn.ts", 2, 5],
    ["configurable/explicit/fn.ts", 1, 1],
  ])(
    "reports only the effective instructions for %s",
    async (filePath, max, constructors) => {
      const client = await connect(FIXTURE_ROOT);
      const result = (await client.callTool({
        name: "get_active_instructions",
        arguments: { path: filePath },
      })) as ToolCallResult;

      const expectedText = `# Active lint instructions for \`${filePath}\`\n\n- Limit function parameters to ${max} (constructors: ${constructors}) — use object parameter patterns`;
      expect(result.isError).not.toBe(true);
      expect(result.content).toEqual([{ type: "text", text: expectedText }]);
      expect(result.structuredContent).toEqual({ content: expectedText });
    },
  );

  it("reports when an existing file has no llm-core rules enabled", async () => {
    const client = await connect(FIXTURE_ROOT);
    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: { path: "precedence/empty-catch.ts" },
    })) as ToolCallResult;

    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: expect.stringContaining("No llm-core rules are enabled"),
      },
    ]);
  });

  it.each([
    [{ path: "configurable" }, "existing file"],
    [{ path: "not-here.ts" }, "existing file"],
    [{ path: "src/bad.ts", configPath: "eslint.config.js" }, "not both"],
  ])(
    "explains an invalid file-specific request: %j",
    async (args, explanation) => {
      const client = await connect(FIXTURE_ROOT);
      const result = (await client.callTool({
        name: "get_active_instructions",
        arguments: args,
      })) as ToolCallResult;

      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: "text", text: expect.stringContaining(explanation) },
      ]);
    },
  );

  describe("configPath sandboxing", () => {
    it("rejects a relative path escaping projectRoot without executing it", async () => {
      const baseDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-rel-"),
      );
      const projectDir = path.join(baseDir, "project");
      const markerPath = path.join(baseDir, "executed-rel.marker");
      const outsideConfig = path.join(baseDir, "outside.config.mjs");

      try {
        await mkdir(projectDir);
        await writeFile(
          outsideConfig,
          [
            'import { writeFileSync } from "node:fs";',
            `writeFileSync(${JSON.stringify(markerPath)}, "executed");`,
            "export default [];",
          ].join("\n"),
        );

        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath: "../outside.config.mjs" },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toMatch(/outside.*project root/i);
        expect(await fileExists(markerPath)).toBe(false);
      } finally {
        await rm(baseDir, { recursive: true, force: true });
      }
    });

    it("rejects an absolute path outside projectRoot without executing it", async () => {
      const baseDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-abs-"),
      );
      const projectDir = path.join(baseDir, "project");
      const markerPath = path.join(baseDir, "executed-abs.marker");
      const outsideConfig = path.join(baseDir, "outside.config.mjs");

      try {
        await mkdir(projectDir);
        await writeFile(
          outsideConfig,
          [
            'import { writeFileSync } from "node:fs";',
            `writeFileSync(${JSON.stringify(markerPath)}, "executed");`,
            "export default [];",
          ].join("\n"),
        );

        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath: outsideConfig },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toMatch(/outside.*project root/i);
        expect(await fileExists(markerPath)).toBe(false);
      } finally {
        await rm(baseDir, { recursive: true, force: true });
      }
    });

    it("rejects a symlink inside projectRoot pointing outside projectRoot without executing it", async () => {
      const baseDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-sym-"),
      );
      const projectDir = path.join(baseDir, "project");
      const markerPath = path.join(baseDir, "executed-sym.marker");
      const outsideConfig = path.join(baseDir, "outside.config.mjs");
      const linkInsideProject = path.join(projectDir, "eslint.config.mjs");

      try {
        await mkdir(projectDir);
        await writeFile(
          outsideConfig,
          [
            'import { writeFileSync } from "node:fs";',
            `writeFileSync(${JSON.stringify(markerPath)}, "executed");`,
            "export default [];",
          ].join("\n"),
        );
        await symlink(outsideConfig, linkInsideProject);

        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath: "eslint.config.mjs" },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toMatch(/outside.*project root/i);
        expect(await fileExists(markerPath)).toBe(false);
      } finally {
        await rm(baseDir, { recursive: true, force: true });
      }
    });
  });

  describe("invalid inputs and missing config handling", () => {
    it("rejects an empty or whitespace-only configPath", async () => {
      const client = await connect();

      for (const configPath of ["", "   "]) {
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
      }
    });

    it("returns an error when configPath does not exist inside projectRoot", async () => {
      const projectDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-missing-"),
      );

      try {
        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath: "does-not-exist.mjs" },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toMatch(/not found/i);
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    });

    it("returns an error when configPath points to a directory inside projectRoot", async () => {
      const projectDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-dir-"),
      );

      try {
        const subDir = path.join(projectDir, "configs");
        await mkdir(subDir);

        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: { configPath: "configs" },
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toMatch(/must be a file/i);
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    });

    it("returns an actionable error when no ESLint config exists in projectRoot", async () => {
      const projectDir = await mkdtemp(
        path.join(tmpdir(), "llmcore-mcp-instructions-noconfig-"),
      );

      try {
        const client = await connect(projectDir);
        const result = (await client.callTool({
          name: "get_active_instructions",
          arguments: {},
        })) as ToolCallResult;

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("eslint-plugin-llm-core");
        expect(result.content[0].text).toMatch(/no eslint configuration/i);
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    });
  });
});
