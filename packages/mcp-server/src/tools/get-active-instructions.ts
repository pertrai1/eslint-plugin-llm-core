import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
// ESM can import CJS modules via default-export interop; the subpath export
// resolves to dist/instructions/index.js which is CommonJS.
import { generateInstructions } from "eslint-plugin-llm-core/instructions";

const NO_CONFIG_MESSAGE = [
  "No ESLint configuration was discovered for this project.",
  "",
  "get_active_instructions reads your project's own ESLint flat config.",
  "Install and configure eslint-plugin-llm-core in your project:",
  "",
  "  npm install --save-dev eslint eslint-plugin-llm-core",
  "",
  "Then add it to your flat config (eslint.config.js), for example:",
  "",
  '  import llmCore from "eslint-plugin-llm-core";',
  "  export default [...llmCore.configs.recommended];",
].join("\n");

const inputSchema = {
  configPath: z
    .string()
    .optional()
    .describe("Optional path to an ESLint config file within the project root"),
};

const outputSchema = {
  content: z
    .string()
    .describe("Generated markdown coding guidelines for active llm-core rules"),
  scopeCounts: z.object({
    allFilesRules: z.number().int(),
    javascriptRules: z.number().int(),
    typescriptRules: z.number().int(),
  }),
};

export interface GetActiveInstructionsOptions {
  /** Project root used as the ESLint cwd and sandbox boundary. */
  projectRoot?: string;
}

type ToolErrorResult = {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
};

type ResolvedConfigPath =
  | { ok: true; configPath: string; cwd: string }
  | { ok: false; error: ToolErrorResult };

function toolError(text: string): ToolErrorResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
  };
}

/** True when `absoluteTarget` is the project root or nested inside it. */
function isWithinRoot(absoluteTarget: string, root: string): boolean {
  const relative = path.relative(root, absoluteTarget);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function isNoConfigError(error: unknown): boolean {
  const maybeEslintError = error as { messageTemplate?: unknown };

  return (
    error instanceof Error &&
    (maybeEslintError.messageTemplate === "config-file-missing" ||
      /could not find config file/i.test(error.message))
  );
}

async function resolveSandboxedConfigPath(
  configPath: string,
  projectRoot: string,
): Promise<ResolvedConfigPath> {
  if (configPath.trim().length === 0) {
    return {
      ok: false,
      error: toolError(
        "Refusing to load config: configPath must be a non-empty path within the project root.",
      ),
    };
  }

  const absoluteConfig = path.resolve(projectRoot, configPath);
  if (!isWithinRoot(absoluteConfig, projectRoot)) {
    return {
      ok: false,
      error: toolError(
        `Refusing to load config "${configPath}": it resolves outside the ` +
          `project root (${projectRoot}). Pass a path within the project root.`,
      ),
    };
  }

  const configStat = await stat(absoluteConfig).catch(() => null);
  if (!configStat) {
    return {
      ok: false,
      error: toolError(
        `Config file "${configPath}" was not found within the project root (${projectRoot}).`,
      ),
    };
  }

  if (!configStat.isFile()) {
    return {
      ok: false,
      error: toolError(
        `Refusing to load config "${configPath}": path must be a file within the project root (${projectRoot}).`,
      ),
    };
  }

  const realProjectRoot = await realpath(projectRoot).catch(() => null);
  const realConfig = await realpath(absoluteConfig).catch(() => null);

  if (
    !realProjectRoot ||
    !realConfig ||
    !isWithinRoot(realConfig, realProjectRoot)
  ) {
    return {
      ok: false,
      error: toolError(
        `Refusing to load config "${configPath}": it resolves outside the ` +
          `project root (${projectRoot}). Pass a path within the project root.`,
      ),
    };
  }

  return { ok: true, configPath: realConfig, cwd: realProjectRoot };
}

export function registerGetActiveInstructions(
  server: McpServer,
  options: GetActiveInstructionsOptions = {},
): void {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());

  server.registerTool(
    "get_active_instructions",
    {
      title: "Get Active Lint Instructions",
      description:
        "Returns the full active rule guidance markdown for the current project. " +
        "Call once at session start to orient without keeping rules in the prompt every turn. " +
        "Read-only. Any explicit configPath must resolve to a file within the project root.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ configPath }) => {
      let resolvedConfigPath: string | undefined;
      let effectiveCwd: string;

      if (configPath !== undefined) {
        const resolved = await resolveSandboxedConfigPath(
          configPath,
          projectRoot,
        );
        if (!resolved.ok) {
          return resolved.error;
        }
        resolvedConfigPath = resolved.configPath;
        effectiveCwd = resolved.cwd;
      } else {
        effectiveCwd = await realpath(projectRoot).catch(() => projectRoot);
      }

      let result;
      try {
        result = await generateInstructions({
          cwd: effectiveCwd,
          ...(resolvedConfigPath ? { configPath: resolvedConfigPath } : {}),
        });
      } catch (error) {
        if (isNoConfigError(error)) {
          return toolError(NO_CONFIG_MESSAGE);
        }
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return toolError(`Failed to load active lint instructions: ${message}`);
      }

      const scopeCounts = {
        allFilesRules: result.allFilesRules.length,
        javascriptRules: result.javascriptRules.length,
        typescriptRules: result.typescriptRules.length,
      };
      const scopeSummary = [
        `allFilesRules: ${scopeCounts.allFilesRules}`,
        `javascriptRules: ${scopeCounts.javascriptRules}`,
        `typescriptRules: ${scopeCounts.typescriptRules}`,
      ].join(", ");

      const text = `${result.content}\n\n<!-- scope counts: ${scopeSummary} -->`;

      return {
        _meta: { scopeCounts },
        structuredContent: {
          content: result.content,
          scopeCounts,
        },
        content: [{ type: "text" as const, text }],
      };
    },
  );
}
