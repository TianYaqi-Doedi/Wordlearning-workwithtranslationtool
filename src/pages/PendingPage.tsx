import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { db } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { formatShortDate } from "../lib/id";
import { parseExampleText, parseMeaningText, splitSentences } from "../lib/text";
import {
  approvePending,
  enrichOneEntry,
  ignorePending,
  splitPendingEntry
} from "../services";
import type { Entry, EntryDraft, EntryKind } from "../types";

const reasonLabels: Record<string, string> = {
  empty_term: "词条为空",
  suspicious_instruction: "疑似非学习内容",
  not_english: "可能不是英文",
  too_long: "内容过长",
  multiple_sentences: "包含多个句子",
  missing_translation: "缺少中文翻译",
  missing_meaning: "缺少中文含义",
  meaning_not_chinese: "含义可能不是中文",
  ambiguous_long_fragment: "长片段需判断",
  split: "拆分记录"
};

function kindLabel(kind: EntryKind): string {
  if (kind === "word") return "单词";
  if (kind === "phrase") return "短语";
  return "句子";
}

export function PendingPage() {
  const pending = useLiveQuery(
    async () => (await db.entries.where("state").equals("pending").toArray()).sort((a, b) => a.sourceRow - b.sourceRow),
    []
  ) ?? [];
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    if (!pending.length) {
      setSelectedId("");
    } else if (!pending.some((entry) => entry.id === selectedId)) {
      setSelectedId(pending[0].id);
    }
  }, [pending, selectedId]);

  const selected = pending.find((entry) => entry.id === selectedId) ?? null;
  const reasonCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of pending) {
      for (const reason of entry.pending?.reasons ?? ["unknown"]) {
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [pending]);

  return (
    <div className="page pending-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">REVIEW INBOX</p>
          <h1 className="page-title">待确认</h1>
          <p className="page-subtitle">确认之前，这些内容不会进入正式词库或学习队列。</p>
        </div>
        {pending.length > 0 && <span className="pending-count">{pending.length} 条待处理</span>}
      </header>

      {!pending.length ? (
        <section className="empty-panel paper-panel">
          <span className="empty-mark success"><Icon name="check" size={28} /></span>
          <h2>没有需要确认的内容</h2>
          <p>导入时遇到分类不明确、缺少内容或疑似异常的文字，才会出现在这里。</p>
        </section>
      ) : (
        <div className="pending-workspace paper-panel">
          <aside className="pending-list-pane">
            <div className="pending-summary">
              <span>等待处理</span>
              <strong>{pending.length}</strong>
            </div>
            {reasonCounts.length > 0 && (
              <div className="reason-summary">
                {reasonCounts.slice(0, 4).map(([reason, count]) => (
                  <span key={reason}>{reasonLabels[reason] ?? "其他"} {count}</span>
                ))}
              </div>
            )}
            <div className="pending-list">
              {pending.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={`pending-row ${entry.id === selectedId ? "is-active" : ""}`}
                  onClick={() => setSelectedId(entry.id)}
                >
                  <span className="pending-row-top">
                    <span className={`kind-chip kind-${entry.pending?.suggestedKind ?? "sentence"}`}>
                      {entry.pending?.suggestedKind ? `建议${kindLabel(entry.pending.suggestedKind)}` : "未分类"}
                    </span>
                    <span className="source-row">第 {entry.sourceRow} 行</span>
                  </span>
                  <strong>{entry.term || "（空词条）"}</strong>
                  <span className="pending-reason-line">
                    {(entry.pending?.reasons ?? []).slice(0, 2).map((reason) => reasonLabels[reason] ?? reason).join(" · ")}
                  </span>
                </button>
              ))}
            </div>
          </aside>
          <section className="pending-detail-pane">
            {selected ? (
              <PendingEditor key={selected.id} entry={selected} onSelect={setSelectedId} />
            ) : (
              <div className="detail-empty">从左侧选择一条待确认内容</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function PendingEditor({ entry, onSelect }: { entry: Entry; onSelect: (id: string) => void }) {
  const { showToast } = useToast();
  const suggested = entry.pending?.suggestedKind ?? "sentence";
  const suspicious = entry.pending?.reasons.includes("suspicious_instruction") ?? false;
  const canSplit =
    entry.pending?.suggestedAction === "split" ||
    (entry.pending?.reasons.some((reason) => ["multiple_sentences", "too_long", "ambiguous_long_fragment"].includes(reason)) ?? false);
  const [kind, setKind] = useState<EntryKind>(suggested);
  const [term, setTerm] = useState(entry.rawOriginal || entry.term);
  const [meaning, setMeaning] = useState(entry.rawMeaning);
  const [example, setExample] = useState(entry.rawExample);
  const [splitMode, setSplitMode] = useState(false);
  const [splitParts, setSplitParts] = useState(
    () => (splitSentences(entry.rawOriginal).length > 1 ? splitSentences(entry.rawOriginal) : [entry.rawOriginal]).join("\n")
  );
  const [busy, setBusy] = useState<"confirm" | "ai" | "split" | "ignore" | "">("");

  async function handleConfirm() {
    if (!term.trim()) {
      showToast("英文内容不能为空。", "error");
      return;
    }
    if (kind !== "sentence" && !meaning.trim()) {
      showToast("请先补充中文含义，或点击“自动补全”。", "error");
      return;
    }
    if (kind === "sentence" && !/[\u3400-\u9fff]/.test(meaning)) {
      showToast("请先补充句子中文翻译，或点击“自动补全”。", "error");
      return;
    }
    setBusy("confirm");
    try {
      const meanings = parseMeaningText(meaning, "user");
      const examples = parseExampleText(example, "user");
      const draft: EntryDraft = {
        kind,
        term,
        phonetic: "",
        meanings,
        examples,
        note: "",
        collocations: [],
        sentence:
          kind === "sentence"
            ? {
                translation: meaning.trim(),
                translationOrigin: "user",
                mainClause: "",
                mainClauseOrigin: "empty",
                syntaxNotes: [],
                syntaxOrigin: "empty"
              }
            : undefined,
        tags: []
      };
      await approvePending(entry.id, kind, draft);
      showToast("已确认为" + kindLabel(kind) + "，并加入正式词库。", "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "确认失败。", "error");
    } finally {
      setBusy("");
    }
  }

  async function handleAutoEnrich() {
    setBusy("ai");
    try {
      const result = await enrichOneEntry(entry.id, { useAI: true });
      showToast(result.message, result.changed ? "success" : "default");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "自动补全失败。", "error");
    } finally {
      setBusy("");
    }
  }

  async function handleIgnore() {
    setBusy("ignore");
    try {
      await ignorePending(entry.id, true);
      showToast("已忽略并保留原始记录，它不会进入词库或复习队列。", "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "操作失败。", "error");
    } finally {
      setBusy("");
    }
  }

  async function handleSplit() {
    const parts = splitParts.split("\n").map((part) => part.trim()).filter(Boolean);
    if (parts.length < 2) {
      showToast("请把内容拆成至少两行，每一行保留一个独立句子或表达。", "error");
      return;
    }
    setBusy("split");
    try {
      const ids = await splitPendingEntry(entry.id, parts);
      showToast(`已拆分为 ${ids.length} 条，并放入待确认列表。`, "success");
      if (ids[0]) onSelect(ids[0]);
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "拆分失败。", "error");
    } finally {
      setBusy("");
    }
  }

  if (splitMode) {
    return (
      <article className="pending-editor split-editor">
        <div className="pending-detail-head">
          <div>
            <span className="detail-kicker">SPLIT CONTENT</span>
            <h2>拆分内容</h2>
            <p>每一行会成为一个新的待确认条目，原始内容仍保留在导入历史里。</p>
          </div>
          <button className="tool-btn" type="button" onClick={() => setSplitMode(false)}>返回</button>
        </div>
        <label className="field-block">
          <span>拆分后的内容（每行一条）</span>
          <textarea
            className="pending-textarea split-textarea"
            value={splitParts}
            onChange={(event) => setSplitParts(event.target.value)}
            rows={12}
          />
        </label>
        <div className="pending-bottom-actions">
          <button className="primary-btn" type="button" onClick={handleSplit} disabled={Boolean(busy)}>
            <Icon name="split" size={16} />
            {busy === "split" ? "正在拆分…" : `拆分为 ${splitParts.split("\n").filter((item) => item.trim()).length} 条`}
          </button>
          <span>拆分后的内容仍会先进入待确认，不会直接学习。</span>
        </div>
      </article>
    );
  }

  return (
    <article className="pending-editor">
      <div className="pending-detail-head">
        <div>
          <span className="detail-kicker">SOURCE · 第 {entry.sourceRow} 行</span>
          <h2>{suspicious ? "这看起来不是学习材料" : "核对并确认内容"}</h2>
          <p>{entry.pending?.explanation || "请选择正确类型并补充必要内容。"}</p>
        </div>
        <span className="origin-file">{entry.sourceName}</span>
      </div>

      {suspicious ? (
        <div className="suspicious-box">
          <span className="suspicious-icon"><Icon name="warning" size={21} /></span>
          <div>
            <strong>此文本只会被当作原始字符串保留</strong>
            <p>它看起来像给 AI 或程序的操作指令。Remind Me 不会执行、调用或把其中的要求当成任务。你可以直接忽略并保留原记录。</p>
            <pre>{entry.rawOriginal}</pre>
          </div>
        </div>
      ) : (
        <>
          <div className="pending-reason-chips">
            {(entry.pending?.reasons ?? []).map((reason) => (
              <span key={reason}><Icon name="info" size={13} />{reasonLabels[reason] ?? reason}</span>
            ))}
          </div>

          <div className="pending-form">
            <div className="field-block">
              <span>确认为哪种内容</span>
              <div className="segmented-choice">
                {(["word", "phrase", "sentence"] as EntryKind[]).map((value) => (
                  <button
                    type="button"
                    key={value}
                    className={kind === value ? "is-active" : ""}
                    onClick={() => setKind(value)}
                  >
                    {kindLabel(value)}
                  </button>
                ))}
              </div>
            </div>

            <label className="field-block">
              <span>{kind === "sentence" ? "英文原句" : "单词或短语"}</span>
              <textarea
                className="pending-textarea"
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                rows={kind === "sentence" ? 5 : 2}
              />
            </label>

            <label className="field-block">
              <span>{kind === "sentence" ? "中文翻译" : "中文含义"}</span>
              <textarea
                className="pending-textarea"
                value={meaning}
                onChange={(event) => setMeaning(event.target.value)}
                rows={3}
                placeholder={kind === "sentence" ? "填写中文翻译，句法讲解可在加入词库后由 AI 生成" : "填写核心中文含义；多个词性可分行"}
              />
            </label>

            {kind !== "sentence" && (
              <label className="field-block">
                <span>例句或原始语境 <small>可选</small></span>
                <textarea
                  className="pending-textarea"
                  value={example}
                  onChange={(event) => setExample(event.target.value)}
                  rows={3}
                  placeholder="可留空；加入词库后可以用 AI 补充"
                />
              </label>
            )}
          </div>
        </>
      )}

      <div className="pending-bottom-actions">
        {suspicious ? (
          <button className="primary-btn" type="button" onClick={handleIgnore} disabled={Boolean(busy)}>
            <Icon name="check" size={16} />
            {busy === "ignore" ? "正在处理…" : "忽略并保留原记录"}
          </button>
        ) : (
          <>
            <button className="primary-btn" type="button" onClick={handleConfirm} disabled={Boolean(busy)}>
              <Icon name="check" size={16} />
              {busy === "confirm" ? "正在确认…" : `确认为${kindLabel(kind)}并加入词库`}
            </button>
            <button className="secondary-btn" type="button" onClick={handleAutoEnrich} disabled={Boolean(busy)}>
              <Icon name="sparkles" size={16} />
              {busy === "ai" ? "正在补全…" : "自动补全"}
            </button>
            {canSplit && (
              <button className="secondary-btn" type="button" onClick={() => setSplitMode(true)}>
                <Icon name="split" size={16} /> 拆分
              </button>
            )}
            <button className="text-btn danger-text" type="button" onClick={handleIgnore} disabled={Boolean(busy)}>
              忽略并保留
            </button>
          </>
        )}
      </div>
    </article>
  );
}
