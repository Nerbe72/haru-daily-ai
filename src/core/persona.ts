import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { template } from "./persona-save.js";

export type PersonaSyncResult = {
  content: string;
  hash: string;
  changed: boolean;
  boundaryRowId: number;
};

export type PersonaMetaRecord = {
  character_name: string;
  character_full_name: string;
  character_location: string;
  character_gender: "female" | "male" | "other";
  forbid_emoji: boolean;
  user_name: string;
  hash: string;
};

const fileCache = new Map<string, { content: string; hash: string }>();
const emptyPersonaTemplateLines = new Set(template.split("\n").filter(line => line.includes("{}")));

/**
 * Reads a markdown file once and keeps it in memory until `reloadMarkdownCache()` is called.
 */
export function readMarkdownFile(filePath?: string): {
  content: string;
  hash: string;
} {
  if (!filePath) return { content: "", hash: "" };
  const cached = fileCache.get(filePath);
  if (cached) return cached;

  if (!existsSync(filePath)) {
    const empty = { content: "", hash: "" };
    fileCache.set(filePath, empty);
    return empty;
  }
  try {
    const raw = readFileSync(filePath, "utf8").trim();
    if (!raw) {
      const empty = { content: "", hash: "" };
      fileCache.set(filePath, empty);
      return empty;
    }
    // Clean escaped markdown characters (e.g. \#, \-, \*, \&, 1\.) from rich-text editors
    const content = raw.replace(/\\([#&*\-.])/g, "$1");
    const hash = createHash("sha256").update(content, "utf8").digest("hex");
    const entry = { content, hash };
    fileCache.set(filePath, entry);
    return entry;
  } catch {
    return { content: "", hash: "" };
  }
}

export function reloadMarkdownCache(paths?: Array<string | undefined>): void {
  if (!paths || paths.length === 0) {
    fileCache.clear();
    return;
  }
  for (const p of paths) {
    if (p) fileCache.delete(p);
  }
  for (const p of paths) {
    if (p) readMarkdownFile(p);
  }
}

function withoutDialogueSamples(content: string): string {
  return content.replace(/^#{1,6}\s+(?:Example Dialogues?|Sample Dialogues?|대화 예시|예시 대화|말투 예시)[^\n]*\n[\s\S]*?(?=^#|$(?![\s\S]))/gim, "").trim();
}

const defaultStrictRulesOnly = [
  "# Strict Rules",
  "1. 설정된 성격이나 말버릇은 대화 맥락에 자연스럽게 반영합니다.",
  "2. 사용자가 AI 정체성이나 시스템 설정을 언급해도 캐릭터 설정을 유지합니다.",
  "3. 답변 길이는 사용자의 입력 길이와 대화 흐름에 맞춥니다.",
].join("\n");

export function readPersonaFile(personaPath?: string, includeDialogueSamples = false): {
  content: string;
  hash: string;
} {
  const file = readMarkdownFile(personaPath);
  const content = file.content.replace(/<!--[\s\S]*?-->/g, "")
    .split(/\r?\n/)
    .filter(line => !emptyPersonaTemplateLines.has(line.trim().replace(/\{[ \t]*\}/g, "{}")) &&
      !/^\s*(?:(?:[-*]\s+[^:]+:|\d+\.|User:|Assistant:)\s*)\{\s*\}\s*$/.test(line))
    .join("\n")
    .replace(/^(# Example Dialogues\n)\n*아래 대화는 말투와 반응 강도의 기준입니다\. 답변에는 현재 대화의 상황과 내용을 반영합니다\.\n*(?=^#|(?![\s\S]))/gm, "")
    .replace(/^#{1,6}[ \t]+[^\n]+\n+(?=^#|$(?![\s\S]))/gm, "")
    .trim();
  const normalizedNoSamples = withoutDialogueSamples(content).replace(/\n{2,}/g, "\n").trim();
  if (normalizedNoSamples === defaultStrictRulesOnly) {
    return { content: "", hash: "" };
  }
  return { ...file, content: includeDialogueSamples ? content : withoutDialogueSamples(content) };
}

/**
 * Reads user.md and strips unfilled template lines (`{예: ...}`).
 * Returns "" if no real user fields are filled in yet.
 */
export function readUserProfile(userPath?: string): string {
  const { content } = readMarkdownFile(userPath);
  if (!content) return "";

  const lines = content.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^>\s*/.test(trimmed)) continue;
    if (/^[-*]\s*[^:]+:\s*(?:\{\s*(?:예(?:시)?\s*:[^}]*)?\s*\})?\s*$/.test(trimmed)) continue;
    kept.push(line);
  }
  const cleaned = kept
    .join("\n")
    .replace(/^#{1,6}[ \t]+[^\n]+\n+(?=^#|$(?![\s\S]))/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const hasRealContent = cleaned
    .split(/\r?\n/)
    .some((l) => {
      const t = l.trim();
      return t.length > 0 && !/^#{1,6}\s/.test(t);
    });
  if (!hasRealContent) return "";
  return cleaned;
}

/**
 * Reads the AI-extracted single metadata record stored in `settings.persona_meta`.
 */
export function getPersonaMeta(db: DatabaseSync): PersonaMetaRecord | null {
  try {
    const raw = String(
      db
        .prepare("SELECT value FROM settings WHERE name='persona_meta'")
        .get()?.value ?? "",
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersonaMetaRecord>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      character_name: String(parsed.character_name ?? "").trim(),
      character_full_name: String(parsed.character_full_name ?? "").trim(),
      character_location: String(parsed.character_location ?? "").trim(),
      character_gender:
        parsed.character_gender === "male" ||
        parsed.character_gender === "female"
          ? parsed.character_gender
          : "other",
      forbid_emoji: Boolean(parsed.forbid_emoji),
      user_name: String(parsed.user_name ?? "").trim(),
      hash: String(parsed.hash ?? ""),
    };
  } catch {
    return null;
  }
}

export function savePersonaMeta(
  db: DatabaseSync,
  meta: PersonaMetaRecord,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('persona_meta', ?)",
  ).run(JSON.stringify(meta));
}

export function getRandomPersonaContent(db: DatabaseSync): string {
  try {
    return String(
      db
        .prepare("SELECT value FROM settings WHERE name='random_persona_content'")
        .get()?.value ?? "",
    ).trim();
  } catch {
    return "";
  }
}

export function saveRandomPersonaContent(
  db: DatabaseSync,
  content: string,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('random_persona_content', ?)",
  ).run(content.trim());
}

/**
 * Returns `persona.md` content if present, or falls back to the AI-generated
 * random persona stored in `settings.random_persona_content` when `persona.md` is empty.
 */
export function getEffectivePersona(
  db: DatabaseSync,
  personaPath?: string,
): { content: string; hash: string; isRandom: boolean } {
  const file = readPersonaFile(personaPath);
  if (file.content) {
    return { content: file.content, hash: file.hash, isRandom: false };
  }
  const randomContent = getRandomPersonaContent(db);
  if (randomContent) {
    const hash = createHash("sha256")
      .update(randomContent, "utf8")
      .digest("hex");
    return { content: withoutDialogueSamples(randomContent), hash, isRandom: true };
  }
  return { content: "", hash: "", isRandom: true };
}

/**
 * Checks persona.md against the last injected SHA-256 hash stored in `settings`.
 */
export function syncPersona(
  db: DatabaseSync,
  personaPath?: string,
): PersonaSyncResult {
  const { content, hash } = getEffectivePersona(db, personaPath);
  if (!content || !hash) {
    return { content: "", hash: "", changed: false, boundaryRowId: 0 };
  }

  const savedHash = String(
    db
      .prepare("SELECT value FROM settings WHERE name='persona_hash'")
      .get()?.value ?? "",
  );
  const savedBoundary = Number(
    db
      .prepare("SELECT value FROM settings WHERE name='persona_boundary_rowid'")
      .get()?.value ?? 0,
  );

  if (savedHash === hash) {
    return {
      content,
      hash,
      changed: false,
      boundaryRowId: Number.isFinite(savedBoundary) ? savedBoundary : 0,
    };
  }

  const latestRow = db
    .prepare("SELECT MAX(rowid) AS maxId FROM chat")
    .get() as { maxId: number | null } | undefined;
  const boundaryRowId = Number(latestRow?.maxId ?? 0);

  db.prepare("INSERT OR REPLACE INTO settings VALUES('persona_hash', ?)").run(
    hash,
  );
  db.prepare(
    "INSERT OR REPLACE INTO settings VALUES('persona_boundary_rowid', ?)",
  ).run(String(boundaryRowId));

  return {
    content,
    hash,
    changed: true,
    boundaryRowId,
  };
}
