import type { Example, Entry, Meaning } from "../types";
import { createId } from "./id";

export function normalizeTerm(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function titleTerm(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (/^[a-z][a-z'-]*$/.test(trimmed)) return trimmed;
  return trimmed;
}

export function splitSentences(value: string): string[] {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const matches = normalized.match(/[^.!?。！？]+[.!?。！？]+(?:["”’']+)?|[^.!?。！？]+$/g);
  return (matches ?? [normalized]).map((part) => part.trim()).filter(Boolean);
}

const posPattern =
  /^(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|aux|int|interj|modal|abbr|phr|a)\.(?:\s*&\s*(?:n|v|vt|vi|adj|adv)\.)*/i;

export function parseMeaningText(raw: string, origin: Meaning["origin"] = "source"): Meaning[] {
  const cleaned = raw.replace(/\r/g, "").trim();
  if (!cleaned) return [];

  const lines = cleaned
    .split(/\n+/)
    .map((line) => line.replace(/^[\s*•·-]+/, "").trim())
    .filter(Boolean);

  const expanded: string[] = [];
  for (const line of lines) {
    const split = line
      .replace(/\s*；\s*(?=(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|aux|int|interj|a)\.)/gi, "\n")
      .split("\n");
    expanded.push(...split.map((item) => item.trim()).filter(Boolean));
  }

  return expanded.slice(0, 8).map((line) => {
    const match = line.match(posPattern);
    const pos = match ? match[0].replace(/\s+/g, " ").trim() : "";
    const text = (match ? line.slice(match[0].length) : line).replace(/^[:：\s]+/, "").trim();
    return {
      id: createId("m"),
      pos,
      text: text || line,
      origin
    };
  });
}

export function parseExampleText(raw: string, origin: Example["origin"] = "source"): Example[] {
  const cleaned = raw.replace(/\r/g, "").trim();
  if (!cleaned) return [];
  const chunks = cleaned.includes("\n")
    ? cleaned.split(/\n+/)
    : cleaned.split(/\s{2,}/);
  return chunks
    .map((chunk) => chunk.replace(/^[\s*•·-]+/, "").trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((en) => ({
      id: createId("e"),
      en,
      zh: "",
      origin
    }));
}

export function coreMeaning(entry: Entry): string {
  if (entry.kind === "sentence") {
    return entry.sentence?.translation || entry.rawMeaning || "中文翻译待补充";
  }
  const first = entry.meanings[0];
  if (!first) return entry.rawMeaning || "中文含义待补充";
  return first.text;
}

export function meaningSummary(entry: Entry): string {
  if (entry.kind === "sentence") {
    return entry.sentence?.translation || "等待补全句子翻译";
  }
  if (!entry.meanings.length) return entry.rawMeaning || "等待补全中文含义";
  return entry.meanings
    .slice(0, 2)
    .map((meaning) => `${meaning.pos ? `${meaning.pos} ` : ""}${meaning.text}`)
    .join("；");
}

export function isMeaningEmpty(entry: Entry): boolean {
  return entry.kind !== "sentence" && !entry.meanings.some((meaning) => meaning.text.trim());
}

export function isTranslationEmpty(entry: Entry): boolean {
  return entry.kind === "sentence" && !entry.sentence?.translation.trim();
}

export function isSyntaxEmpty(entry: Entry): boolean {
  return entry.kind === "sentence" && !(entry.sentence?.syntaxNotes?.length ?? 0);
}

export function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["“", "”"],
    ["‘", "’"]
  ];
  for (const [start, end] of pairs) {
    if (trimmed.startsWith(start) && trimmed.endsWith(end)) {
      return trimmed.slice(start.length, -end.length).trim();
    }
  }
  return trimmed;
}
