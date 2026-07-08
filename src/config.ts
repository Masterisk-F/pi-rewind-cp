import { isBoolean, isRecord, getBooleanField, getStringField, getRecordField, getNumberField, isStringArray } from "./guards";

export interface CheckpointConfig {
  enabled: boolean;
  autoCheckpoint: boolean;
  restoreOnFork: boolean;
  restoreOnClone: boolean;
  restoreOnResume: boolean;
  restoreOnTree: "ask" | "always" | "never";
  defaultSummaryInstructions: string;
  exclude: string[];
  include: string[];
  maxFileBytes: number | undefined;
}

const DEFAULT_EXCLUDE_PATTERNS = [
  ".git",
  "node_modules/",
  "dist/",
  "build/",
  "target/",
  ".gradle/",
  ".ark/",
  ".next/",
  ".nuxt/",
  ".svelte-kit/",
  ".angular/",
  ".vite/",
  ".parcel-cache/",
  ".turbo/",
  "coverage/",
  ".cache/",
  ".venv/",
  "venv/",
  ".tox/",
  "__pycache__/",
  ".pytest_cache/",
  ".mypy_cache/",
  ".ruff_cache/",
  "htmlcov/",
  "*.pyc",
  "Pods/",
  ".expo/",
  ".cxx/",
  ".externalNativeBuild/",
  ".build/",
  "DerivedData/",
  ".terraform/",
  ".serverless/",
  ".aws-sam/",
  "**/.idea/workspace.xml",
  "**/.idea/tasks.xml",
  "**/.idea/caches/",
  "**/.idea/shelf/",
  "**/.idea/localHistory/",
  "**/.idea/compile-server/",
  "*.iws",
  "**/.DS_Store",
  "**/Thumbs.db",
  "**/Desktop.ini",
  ".vscode-test/",
  "*.swp",
  "*.swo",
  "*.log",
  "*.tmp",
];

function normalizeIncludePatterns(patterns: string[]): string[] {
  return patterns.map((pattern) => pattern.startsWith("!") ? pattern : `!${pattern}`);
}

function resolveExcludePatterns(userExclude: string[], userInclude: string[]): string[] {
  return [...DEFAULT_EXCLUDE_PATTERNS, ...userExclude, ...normalizeIncludePatterns(userInclude)];
}

function resolveRestoreFlag(record: Record<string, unknown>, key: string): boolean | undefined {
  return getBooleanField(record, key);
}

function resolveRestoreOnTree(value: unknown): "ask" | "always" | "never" {
  if (value === "always" || value === "never") return value;
  return "ask";
}

function resolveMaxFileMB(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

const defaultConfig: CheckpointConfig = {
  enabled: true,
  autoCheckpoint: true,
  restoreOnFork: false,
  restoreOnClone: false,
  restoreOnResume: false,
  restoreOnTree: "ask",
  defaultSummaryInstructions: "",
  exclude: [...DEFAULT_EXCLUDE_PATTERNS],
  include: [],
  maxFileBytes: undefined,
};

export function loadConfig(settings: Record<string, unknown>): CheckpointConfig {
  const cowSettings = getRecordField(settings, "pi-rewind-cow") ?? {};
  const checkpoint = getRecordField(cowSettings, "checkpoint") ?? cowSettings;
  const userExclude = isStringArray(checkpoint.exclude) ? checkpoint.exclude : [];
  const userInclude = isStringArray(checkpoint.include) ? checkpoint.include : [];
  const maxFileMB = resolveMaxFileMB(getNumberField(checkpoint, "maxFileMB"));

  return {
    enabled: getBooleanField(checkpoint, "enabled") ?? defaultConfig.enabled,
    autoCheckpoint: getBooleanField(checkpoint, "autoCheckpoint") ?? defaultConfig.autoCheckpoint,
    restoreOnFork: resolveRestoreFlag(checkpoint, "restoreOnFork") ?? defaultConfig.restoreOnFork,
    restoreOnClone: resolveRestoreFlag(checkpoint, "restoreOnClone") ?? defaultConfig.restoreOnClone,
    restoreOnResume: resolveRestoreFlag(checkpoint, "restoreOnResume") ?? defaultConfig.restoreOnResume,
    restoreOnTree: resolveRestoreOnTree(checkpoint.restoreOnTree) ?? defaultConfig.restoreOnTree,
    defaultSummaryInstructions: getStringField(checkpoint, "defaultSummaryInstructions") ?? defaultConfig.defaultSummaryInstructions,
    exclude: resolveExcludePatterns(userExclude, userInclude),
    include: userInclude,
    maxFileBytes: maxFileMB ? maxFileMB * 1024 * 1024 : undefined,
  };
}
