/**
 * tako の MCP のクライアントは、答えの形が 1 か所でも違うと、答えの全体を断る。
 * 同じ形を、依存を足さずに確かめる。
 */
export type Shape =
  | "string"
  | "boolean"
  | "record"
  | "base64"
  /** 書ける値が決まった文字列。 */
  | { values: readonly string[] }
  | { list: Shape }
  /** 名前の決まっていない項目の値。 */
  | { each: Shape }
  /** 名前の決まった項目。`?` で終わる名前は省ける。ほかの項目は調べない。 */
  | { fields: Record<string, Shape> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBase64(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    atob(value);
    return true;
  } catch {
    return false;
  }
}

/** @returns 最初に見つけた、形の違う場所と直し方。なければ null */
export function shapeProblem(
  value: unknown,
  shape: Shape,
  at: string,
): string | null {
  const wrong = (expected: string) => `${at} を、${expected}にしてください`;
  if (shape === "string")
    return typeof value === "string" ? null : wrong("文字列");
  if (shape === "boolean")
    return typeof value === "boolean" ? null : wrong("真偽値");
  if (shape === "base64") return isBase64(value) ? null : wrong("base64 の値");
  if (shape === "record") return isRecord(value) ? null : wrong("オブジェクト");
  if ("values" in shape)
    return shape.values.includes(value as string)
      ? null
      : wrong(shape.values.map((item) => `"${item}"`).join(" か "));
  if ("list" in shape) {
    if (!Array.isArray(value)) return wrong("配列");
    for (const [index, item] of value.entries()) {
      const problem = shapeProblem(item, shape.list, `${at}[${index}]`);
      if (problem) return problem;
    }
    return null;
  }
  if (!isRecord(value)) return wrong("オブジェクト");
  if ("each" in shape) {
    for (const [key, item] of Object.entries(value)) {
      const problem = shapeProblem(item, shape.each, `${at}.${key}`);
      if (problem) return problem;
    }
    return null;
  }
  for (const [key, inner] of Object.entries(shape.fields)) {
    const name = key.replace(/\?$/, "");
    if (value[name] === undefined && name !== key) continue;
    const problem = shapeProblem(
      value[name],
      inner,
      at === "" ? name : `${at}.${name}`,
    );
    if (problem) return problem;
  }
  return null;
}

const ICONS: Shape = {
  list: {
    fields: {
      src: "string",
      "mimeType?": "string",
      "sizes?": { list: "string" },
      "theme?": { values: ["light", "dark"] },
    },
  },
};

export const INITIALIZE_RESULT: Shape = {
  fields: {
    "_meta?": "record",
    protocolVersion: "string",
    capabilities: {
      fields: {
        "experimental?": { each: "record" },
        "logging?": "record",
        "completions?": "record",
        "prompts?": { fields: { "listChanged?": "boolean" } },
        "resources?": {
          fields: { "subscribe?": "boolean", "listChanged?": "boolean" },
        },
        // tako はツールの一覧を読むので、省けない
        tools: { fields: { "listChanged?": "boolean" } },
        "extensions?": { each: "record" },
      },
    },
    serverInfo: {
      fields: {
        name: "string",
        "title?": "string",
        "icons?": ICONS,
        version: "string",
        "websiteUrl?": "string",
        "description?": "string",
      },
    },
    "instructions?": "string",
  },
};

export const TOOL: Shape = {
  fields: {
    name: "string",
    "title?": "string",
    "icons?": ICONS,
    "description?": "string",
    inputSchema: {
      fields: {
        type: { values: ["object"] },
        "properties?": "record",
        "required?": { list: "string" },
      },
    },
    "outputSchema?": { fields: { "$schema?": "string" } },
    "annotations?": {
      fields: {
        "title?": "string",
        "readOnlyHint?": "boolean",
        "destructiveHint?": "boolean",
        "idempotentHint?": "boolean",
        "openWorldHint?": "boolean",
      },
    },
    "execution?": {
      fields: {
        "taskSupport?": { values: ["required", "optional", "forbidden"] },
      },
    },
    "_meta?": "record",
  },
};

export const TOOLS_PAGE: Shape = {
  fields: {
    "_meta?": "record",
    "nextCursor?": "string",
    tools: { list: "record" },
  },
};

const CONTENT = {
  uri: "string",
  "mimeType?": "string",
  "_meta?": "record",
} as const;
export const TEXT_CONTENT: Shape = { fields: { ...CONTENT, text: "string" } };
export const BLOB_CONTENT: Shape = { fields: { ...CONTENT, blob: "base64" } };
export const READ_RESULT: Shape = {
  fields: { "_meta?": "record", contents: { list: "record" } },
};
