import {
  access,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  makeTestServer,
  type MakeTestServerOptions,
} from "./helpers/make-test-server.js";

/**
 * Integration tests for the get_active_instructions tool.
 * Drives the tool over an in-memory transport per Assumption A2.
 */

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
    scopeCounts: {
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
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    clients.length = 0;
  });

  async function connectClient(
    options?: MakeTestServerOptions,
  ): Promise<Client> {
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "0.0.0" });
    clients.push(client);

    const server = await makeTestServer(options);
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return client;
  }

  it("returns non-empty markdown content", async () => {
    const client = await connectClient();

    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: {},
    })) as ToolCallResult;

    expect(result.isError).not.toBe(true);
    expect(result.content).toHaveLength(1);
    const text = result.content[0].text;
    expect(typeof text).toBe("string");
    expect(text.length).toBeGreaterThan(0);
  });

  it("response includes rule scope counts in the text", async () => {
    const client = await connectClient();

    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: {},
    })) as ToolCallResult;

    const text = result.content[0].text;
    expect(text).toMatch(
      /allFilesRules|javascriptRules|typescriptRules|rules/i,
    );
  });

  it("response includes rule scope counts as metadata and structuredContent", async () => {
    const client = await connectClient();

    const result = (await client.callTool({
      name: "get_active_instructions",
      arguments: {},
    })) as ToolCallResult;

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
    const client = await connectClient();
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

      const client = await connectClient({ projectRoot: projectDir });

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

        const client = await connectClient({ projectRoot: projectDir });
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

        const client = await connectClient({ projectRoot: projectDir });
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

        const client = await connectClient({ projectRoot: projectDir });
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
      const client = await connectClient();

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
        const client = await connectClient({ projectRoot: projectDir });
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

        const client = await connectClient({ projectRoot: projectDir });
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
        const client = await connectClient({ projectRoot: projectDir });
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
