import type { AISettings, Entry, Meaning, SyntaxNote } from "../types";
import { createId } from "./id";
import {
  isMeaningEmpty,
  isSyntaxEmpty,
  isTranslationEmpty,
  parseExampleText,
  parseMeaningText
} from "./text";

type LexiconTuple = [phonetic: string, translation: string, exchange: string, tags: string];

interface Lexicon {
  entries: Record<string, LexiconTuple>;
  reverse: Map<string, string>;
}

interface DictionaryHit {
  word: string;
  phonetic: string;
  meanings: Meaning[];
  exchange: string;
}

let lexiconPromise: Promise<Lexicon> | null = null;

async function decompressGzip(buffer: ArrayBuffer): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前浏览器不支持离线词典解压，请使用较新版本的 Chrome、Edge 或 Safari。");
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

export async function loadLexicon(): Promise<Lexicon> {
  if (!lexiconPromise) {
    lexiconPromise = (async () => {
      const response = await fetch("/lexicon.dat");
      if (!response.ok) throw new Error("无法加载本地离线词典。");
      const json = JSON.parse(await decompressGzip(await response.arrayBuffer())) as {
        entries: Record<string, LexiconTuple>;
      };
      const reverse = new Map<string, string>();
      for (const [word, tuple] of Object.entries(json.entries)) {
        const forms = tuple[2]
          .split("/")
          .map((part) => part.split(":"))
          .filter((parts) => parts.length === 2);
        for (const [type, form] of forms) {
          if (!["s", "p", "d", "i", "3", "r", "t"].includes(type)) continue;
          const normalized = form.toLowerCase().trim();
          if (normalized && normalized !== word && !reverse.has(normalized)) {
            reverse.set(normalized, word);
          }
        }
      }
      return { entries: json.entries, reverse };
    })().catch((error) => {
      lexiconPromise = null;
      throw error;
    });
  }
  return lexiconPromise;
}

export function parseDictionaryMeanings(translation: string): Meaning[] {
  return parseMeaningText(translation, "dictionary")
    .filter((meaning) => meaning.text.length > 0)
    .slice(0, 6);
}

export async function lookupLocalDictionary(term: string): Promise<DictionaryHit | null> {
  const lexicon = await loadLexicon();
  const normalized = term.trim().toLowerCase();
  let key = normalized;
  let tuple = lexicon.entries[key];
  if (!tuple) {
    const lemma = lexicon.reverse.get(normalized);
    if (lemma) {
      key = lemma;
      tuple = lexicon.entries[key];
    }
  }
  if (!tuple) return null;
  const [phonetic, translation, exchange] = tuple;
  const meanings = parseDictionaryMeanings(translation);
  if (!meanings.length) return null;
  return { word: key, phonetic, meanings, exchange };
}

export async function dictionaryEnrichEntry(entry: Entry): Promise<{ entry: Entry; changed: boolean }> {
  if (entry.kind === "sentence") return { entry, changed: false };
  if (!isMeaningEmpty(entry) && entry.phonetic) return { entry, changed: false };
  try {
    const hit = await lookupLocalDictionary(entry.term);
    if (!hit) return { entry, changed: false };
    const next: Entry = {
      ...entry,
      phonetic: entry.phonetic || `/${hit.phonetic}/`,
      phoneticOrigin: entry.phonetic ? entry.phoneticOrigin : "dictionary",
      meanings: isMeaningEmpty(entry) ? hit.meanings : entry.meanings,
      updatedAt: new Date().toISOString(),
      lastEnrichedAt: new Date().toISOString()
    };
    return {
      entry: refreshContentStatus(next),
      changed:
        next.phonetic !== entry.phonetic ||
        next.meanings.length !== entry.meanings.length
    };
  } catch {
    return { entry, changed: false };
  }
}

interface AIWordResponse {
  phonetic?: string;
  meanings?: Array<{ pos?: string; text?: string }>;
  note?: string;
  collocations?: string[];
  examples?: Array<{ en?: string; zh?: string }>;
}

interface AISentenceResponse {
  translation?: string;
  mainClause?: string;
  syntaxNotes?: Array<{
    expression?: string;
    meaning?: string;
    role?: string;
    usage?: string;
  }>;
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("AI 返回的内容不是有效 JSON。");
  return JSON.parse(candidate.slice(start, end + 1));
}

function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("尚未配置 AI 服务地址。");
  return /\/chat\/completions$/i.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

async function requestAI(
  ai: AISettings,
  systemPrompt: string,
  userPayload: unknown
): Promise<unknown> {
  if (!ai.baseUrl.trim() || !ai.model.trim()) {
    throw new Error("尚未完整配置 AI 服务地址和模型。");
  }
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(completionsUrl(ai.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(ai.apiKey.trim() ? { Authorization: `Bearer ${ai.apiKey.trim()}` } : {})
      },
      body: JSON.stringify({
        model: ai.model.trim(),
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(userPayload) }
        ]
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 240);
      throw new Error(`AI 服务返回 ${response.status}${detail ? `：${detail}` : ""}`);
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.map((part) => part.text ?? "").join("")
          : "";
    if (!text.trim()) throw new Error("AI 服务没有返回可用内容。");
    return extractJsonObject(text);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("AI 请求超过 60 秒，已中止。");
    }
    if (error instanceof TypeError) {
      throw new Error("无法连接 AI 服务。请检查服务地址、网络和浏览器跨域设置。");
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

export async function testAIConnection(ai: AISettings): Promise<string> {
  const result = (await requestAI(
    ai,
    'You are a connection test. Return only JSON: {"status":"ok"}.',
    { ping: true }
  )) as { status?: string };
  if (result.status !== "ok") throw new Error("AI 服务已响应，但返回格式不符合预期。");
  return "连接成功，模型已返回有效 JSON。";
}

export function refreshContentStatus(entry: Entry): Entry {
  if (entry.kind === "sentence") {
    const ready = Boolean(entry.sentence?.translation.trim());
    const complete = ready && Boolean(entry.sentence?.syntaxNotes.length);
    return {
      ...entry,
      contentStatus: complete ? "ready" : ready ? "needs-review" : "missing"
    };
  }
  return {
    ...entry,
    contentStatus: isMeaningEmpty(entry) ? "missing" : entry.examples.length ? "ready" : "needs-review"
  };
}

export async function aiEnrichEntry(
  entry: Entry,
  ai: AISettings
): Promise<{ entry: Entry; changed: boolean }> {
  if (!ai.baseUrl.trim() || !ai.model.trim()) {
    throw new Error("请先在设置中配置兼容 OpenAI 接口的服务地址和模型。");
  }

  if (entry.kind === "sentence") {
    const systemPrompt = [
      "你是严谨的英语句法与学术阅读助手，请输出纯 JSON，不要使用 Markdown。",
      "任务：翻译句子，提取主干，并找出 2–5 个常用但特殊或值得学习的表达。",
      "每个表达必须说明：在当前句中的含义 meaning、语法或修饰作用 role、可迁移用法 usage。",
      "不要逐词翻译；解释应准确、简洁，使用简体中文。",
      "JSON 格式：",
      '{"translation":"中文翻译","mainClause":"句子主干说明","syntaxNotes":[{"expression":"原句表达","meaning":"语境含义","role":"语法作用","usage":"可迁移用法"}]}'
    ].join("\n");
    const payload = {
      type: "sentence",
      sentence: entry.term,
      existingTranslation: entry.sentence?.translation ?? "",
      existingMainClause: entry.sentence?.mainClause ?? ""
    };
    const raw = (await requestAI(ai, systemPrompt, payload)) as AISentenceResponse;
    const draft = entry.sentence ?? {
      translation: "",
      translationOrigin: "empty" as const,
      mainClause: "",
      mainClauseOrigin: "empty" as const,
      syntaxNotes: [],
      syntaxOrigin: "empty" as const
    };
    const translation = draft.translation.trim() || String(raw.translation ?? "").trim();
    const mainClause = draft.mainClause.trim() || String(raw.mainClause ?? "").trim();
    const syntaxNotes: SyntaxNote[] =
      draft.syntaxNotes.length > 0
        ? draft.syntaxNotes
        : (Array.isArray(raw.syntaxNotes) ? raw.syntaxNotes : [])
            .filter(
              (note) =>
                note &&
                String(note.expression ?? "").trim() &&
                String(note.meaning ?? "").trim() &&
                String(note.role ?? "").trim()
            )
            .slice(0, 6)
            .map((note) => ({
              id: createId("syn"),
              expression: String(note.expression ?? "").trim(),
              meaning: String(note.meaning ?? "").trim(),
              role: String(note.role ?? "").trim(),
              usage: String(note.usage ?? "").trim()
            }));
    if (!translation || !syntaxNotes.length) {
      throw new Error("AI 返回的句子翻译或句法讲解不完整，已保留原内容。");
    }
    const next = refreshContentStatus({
      ...entry,
      sentence: {
        translation,
        translationOrigin: draft.translation.trim() ? draft.translationOrigin : "ai",
        mainClause,
        mainClauseOrigin: draft.mainClause.trim() ? draft.mainClauseOrigin : mainClause ? "ai" : "empty",
        syntaxNotes,
        syntaxOrigin: draft.syntaxNotes.length ? draft.syntaxOrigin : "ai"
      },
      updatedAt: new Date().toISOString(),
      lastEnrichedAt: new Date().toISOString()
    });
    const changed =
      next.sentence?.translation !== entry.sentence?.translation ||
      next.sentence?.mainClause !== entry.sentence?.mainClause ||
      next.sentence?.syntaxNotes.length !== entry.sentence?.syntaxNotes.length;
    return { entry: next, changed };
  }

  const systemPrompt = [
    "你是严谨的英汉学习词典编辑，请输出纯 JSON，不要使用 Markdown。",
    "任务：结合用户提供的词条、原始释义和例句，补全适合学习卡片的中文含义、用法提示、常见搭配和一条自然例句。",
    "若已有中文释义，不要覆盖；只在 meanings 为空时提供。释义要简洁、贴合词条，避免堆砌生僻义。",
    "常见搭配最多 5 个；例句应自然、学术或通用，避免生造。",
    "JSON 格式：",
    '{"phonetic":"音标","meanings":[{"pos":"n.","text":"中文释义"}],"note":"简短用法提示","collocations":["搭配"],"examples":[{"en":"English example","zh":"中文翻译"}]}'
  ].join("\n");
  const payload = {
    type: entry.kind,
    term: entry.term,
    rawMeaning: entry.rawMeaning,
    rawExample: entry.rawExample,
    existingMeanings: entry.meanings.map((meaning) => meaning.text)
  };
  const raw = (await requestAI(ai, systemPrompt, payload)) as AIWordResponse;
  const generatedMeanings = (Array.isArray(raw.meanings) ? raw.meanings : [])
    .map((meaning) => ({
      id: createId("m"),
      pos: String(meaning.pos ?? "").trim(),
      text: String(meaning.text ?? "").trim(),
      origin: "ai" as const
    }))
    .filter((meaning) => meaning.text)
    .slice(0, 4);
  const meanings = entry.meanings.length ? entry.meanings : generatedMeanings;
  if (!meanings.length) {
    throw new Error("AI 没有返回有效中文含义，已保留原内容。");
  }
  const generatedExamples = (Array.isArray(raw.examples) ? raw.examples : [])
    .map((example) => ({
      id: createId("e"),
      en: String(example.en ?? "").trim(),
      zh: String(example.zh ?? "").trim(),
      origin: "ai" as const
    }))
    .filter((example) => example.en);
  const examples = entry.examples.length ? entry.examples : generatedExamples.slice(0, 2);
  const collocations = entry.collocations.length
    ? entry.collocations
    : (Array.isArray(raw.collocations) ? raw.collocations : [])
        .map((item) => String(item).trim())
        .filter(Boolean)
        .slice(0, 5);
  const note = entry.note.trim() || String(raw.note ?? "").trim();
  const phonetic = entry.phonetic || String(raw.phonetic ?? "").trim();
  const next = refreshContentStatus({
    ...entry,
    phonetic,
    phoneticOrigin: entry.phonetic ? entry.phoneticOrigin : phonetic ? "ai" : "empty",
    meanings,
    examples,
    collocations,
    note,
    noteOrigin: entry.note.trim() ? entry.noteOrigin : note ? "ai" : "empty",
    updatedAt: new Date().toISOString(),
    lastEnrichedAt: new Date().toISOString()
  });
  const changed =
    next.meanings !== entry.meanings ||
    next.examples.length !== entry.examples.length ||
    next.note !== entry.note ||
    next.collocations.length !== entry.collocations.length;
  return { entry: next, changed };
}

export function requiredContentReady(entry: Entry): boolean {
  if (entry.kind === "sentence") {
    return !isTranslationEmpty(entry) && !isSyntaxEmpty(entry);
  }
  return !isMeaningEmpty(entry);
}

export function enrichExamplesFromRaw(entry: Entry): Entry {
  if (entry.examples.length || !entry.rawExample.trim()) return entry;
  return {
    ...entry,
    examples: parseExampleText(entry.rawExample)
  };
}
