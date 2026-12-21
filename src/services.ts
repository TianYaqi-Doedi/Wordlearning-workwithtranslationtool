import { db, getSettings, saveSettings } from "./db";
import { classifyAsKind, classifyContent } from "./lib/classify";
import { detectColumns, parseVocabularyCsv } from "./lib/csv";
import {
  aiEnrichEntry,
  dictionaryEnrichEntry,
  refreshContentStatus,
  requiredContentReady
} from "./lib/enrichment";
import { addDays, createId, endOfDay, startOfDay } from "./lib/id";
import { newLearningCard, previewFsrsIntervals, reviewFsrs } from "./lib/scheduling";
import {
  coreMeaning,
  isMeaningEmpty,
  isTranslationEmpty,
  normalizeTerm,
  parseExampleText,
  parseMeaningText,
  splitSentences,
  stripWrappingQuotes
} from "./lib/text";
import type {
  AppSettings,
  CardType,
  ContentOrigin,
  Entry,
  EntryDraft,
  EntryKind,
  EnrichmentResult,
  ImportPreview,
  ImportPreviewRow,
  ImportRecord,
  ImportSummary,
  LearningCard,
  Meaning,
  ReviewLog,
  SentenceDetails,
  SpellingAttempt,
  SpellingPromptMode
} from "./types";

function emptySummary(): ImportSummary {
  return {
    total: 0,
    added: 0,
    updated: 0,
    unchanged: 0,
    pending: 0,
    conflicts: 0,
    ignored: 0
  };
}

function rawFieldsEqual(entry: Entry, term: string, meaning: string, example: string): boolean {
  return (
    entry.rawOriginal.trim() === term.trim() &&
    entry.rawMeaning.trim() === meaning.trim() &&
    entry.rawExample.trim() === example.trim()
  );
}

export async function buildImportPreview(filename: string, content: string): Promise<ImportPreview> {
  const parsed = parseVocabularyCsv(content);
  const columns = detectColumns(parsed.headers);
  const warnings: string[] = [];
  if (!columns.term) warnings.push("没有识别到词条列，请检查 CSV 是否包含表头。");
  if (!columns.meaning) warnings.push("没有识别到释义列，缺失的中文含义将进入自动补全。");
  if (!columns.example) warnings.push("没有识别到例句列，可以为空。");

  const existing = await db.entries.toArray();
  const byNormalized = new Map(existing.map((entry) => [entry.normalized, entry]));
  const seenInFile = new Map<string, number>();
  const rows: ImportPreviewRow[] = parsed.records.map((record, index) => {
    const rowNumber = index + 2;
    const originalTerm = stripWrappingQuotes(record[columns.term] ?? "");
    const originalMeaning = (record[columns.meaning] ?? "").trim();
    const originalExample = (record[columns.example] ?? "").trim();
    const normalized = normalizeTerm(originalTerm);
    const classification = classifyContent(originalTerm, originalMeaning, originalExample);
    const existingEntry = normalized ? byNormalized.get(normalized) : undefined;

    let change: ImportPreviewRow["change"];
    let details: string;
    if (!normalized) {
      change = "invalid";
      details = "词条为空，无法导入。";
    } else if (seenInFile.has(normalized)) {
      change = "invalid";
      details = `与文件第 ${seenInFile.get(normalized)} 行重复，已跳过。`;
    } else if (existingEntry) {
      if (rawFieldsEqual(existingEntry, originalTerm, originalMeaning, originalExample)) {
        change = "unchanged";
        details = "内容与词库一致。";
      } else if (existingEntry.userEdited) {
        change = "conflict";
        details = "新文件修改了这一条，但你手动编辑过。默认保留你的版本。";
      } else if (existingEntry.state === "ignored") {
        change = "unchanged";
        details = "之前已标记为忽略，本次不会恢复。";
      } else if (classification.disposition === "pending") {
        change = "pending";
        details = classification.explanation;
      } else {
        change = "update";
        details = "将更新内容，保留已有复习进度。";
      }
    } else if (classification.disposition === "pending") {
      change = "pending";
      details = classification.explanation;
    } else {
      change = "new";
      details = classification.explanation;
    }

    if (normalized && !seenInFile.has(normalized)) seenInFile.set(normalized, rowNumber);
    return {
      rowNumber,
      originalTerm,
      originalMeaning,
      originalExample,
      normalized,
      classification,
      kind: classification.kind,
      change,
      existingId: existingEntry?.id,
      details
    };
  });

  const summary = emptySummary();
  summary.total = rows.length;
  for (const row of rows) {
    if (row.change === "new") summary.added += 1;
    else if (row.change === "update") summary.updated += 1;
    else if (row.change === "unchanged") summary.unchanged += 1;
    else if (row.change === "pending") summary.pending += 1;
    else if (row.change === "conflict") summary.conflicts += 1;
    else if (row.change === "invalid") summary.ignored += 1;
  }
  return { filename, columns, rows, warnings, summary };
}

function sentenceFromRaw(rawMeaning: string, rawExample: string): SentenceDetails {
  const translation = /[\u3400-\u9fff]/.test(rawMeaning) ? rawMeaning.trim() : "";
  void rawExample;
  return {
    translation,
    translationOrigin: translation ? "source" : "empty",
    mainClause: "",
    mainClauseOrigin: "empty",
    syntaxNotes: [],
    syntaxOrigin: "empty"
  };
}

function buildEntryFromRow(
  row: ImportPreviewRow,
  filename: string,
  now: string
): Entry {
  const kind = (row.kind ?? row.classification.kind ?? "phrase") as EntryKind;
  const base: Entry = {
    id: createId("entry"),
    kind,
    term: row.originalTerm,
    normalized: row.normalized,
    phonetic: "",
    phoneticOrigin: "empty",
    meanings: [],
    examples: [],
    note: "",
    noteOrigin: "empty",
    collocations: [],
    tags: [],
    state: row.classification.disposition === "pending" ? "pending" : "new",
    contentStatus: "missing",
    pending:
      row.classification.disposition === "pending"
        ? {
            reasons: row.classification.reasons,
            suggestedKind: row.classification.kind,
            suggestedAction: row.classification.suggestedAction,
            confidence: row.classification.confidence,
            explanation: row.classification.explanation
          }
        : undefined,
    sourceName: filename,
    sourceRow: row.rowNumber,
    rawOriginal: row.originalTerm,
    rawMeaning: row.originalMeaning,
    rawExample: row.originalExample,
    createdAt: now,
    updatedAt: now,
    revision: 1,
    userEdited: false
  };

  if (kind === "sentence") {
    const translation = /[\u3400-\u9fff]/.test(row.originalMeaning) ? row.originalMeaning : "";
    return refreshContentStatus({
      ...base,
      sentence: sentenceFromRaw(row.originalMeaning, row.originalExample),
      note: row.originalMeaning && !translation ? row.originalMeaning : "",
      noteOrigin: row.originalMeaning && !translation ? "source" : "empty",
      tags: []
    });
  }

  return refreshContentStatus({
    ...base,
    meanings: parseMeaningText(row.originalMeaning, "source"),
    examples: parseExampleText(row.originalExample, "source")
  });
}

async function recordRevision(entry: Entry, reason: string): Promise<void> {
  await db.revisions.add({
    entryId: entry.id,
    savedAt: new Date().toISOString(),
    reason,
    snapshot: structuredClone(entry)
  });
}

async function createCardForEntry(entry: Entry, now: Date): Promise<void> {
  if (entry.state === "pending" || entry.state === "ignored") return;
  const existing = await db.cards.where("entryId").equals(entry.id).toArray();
  const baseType: CardType = entry.kind === "sentence" ? "comprehension" : "recall";
  const base = existing.find((card) => card.cardType === "recall" || card.cardType === "comprehension");
  let activeBase = base;
  if (base) {
    if (base.cardType !== baseType) {
      activeBase = {
        ...base,
        cardType: baseType,
        updatedAt: now.toISOString()
      };
      await db.cards.put(activeBase);
    }
  } else if (entry.state !== "suspended") {
    activeBase = newLearningCard(entry.id, now, baseType);
    await db.cards.add(activeBase);
  }

  const spellingCards = existing.filter((card) => card.cardType.startsWith("spelling_"));
  const unlockedForSpelling = Boolean(activeBase && activeBase.fsrs.reps > 0);
  if (entry.kind !== "word" || !unlockedForSpelling) {
    await Promise.all(
      spellingCards
        .filter((card) => card.active)
        .map((card) =>
          db.cards.put({ ...card, active: false, updatedAt: now.toISOString() })
        )
    );
    return;
  }
  if (entry.state === "suspended") return;

  const requiredTypes: CardType[] = ["spelling_audio", "spelling_meaning"];
  for (const cardType of requiredTypes) {
    const found = spellingCards.find((card) => card.cardType === cardType);
    if (found) {
      if (!found.active || found.suspended) {
        await db.cards.put({
          ...found,
          active: true,
          suspended: false,
          updatedAt: now.toISOString()
        });
      }
    } else {
      await db.cards.add(newLearningCard(entry.id, now, cardType));
    }
  }
}

let ensureSpellingPromise: Promise<number> | null = null;

async function runEnsureSpellingCards(): Promise<number> {
  const entries = await db.entries
    .where("kind")
    .equals("word")
    .and((entry) => !["pending", "ignored"].includes(entry.state))
    .toArray();
  let created = 0;
  const before = await db.cards.count();
  for (const entry of entries) {
    await createCardForEntry(entry, new Date());
  }
  created = (await db.cards.count()) - before;
  return created;
}

export function ensureSpellingCardsForLibrary(): Promise<number> {
  if (!ensureSpellingPromise) {
    ensureSpellingPromise = runEnsureSpellingCards().finally(() => {
      ensureSpellingPromise = null;
    });
  }
  return ensureSpellingPromise;
}

function shouldAutoEnrich(reasons: string[]): boolean {
  const structural = new Set([
    "empty_term",
    "suspicious_instruction",
    "not_english",
    "too_long",
    "multiple_sentences",
    "ambiguous_long_fragment",
    "empty_term"
  ]);
  return !reasons.some((reason) => structural.has(reason));
}

function replaceContent(
  existing: Entry,
  row: ImportPreviewRow,
  filename: string
): Entry {
  const rebuilt = buildEntryFromRow(row, filename, existing.createdAt);
  return refreshContentStatus({
    ...rebuilt,
    id: existing.id,
    state: existing.state === "pending" || existing.state === "ignored" ? "new" : existing.state,
    pending: row.classification.disposition === "pending" ? rebuilt.pending : undefined,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
    revision: existing.revision + 1,
    userEdited: false,
    lastEnrichedAt: existing.lastEnrichedAt,
    tags: existing.tags
  });
}

export async function applyImportPreview(
  preview: ImportPreview,
  conflictPolicy: "keep" | "replace" = "keep"
): Promise<{ summary: ImportSummary; enrichIds: string[] }> {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const summary = emptySummary();
  const enrichIds: string[] = [];

  for (const row of preview.rows) {
    if (row.change === "invalid" || row.change === "unchanged") {
      if (row.change === "invalid") summary.ignored += 1;
      else summary.unchanged += 1;
      continue;
    }
    if (row.change === "conflict" && conflictPolicy === "keep") {
      summary.conflicts += 1;
      continue;
    }

    const existing = row.existingId ? await db.entries.get(row.existingId) : undefined;
    if (existing) {
      await recordRevision(existing, "导入更新前");
      const next = replaceContent(existing, row, preview.filename);
      await db.entries.put(next);
      if (shouldAutoEnrich(next.pending?.reasons ?? [])) enrichIds.push(next.id);
      if (next.state === "pending") summary.pending += 1;
      else {
        summary.updated += 1;
        await createCardForEntry(next, nowDate);
      }
      continue;
    }

    const next = buildEntryFromRow(row, preview.filename, now);
    await db.entries.add(next);
    if (shouldAutoEnrich(next.pending?.reasons ?? [])) enrichIds.push(next.id);
    if (next.state === "pending") summary.pending += 1;
    else {
      summary.added += 1;
      await createCardForEntry(next, nowDate);
    }
  }

  await db.imports.add({
    id: createId("import"),
    filename: preview.filename,
    importedAt: now,
    summary,
    warnings: preview.warnings
  });
  return { summary, enrichIds };
}

export async function enrichOneEntry(
  entryId: string,
  options: { useAI?: boolean; forceAI?: boolean } = {}
): Promise<EnrichmentResult> {
  const settings = await getSettings();
  let entry = await db.entries.get(entryId);
  if (!entry) return { changed: false, source: "none", message: "词条不存在。" };
  const original = entry;
  let usedSource: EnrichmentResult["source"] = "none";

  if (settings.dictionaryEnabled && entry.kind !== "sentence") {
    const result = await dictionaryEnrichEntry(entry);
    if (result.changed) {
      entry = result.entry;
      usedSource = "dictionary";
    }
  }

  const sentenceNeedsAnnotation =
    entry.kind === "sentence" &&
    (!entry.sentence?.mainClause.trim() || !entry.sentence?.syntaxNotes.length);
  const needsAI =
    options.forceAI ||
    (options.useAI && (!requiredContentReady(entry) || sentenceNeedsAnnotation));
  if (needsAI) {
    if (!settings.ai.baseUrl.trim() || !settings.ai.model.trim()) {
      if (usedSource !== "none") {
        await db.entries.put(entry);
        await recordRevision(entry, "自动补全");
      }
      return {
        changed: usedSource !== "none",
        source: usedSource,
        message: "未配置 AI 服务，只应用了本地词典结果。"
      };
    }
    const aiResult = await aiEnrichEntry(entry, settings.ai);
    if (aiResult.changed) {
      entry = aiResult.entry;
      usedSource = "ai";
    }
  }

  if (entry === original) {
    return { changed: false, source: "none", message: "没有可补全的字段。" };
  }

  if (entry.state === "pending" && requiredContentReady(entry)) {
    const blockingReasons = entry.pending?.reasons.filter(
      (reason) => !["missing_meaning", "missing_translation", "meaning_not_chinese"].includes(reason)
    );
    if (!blockingReasons?.length) {
      entry = {
        ...entry,
        state: "new",
        pending: undefined
      };
    }
  }
  await db.entries.put(entry);
  await recordRevision(entry, "自动补全");
  await createCardForEntry(entry, new Date());
  return {
    changed: true,
    source: usedSource,
    message:
      usedSource === "ai"
        ? "已使用 AI 补全，并标记为“AI 补充”。"
        : "已使用本地词典补全。"
  };
}

export async function autoEnrichEntries(
  entryIds: string[],
  onProgress?: (done: number, total: number) => void,
  allowAI?: boolean
): Promise<{ processed: number; changed: number; errors: string[] }> {
  const settings = await getSettings();
  const useAI = allowAI ?? settings.autoEnrich;
  let processed = 0;
  let changed = 0;
  const errors: string[] = [];
  for (const id of entryIds) {
    try {
      const result = await enrichOneEntry(id, { useAI });
      if (result.changed) changed += 1;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "自动补全失败");
    }
    processed += 1;
    onProgress?.(processed, entryIds.length);
  }
  return { processed, changed, errors };
}

export async function autoEnrichAllMissing(settings: AppSettings): Promise<{ processed: number; changed: number; errors: string[] }> {
  const entries = await db.entries.where("state").anyOf(["new", "learning", "mastered", "pending"]).toArray();
  const ids = entries
    .filter((entry) => {
      if (!requiredContentReady(entry)) return true;
      if (entry.kind !== "sentence") return !entry.note && entry.examples.length === 0;
      return !entry.sentence?.mainClause || !entry.sentence?.syntaxNotes.length;
    })
    .map((entry) => entry.id);
  if (!settings.autoEnrich) return { processed: 0, changed: 0, errors: [] };
  return autoEnrichEntries(ids);
}

export async function approvePending(
  entryId: string,
  kind: EntryKind,
  draft?: EntryDraft
): Promise<Entry> {
  const existing = await db.entries.get(entryId);
  if (!existing) throw new Error("待确认内容不存在。");
  const now = new Date().toISOString();

  let next: Entry;
  if (draft) {
    next = entryFromDraft(existing, kind, draft, now);
  } else {
    const rawMeaning = existing.rawMeaning;
    const replacement = buildEntryFromRow(
      {
        rowNumber: existing.sourceRow,
        originalTerm: existing.term,
        originalMeaning: rawMeaning,
        originalExample: existing.rawExample,
        normalized: existing.normalized,
        classification: {
          ...classifyContent(existing.term, rawMeaning, existing.rawExample),
          kind,
          disposition: "ready"
        },
        kind,
        change: "new",
        details: ""
      },
      existing.sourceName,
      existing.createdAt
    );
    next = {
      ...replacement,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now,
      revision: existing.revision + 1,
      tags: existing.tags
    };
  }

  const readyCheck = classifyAsKind(
    kind,
    next.kind === "sentence" ? next.sentence?.translation ?? "" : coreMeaning(next)
  );
  if (!readyCheck.ready) {
    throw new Error(kind === "sentence" ? "请先补充句子翻译。" : "请先补充中文含义。");
  }

  next = refreshContentStatus({
    ...next,
    state: "new",
    pending: undefined
  });
  await db.transaction("rw", db.entries, db.cards, db.revisions, async () => {
    await db.entries.put(next);
    await db.revisions.add({
      entryId: next.id,
      savedAt: now,
      reason: "确认待处理内容",
      snapshot: structuredClone(existing)
    });
  });
  await createCardForEntry(next, new Date());
  return next;
}

export async function ignorePending(entryId: string, ignored = true): Promise<void> {
  const existing = await db.entries.get(entryId);
  if (!existing) return;
  const next: Entry = {
    ...existing,
    state: ignored ? "ignored" : "pending",
    pending: ignored ? existing.pending : existing.pending,
    updatedAt: new Date().toISOString(),
    revision: existing.revision + 1
  };
  await recordRevision(existing, ignored ? "忽略内容" : "恢复待确认");
  await db.entries.put(next);
}

export async function splitPendingEntry(entryId: string, parts: string[]): Promise<string[]> {
  const existing = await db.entries.get(entryId);
  if (!existing) throw new Error("待确认内容不存在。");
  const cleaned = parts.map((part) => part.trim()).filter(Boolean);
  if (!cleaned.length) throw new Error("请至少保留一个拆分片段。");
  const now = new Date().toISOString();
  await recordRevision(existing, "拆分前");
  await db.entries.put({
    ...existing,
    state: "ignored",
    pending: {
      ...(existing.pending ?? {
        reasons: ["split"],
        suggestedAction: "split",
        confidence: "high",
        explanation: ""
      }),
      explanation: "原始内容已拆分，此副本保留在导入记录中。"
    },
    updatedAt: now,
    revision: existing.revision + 1
  });

  const newIds: string[] = [];
  for (let index = 0; index < cleaned.length; index += 1) {
    const part = cleaned[index];
    const classification = classifyContent(part, "", "");
    const kind = classification.kind ?? "sentence";
    const row: ImportPreviewRow = {
      rowNumber: existing.sourceRow,
      originalTerm: part,
      originalMeaning: "",
      originalExample: "",
      normalized: normalizeTerm(part),
      classification,
      kind,
      change: classification.disposition === "pending" ? "pending" : "new",
      details: `拆分自原内容的第 ${index + 1} 部分`
    };
    const next = buildEntryFromRow(row, existing.sourceName, now);
    next.term = part;
    next.normalized = normalizeTerm(part);
    next.sourceRow = existing.sourceRow;
    await db.entries.add(next);
    newIds.push(next.id);
    if (next.state !== "pending") await createCardForEntry(next, new Date());
  }
  return newIds;
}

function entryFromDraft(existing: Entry, kind: EntryKind, draft: EntryDraft, now: string): Entry {
  const meanings: Meaning[] = draft.meanings
    .filter((meaning) => meaning.text.trim())
    .map((meaning) => ({
      ...meaning,
      text: meaning.text.trim(),
      pos: meaning.pos.trim(),
      origin: meaning.origin === "source" ? "user" : meaning.origin
    }));
  const sentence =
    kind === "sentence"
      ? draft.sentence ?? {
          translation: "",
          translationOrigin: "empty",
          mainClause: "",
          mainClauseOrigin: "empty",
          syntaxNotes: [],
          syntaxOrigin: "empty"
        }
      : undefined;
  return refreshContentStatus({
    ...existing,
    kind,
    term: draft.term.trim() || existing.term,
    normalized: normalizeTerm(draft.term.trim() || existing.term),
    phonetic: draft.phonetic.trim(),
    phoneticOrigin: draft.phonetic.trim()
      ? draft.phonetic !== existing.phonetic
        ? "user"
        : existing.phoneticOrigin
      : "empty",
    meanings,
    examples: draft.examples.filter((example) => example.en.trim()),
    note: draft.note.trim(),
    noteOrigin: draft.note.trim()
      ? draft.note !== existing.note
        ? "user"
        : existing.noteOrigin
      : "empty",
    collocations: draft.collocations.map((item) => item.trim()).filter(Boolean),
    sentence,
    tags: draft.tags.map((tag) => tag.trim()).filter(Boolean),
    updatedAt: now,
    revision: existing.revision + 1,
    userEdited: true
  });
}

export async function saveEntryDraft(entryId: string, kind: EntryKind, draft: EntryDraft): Promise<Entry> {
  const existing = await db.entries.get(entryId);
  if (!existing) throw new Error("词条不存在。");
  const now = new Date().toISOString();
  const next = entryFromDraft(existing, kind, draft, now);
  await recordRevision(existing, "手动编辑前");
  await db.entries.put(next);
  await db.revisions.add({
    entryId: next.id,
    savedAt: now,
    reason: "手动编辑",
    snapshot: structuredClone(next)
  });
  await createCardForEntry(next, new Date());
  return next;
}

export async function deleteEntry(entryId: string): Promise<void> {
  const cardIds = (await db.cards.where("entryId").equals(entryId).toArray()).map((card) => card.id);
  await db.transaction("rw", db.entries, db.cards, db.reviewLogs, db.spellingAttempts, db.revisions, async () => {
    await db.entries.delete(entryId);
    await db.cards.where("entryId").equals(entryId).delete();
    if (cardIds.length) {
      await db.reviewLogs.where("cardId").anyOf(cardIds).delete();
      await db.spellingAttempts.where("cardId").anyOf(cardIds).delete();
    }
    await db.revisions.where("entryId").equals(entryId).delete();
  });
}

export async function toggleEntrySuspended(entryId: string): Promise<Entry> {
  const existing = await db.entries.get(entryId);
  if (!existing) throw new Error("词条不存在。");
  const shouldSuspend = existing.state !== "suspended";
  const cards = await db.cards.where("entryId").equals(entryId).toArray();
  const now = new Date().toISOString();
  const next: Entry = {
    ...existing,
    state: shouldSuspend ? "suspended" : existing.state === "new" ? "new" : "learning",
    updatedAt: now,
    revision: existing.revision + 1
  };
  await recordRevision(existing, shouldSuspend ? "暂停学习" : "恢复学习");
  await db.entries.put(next);
  await db.cards.bulkPut(
    cards.map((card) => ({
      ...card,
      suspended: shouldSuspend,
      active:
        !shouldSuspend &&
        (isBaseCard(card) ||
          (existing.kind === "word" && card.cardType.startsWith("spelling_"))),
      updatedAt: now
    }))
  );
  return next;
}

export async function reviewCard(
  cardId: string,
  rating: 1 | 2 | 3 | 4,
  elapsedMs: number
): Promise<{ card: LearningCard; entry: Entry; nextDueAt: string }> {
  const card = await db.cards.get(cardId);
  if (!card) throw new Error("学习卡不存在。");
  const entry = await db.entries.get(card.entryId);
  if (!entry) throw new Error("词条不存在。");
  const settings = await getSettings();
  const now = new Date();
  const reviewed = await reviewFsrs(card.fsrs, rating, settings.desiredRetention, now);
  const nextCard: LearningCard = {
    ...card,
    dueAt: reviewed.fsrs.dueAt,
    fsrsState: reviewed.fsrs.state,
    scheduleStatus: reviewed.fsrs.scheduleStatus,
    fsrs: reviewed.fsrs,
    leech: reviewed.fsrs.lapses >= 4,
    updatedAt: now.toISOString()
  };
  const nextState: Entry["state"] =
    reviewed.fsrs.scheduleStatus === "review" && reviewed.fsrs.scheduledDays >= 21
      ? "mastered"
      : "learning";
  const nextEntry: Entry = {
    ...entry,
    state: nextState,
    updatedAt: now.toISOString()
  };
  const log: ReviewLog = {
    id: createId("review"),
    cardId,
    entryId: entry.id,
    rating,
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
    reviewedAt: now.toISOString(),
    dueAt: reviewed.fsrs.dueAt,
    scheduledDays: reviewed.fsrs.scheduledDays,
    prevState: reviewed.previousState,
    newState: reviewed.fsrs.state,
    cardType: card.cardType,
    source: "local"
  };
  await db.transaction("rw", db.cards, db.entries, db.reviewLogs, async () => {
    await db.cards.put(nextCard);
    await db.entries.put(nextEntry);
    await db.reviewLogs.add(log);
  });
  // A word's two spelling cards are unlocked only after its first flashcard review.
  await createCardForEntry(nextEntry, now);
  return { card: nextCard, entry: nextEntry, nextDueAt: nextCard.dueAt };
}

export async function setCardNeedsRetest(
  cardId: string,
  needsRetest: boolean
): Promise<LearningCard> {
  const card = await db.cards.get(cardId);
  if (!card) throw new Error("拼写卡不存在。");
  const next: LearningCard = {
    ...card,
    needsRetest,
    updatedAt: new Date().toISOString()
  };
  await db.cards.put(next);
  return next;
}

export async function recordSpellingAttempt(input: {
  cardId: string;
  entryId: string;
  promptMode: SpellingPromptMode;
  attemptType: SpellingAttempt["attemptType"];
  userInput: string;
  correctAnswer: string;
  correct: boolean;
  elapsedMs: number;
}): Promise<SpellingAttempt> {
  const attempt: SpellingAttempt = {
    id: createId("spell"),
    ...input,
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    attemptedAt: new Date().toISOString()
  };
  await db.spellingAttempts.add(attempt);
  return attempt;
}

function isBaseCard(card: LearningCard): boolean {
  return card.cardType === "recall" || card.cardType === "comprehension";
}

function spellingCardType(mode: SpellingPromptMode): CardType {
  return mode === "audio" ? "spelling_audio" : "spelling_meaning";
}

export async function getStudyQueue(now = new Date()): Promise<LearningCard[]> {
  const settings = await getSettings();
  const cards = (await db.cards.toArray()).filter(
    (card) => card.active && !card.suspended && isBaseCard(card)
  );
  const todayStart = startOfDay(now).toISOString();
  const todayEnd = endOfDay(now).toISOString();
  const todayLogs = await db.reviewLogs.where("reviewedAt").between(todayStart, todayEnd, true, true).toArray();
  const cardIds = new Set(cards.map((card) => card.id));
  const moduleLogs = todayLogs.filter((log) => cardIds.has(log.cardId));
  const newIntroduced = moduleLogs.filter((log) => log.prevState === 0).length;
  const reviewsDone = moduleLogs.filter((log) => log.prevState !== 0).length;
  const newRemaining = Math.max(0, settings.dailyNewLimit - newIntroduced);
  const reviewRemaining = Math.max(0, settings.dailyReviewLimit - reviewsDone);
  const dueReviews = cards
    .filter((card) => card.scheduleStatus !== "new" && new Date(card.dueAt).getTime() <= now.getTime())
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, reviewRemaining);
  const entryOrder = new Map(
    (await db.entries.toArray()).map((entry) => [entry.id, entry.normalized])
  );
  const newCards = cards
    .filter((card) => card.scheduleStatus === "new")
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) ||
        (entryOrder.get(a.entryId) ?? "").localeCompare(entryOrder.get(b.entryId) ?? "")
    )
    .slice(0, newRemaining);
  return [...dueReviews, ...newCards];
}

export async function getSpellingQueue(
  mode: SpellingPromptMode,
  now = new Date()
): Promise<LearningCard[]> {
  const settings = await getSettings();
  const cardType = spellingCardType(mode);
  const cards = (await db.cards.toArray()).filter(
    (card) => card.active && !card.suspended && card.cardType === cardType
  );
  const todayStart = startOfDay(now).toISOString();
  const todayEnd = endOfDay(now).toISOString();
  const todayLogs = await db.reviewLogs
    .where("reviewedAt")
    .between(todayStart, todayEnd, true, true)
    .toArray();
  const cardIds = new Set(cards.map((card) => card.id));
  const moduleLogs = todayLogs.filter((log) => cardIds.has(log.cardId));
  const newIntroduced = moduleLogs.filter((log) => log.prevState === 0).length;
  const reviewsDone = moduleLogs.filter((log) => log.prevState !== 0).length;
  const newRemaining = Math.max(0, settings.spellingNewLimit - newIntroduced);
  const reviewRemaining = Math.max(0, settings.spellingReviewLimit - reviewsDone);
  const retests = cards
    .filter((card) => card.needsRetest)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const retestIds = new Set(retests.map((card) => card.id));
  const dueReviews = cards
    .filter(
      (card) =>
        !retestIds.has(card.id) &&
        card.scheduleStatus !== "new" &&
        new Date(card.dueAt).getTime() <= now.getTime()
    )
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, reviewRemaining);
  const newCardsById = new Map(
    (await db.entries.toArray()).map((entry) => [entry.id, entry.normalized])
  );
  const newCards = cards
    .filter((card) => !retestIds.has(card.id) && card.scheduleStatus === "new")
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) ||
        (newCardsById.get(a.entryId) ?? "").localeCompare(newCardsById.get(b.entryId) ?? "")
    )
    .slice(0, newRemaining);
  return [...retests, ...dueReviews, ...newCards];
}

export async function getPreviewIntervals(card: LearningCard): Promise<Record<1 | 2 | 3 | 4, string>> {
  const settings = await getSettings();
  return previewFsrsIntervals(card.fsrs, settings.desiredRetention, new Date());
}

export interface DashboardData {
  entries: Entry[];
  cards: LearningCard[];
  logs: ReviewLog[];
  settings: AppSettings;
  now: Date;
  counts: {
    active: number;
    words: number;
    phrases: number;
    sentences: number;
    pending: number;
    ignored: number;
    dueReviews: number;
    newRemaining: number;
    totalToday: number;
    spellingAudio: ModuleCounts;
    spellingMeaning: ModuleCounts;
    allRemaining: number;
  };
}

export interface ModuleCounts {
  dueReviews: number;
  newRemaining: number;
  total: number;
}

function moduleCounts(
  moduleCards: LearningCard[],
  todayLogs: ReviewLog[],
  newLimit: number,
  reviewLimit: number,
  now: Date
): ModuleCounts {
  const ids = new Set(moduleCards.map((card) => card.id));
  const logs = todayLogs.filter((log) => ids.has(log.cardId));
  const introduced = logs.filter((log) => log.prevState === 0).length;
  const reviewed = logs.filter((log) => log.prevState !== 0).length;
  const dueReviews = moduleCards.filter(
    (card) =>
      Boolean(card.needsRetest) ||
      (card.scheduleStatus !== "new" && new Date(card.dueAt).getTime() <= now.getTime())
  ).length;
  const newRemaining = Math.min(
    Math.max(0, newLimit - introduced),
    moduleCards.filter((card) => !card.needsRetest && card.scheduleStatus === "new").length
  );
  return {
    dueReviews: Math.min(dueReviews, Math.max(0, reviewLimit - reviewed)),
    newRemaining,
    total:
      Math.min(dueReviews, Math.max(0, reviewLimit - reviewed)) + newRemaining
  };
}

export async function getDashboardData(now = new Date()): Promise<DashboardData> {
  const [entries, cards, logs, settings] = await Promise.all([
    db.entries.toArray(),
    db.cards.toArray(),
    db.reviewLogs.toArray(),
    getSettings()
  ]);
  const activeEntries = entries.filter(
    (entry) => !["pending", "ignored", "suspended"].includes(entry.state)
  );
  const activeEntryIds = new Set(activeEntries.map((entry) => entry.id));
  const activeCards = cards.filter(
    (card) => card.active && !card.suspended && activeEntryIds.has(card.entryId)
  );
  const todayStart = startOfDay(now).toISOString();
  const todayEnd = endOfDay(now).toISOString();
  const todayLogs = logs.filter(
    (log) => log.reviewedAt >= todayStart && log.reviewedAt <= todayEnd
  );
  const baseCards = activeCards.filter(isBaseCard);
  const audioCards = activeCards.filter((card) => card.cardType === "spelling_audio");
  const meaningCards = activeCards.filter((card) => card.cardType === "spelling_meaning");
  const baseCounts = moduleCounts(
    baseCards,
    todayLogs,
    settings.dailyNewLimit,
    settings.dailyReviewLimit,
    now
  );
  const spellingAudio = moduleCounts(
    audioCards,
    todayLogs,
    settings.spellingNewLimit,
    settings.spellingReviewLimit,
    now
  );
  const spellingMeaning = moduleCounts(
    meaningCards,
    todayLogs,
    settings.spellingNewLimit,
    settings.spellingReviewLimit,
    now
  );
  return {
    entries,
    cards,
    logs,
    settings,
    now,
    counts: {
      active: activeEntries.length,
      words: activeEntries.filter((entry) => entry.kind === "word").length,
      phrases: activeEntries.filter((entry) => entry.kind === "phrase").length,
      sentences: activeEntries.filter((entry) => entry.kind === "sentence").length,
      pending: entries.filter((entry) => entry.state === "pending").length,
      ignored: entries.filter((entry) => entry.state === "ignored").length,
      dueReviews: baseCounts.dueReviews,
      newRemaining: baseCounts.newRemaining,
      totalToday: baseCounts.total,
      spellingAudio,
      spellingMeaning,
      allRemaining: baseCounts.total + spellingAudio.total + spellingMeaning.total
    }
  };
}

export async function exportBackup(): Promise<void> {
  const [entries, cards, reviewLogs, spellingAttempts, imports, settings] = await Promise.all([
    db.entries.toArray(),
    db.cards.toArray(),
    db.reviewLogs.toArray(),
    db.spellingAttempts.toArray(),
    db.imports.toArray(),
    db.settings.toArray()
  ]);
  const payload = {
    app: "remind-me",
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
    cards,
    reviewLogs,
    spellingAttempts,
    imports,
    settings
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `remind-me-backup-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function importBackup(file: File, mode: "merge" | "replace" = "replace"): Promise<void> {
  const payload = JSON.parse(await file.text()) as {
    app?: string;
    version?: number;
    entries?: Entry[];
    cards?: LearningCard[];
    reviewLogs?: ReviewLog[];
    spellingAttempts?: SpellingAttempt[];
    imports?: ImportRecord[];
    settings?: AppSettings[];
  };
  if (payload.app !== "remind-me" || payload.version !== 1) {
    throw new Error("这不是有效的 Remind Me 备份文件。");
  }
  await db.transaction(
    "rw",
    [db.entries, db.cards, db.reviewLogs, db.spellingAttempts, db.imports, db.settings, db.revisions],
    async () => {
      if (mode === "replace") {
        await Promise.all([
          db.entries.clear(),
          db.cards.clear(),
          db.reviewLogs.clear(),
          db.spellingAttempts.clear(),
          db.imports.clear(),
          db.settings.clear(),
          db.revisions.clear()
        ]);
      }
      await db.entries.bulkPut(payload.entries ?? []);
      await db.cards.bulkPut(payload.cards ?? []);
      await db.reviewLogs.bulkPut(payload.reviewLogs ?? []);
      await db.spellingAttempts.bulkPut(payload.spellingAttempts ?? []);
      await db.imports.bulkPut(payload.imports ?? []);
      if (payload.settings?.length) await db.settings.bulkPut(payload.settings);
    }
  );
}

export async function clearAllData(): Promise<void> {
  await db.transaction(
    "rw",
    [db.entries, db.cards, db.reviewLogs, db.spellingAttempts, db.imports, db.settings, db.revisions],
    async () => {
      await Promise.all([
        db.entries.clear(),
        db.cards.clear(),
        db.reviewLogs.clear(),
        db.spellingAttempts.clear(),
        db.imports.clear(),
        db.settings.clear(),
        db.revisions.clear()
      ]);
    }
  );
  await saveSettings({});
}

export function getNextSevenDays(now = new Date()): Array<{ key: string; date: Date; label: string }> {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(startOfDay(now), index);
    return {
      key: date.toISOString(),
      date,
      label: index === 0 ? "今天" : new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(date)
    };
  });
}

export function sentencePreviewParts(sentence: string): string[] {
  return splitSentences(sentence);
}

export function entryHasChineseMeaning(entry: Entry): boolean {
  return entry.kind === "sentence" ? !isTranslationEmpty(entry) : !isMeaningEmpty(entry);
}

export function describeOrigin(origin: ContentOrigin | "empty"): string {
  if (origin === "source") return "原始内容";
  if (origin === "dictionary") return "词典补充";
  if (origin === "ai") return "AI 补充";
  if (origin === "user") return "我的修改";
  return "待补充";
}
