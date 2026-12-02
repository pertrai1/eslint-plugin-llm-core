import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { generateInstructions } from "eslint-plugin-llm-core/instructions";
import {
  getConfiguredRuleInstruction,
  isEnabledRuleConfig,
  LLM_CORE_PREFIX,
} from "./rule-guidance.js";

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
    .describe(
      "Optional path to an ESLint config file within the project root for the overview only",
    ),
  path: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Existing project-relative file path for exact flat-config guidance",
    ),
};

const outputSchema = {
  content: z
    .string()
    .describe("Generated markdown coding guidelines for active llm-core rules"),
  scopeCounts: z
    .object({
      allFilesRules: z.number().int(),
      javascriptRules: z.number().int(),
      typescriptRules: z.number().int(),
    })
    .optional()
    .describe("Rule counts by scope (included for project overview)"),
};

type ToolErrorResult = {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
};

type ResolvedConfigPath =
  | { ok: true; configPath: string; cwd: string }
  | { ok: false; error: ToolErrorResult };

function textResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
  };
}

function errorResult(text: string): ToolErrorResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
  };
}

function isWithinRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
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
      error: errorResult(
        "Refusing to load config: configPath must be a non-empty path within the project root.",
      ),
    };
  }

  const absoluteConfig = path.resolve(projectRoot, configPath);
  if (!isWithinRoot(projectRoot, absoluteConfig)) {
    return {
      ok: false,
      error: errorResult(
        `Refusing to load config "${configPath}": it resolves outside the ` +
          `project root (${projectRoot}). Pass a path within the project root.`,
      ),
    };
  }

  const configStat = await stat(absoluteConfig).catch(() => null);
  if (!configStat) {
    return {
      ok: false,
      error: errorResult(
        `Config file "${configPath}" was not found within the project root (${projectRoot}).`,
      ),
    };
  }

  if (!configStat.isFile()) {
    return {
      ok: false,
      error: errorResult(
        `Refusing to load config "${configPath}": path must be a file within the project root (${projectRoot}).`,
      ),
    };
  }

  const [realProjectRoot, realConfig] = await Promise.all([
    realpath(projectRoot).catch(() => null),
    realpath(absoluteConfig).catch(() => null),
  ]);

  if (
    !realProjectRoot ||
    !realConfig ||
    !isWithinRoot(realProjectRoot, realConfig)
  ) {
    return {
      ok: false,
      error: errorResult(
        `Refusing to load config "${configPath}": it resolves outside the ` +
          `project root (${projectRoot}). Pass a path within the project root.`,
      ),
    };
  }

  return { ok: true, configPath: realConfig, cwd: realProjectRoot };
}

async function getFileInstructions(projectRoot: string, filePath: string) {
  const target = path.resolve(projectRoot, filePath);
  if (path.isAbsolute(filePath) || !isWithinRoot(projectRoot, target)) {
    return errorResult("Pass a file path relative to the project root.");
  }

  const [root, realTarget] = await Promise.all([
    realpath(projectRoot).catch(() => null),
    realpath(target).catch(() => undefined),
  ]);
  if (!root || (realTarget !== undefined && !isWithinRoot(root, realTarget))) {
    return errorResult("Pass a file path contained in the project root.");
  }
  const file =
    realTarget === undefined
      ? undefined
      : await stat(realTarget).catch(() => undefined);
  if (!file?.isFile()) {
    return errorResult("Pass the project-relative path of an existing file.");
  }

  const eslint = new ESLint({ cwd: projectRoot });
  let config: Awaited<ReturnType<ESLint["calculateConfigForFile"]>>;
  try {
    config = await eslint.calculateConfigForFile(target);
  } catch (error) {
    if (isNoConfigError(error)) {
      return errorResult(NO_CONFIG_MESSAGE);
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    return errorResult(`Failed to load active lint instructions: ${message}`);
  }

  if (!config) {
    return errorResult(
      "ESLint ignores this file or no project configuration matches it. Check the applicable file and ignore patterns.",
    );
  }

  const enabledRules = Object.entries(config.rules ?? {})
    .filter(
      ([ruleId, configEntry]) =>
        ruleId.startsWith(LLM_CORE_PREFIX) && isEnabledRuleConfig(configEntry),
    )
    .sort(([left], [right]) => left.localeCompare(right));

  const instructions = enabledRules.map(
    ([ruleId, configEntry]) =>
      `- ${getConfiguredRuleInstruction(ruleId, configEntry) ?? ruleId}`,
  );

  const name = path.relative(projectRoot, target).split(path.sep).join("/");
  const message = instructions.length
    ? instructions.join("\n")
    : "No llm-core rules are enabled for this file.";
  const markdown = `# Active lint instructions for \`${name}\`\n\n${message}`;
  return {
    structuredContent: { content: markdown },
    ...textResult(markdown),
  };
}

export function registerGetActiveInstructions(
  server: McpServer,
  projectRoot = process.cwd(),
): void {
  const root = path.resolve(projectRoot);
  server.registerTool(
    "get_active_instructions",
    {
      title: "Get Active Lint Instructions",
      description:
        "Pass a project-relative file path for exact ESLint flat-config guidance, " +
        "or omit it for an approximate project overview. " +
        "Use configPath only with the overview; any explicit configPath must resolve to a file within the project root. " +
        "Read-only.",
      inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ configPath, path: filePath }) => {
      if (filePath !== undefined) {
        if (configPath !== undefined) {
          return errorResult("Pass path or configPath, not both.");
        }
        return getFileInstructions(root, filePath);
      }

      let resolvedConfigPath: string | undefined;
      let effectiveCwd: string;

      if (configPath !== undefined) {
        const resolved = await resolveSandboxedConfigPath(configPath, root);
        if (!resolved.ok) {
          return resolved.error;
        }
        resolvedConfigPath = resolved.configPath;
        effectiveCwd = resolved.cwd;
      } else {
        effectiveCwd = await realpath(root).catch(() => root);
      }

      let result: Awaited<ReturnType<typeof generateInstructions>>;
      try {
        result = await generateInstructions({
          cwd: effectiveCwd,
          ...(resolvedConfigPath ? { configPath: resolvedConfigPath } : {}),
        });
      } catch (error) {
        if (isNoConfigError(error)) {
          return errorResult(NO_CONFIG_MESSAGE);
        }
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return errorResult(
          `Failed to load active lint instructions: ${message}`,
        );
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

      const text =
        `${result.content}\n\n` +
        "Approximate overview based on representative root-level files. " +
        "Pass path for exact file-specific guidance.\n\n" +
        `<!-- scope counts: ${scopeSummary} -->`;

      return {
        _meta: { scopeCounts },
        structuredContent: {
          content: result.content,
          scopeCounts,
        },
        ...textResult(text),
      };
    },
  );
}
