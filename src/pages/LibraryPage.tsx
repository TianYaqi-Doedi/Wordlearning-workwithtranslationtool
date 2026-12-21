import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { db, getSettings } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { formatDate } from "../lib/id";
import { meaningSummary } from "../lib/text";
import {
  deleteEntry,
  describeOrigin,
  enrichOneEntry,
  saveEntryDraft,
  toggleEntrySuspended
} from "../services";
import type {
  ContentOrigin,
  Entry,
  EntryDraft,
  EntryKind,
  Example,
  Meaning,
  SyntaxNote
} from "../types";

type KindFilter = "all" | EntryKind;
type StateFilter = "all" | "new" | "learning" | "mastered" | "suspended";
type OriginFilter = "all" | "source" | "dictionary" | "ai" | "user" | "needs";

function kindLabel(kind: EntryKind): string {
  if (kind === "word") return "单词";
  if (kind === "phrase") return "短语";
  return "句子";
}

function stateLabel(state: Entry["state"]): string {
  if (state === "new") return "新词";
  if (state === "learning") return "学习中";
  if (state === "mastered") return "已掌握";
  if (state === "suspended") return "已暂停";
  if (state === "pending") return "待确认";
  return "已忽略";
}

function getOrigins(entry: Entry): Array<ContentOrigin | "empty"> {
  const values: Array<ContentOrigin | "empty"> = [
    entry.phoneticOrigin,
    entry.noteOrigin,
    ...entry.meanings.map((meaning) => meaning.origin),
    ...entry.examples.map((example) => example.origin)
  ];
  if (entry.sentence) {
    values.push(
      entry.sentence.translationOrigin,
      entry.sentence.mainClauseOrigin,
      entry.sentence.syntaxOrigin
    );
  }
  return values;
}

function matchesOrigin(entry: Entry, filter: OriginFilter): boolean {
  if (filter === "all") return true;
  const origins = getOrigins(entry);
  if (filter === "needs") return origins.includes("empty") || entry.contentStatus !== "ready";
  return origins.includes(filter);
}

function hasAi(entry: Entry): boolean {
  return getOrigins(entry).includes("ai");
}

function needsAnnotation(entry: Entry): boolean {
  if (entry.kind === "sentence") {
    return Boolean(
      !entry.sentence?.translation.trim() ||
      !entry.sentence?.mainClause.trim() ||
      !entry.sentence?.syntaxNotes.length
    );
  }
  return Boolean(
    !entry.phonetic.trim() ||
    !entry.meanings.length ||
    !entry.note.trim() ||
    !entry.collocations.length ||
    !entry.examples.length
  );
}

export function LibraryPage({ initialEntryId }: { initialEntryId?: string }) {
  const { showToast } = useToast();
  const entries = useLiveQuery(() => db.entries.toArray(), []) ?? [];
  const settings = useLiveQuery(() => getSettings(), []);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [state, setState] = useState<StateFilter>("all");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [selectedId, setSelectedId] = useState(initialEntryId ?? "");
  const [aiProgress, setAiProgress] = useState<{ done: number; total: number } | null>(null);

  const libraryEntries = useMemo(
    () =>
      entries
        .filter((entry) => !["pending", "ignored"].includes(entry.state))
        .sort((a, b) => a.term.localeCompare(b.term, "en")),
    [entries]
  );

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return libraryEntries.filter((entry) => {
      if (kind !== "all" && entry.kind !== kind) return false;
      if (state !== "all" && entry.state !== state) return false;
      if (!matchesOrigin(entry, origin)) return false;
      if (!query) return true;
      const haystack = [
        entry.term,
        entry.rawMeaning,
        entry.note,
        ...entry.meanings.map((meaning) => `${meaning.pos} ${meaning.text}`),
        ...entry.examples.flatMap((example) => [example.en, example.zh]),
        entry.sentence?.translation ?? "",
        entry.sentence?.mainClause ?? "",
        ...(entry.sentence?.syntaxNotes.flatMap((note) => [
          note.expression,
          note.meaning,
          note.role,
          note.usage
        ]) ?? [])
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [libraryEntries, search, kind, state, origin]);

  useEffect(() => {
    if (initialEntryId) setSelectedId(initialEntryId);
  }, [initialEntryId]);

  useEffect(() => {
    if (!filtered.length) {
      setSelectedId("");
      return;
    }
    if (!filtered.some((entry) => entry.id === selectedId)) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  const selected = filtered.find((entry) => entry.id === selectedId) ?? null;
  const counts = {
    all: libraryEntries.length,
    word: libraryEntries.filter((entry) => entry.kind === "word").length,
    phrase: libraryEntries.filter((entry) => entry.kind === "phrase").length,
    sentence: libraryEntries.filter((entry) => entry.kind === "sentence").length
  };

  async function annotateAll() {
    if (!settings?.ai.baseUrl.trim() || !settings.ai.model.trim()) {
      showToast("请先在“设置 → AI 补全”中填写服务地址和模型。", "error");
      return;
    }
    const targets = libraryEntries.filter(needsAnnotation);
    if (!targets.length) {
      showToast("正式词库中的词条都已有完整注释，没有需要补全的内容。", "default");
      return;
    }
    const confirmed = window.confirm(
      `将使用已配置的模型「${settings.ai.model}」依次注释 ${targets.length} 条词条，可能产生服务调用费用。已有内容不会被覆盖。确定继续吗？`
    );
    if (!confirmed) return;
    setAiProgress({ done: 0, total: targets.length });
    let changed = 0;
    const errors: string[] = [];
    for (let index = 0; index < targets.length; index += 1) {
      try {
        const result = await enrichOneEntry(targets[index].id, { useAI: true, forceAI: true });
        if (result.changed) changed += 1;
      } catch (caught) {
        errors.push(caught instanceof Error ? caught.message : "AI 注释失败");
      }
      setAiProgress({ done: index + 1, total: targets.length });
    }
    setAiProgress(null);
    showToast(
      `AI 注释完成：处理 ${targets.length} 条，补充 ${changed} 条${errors.length ? `，${errors.length} 条失败` : "。"}`,
      errors.length ? "default" : "success"
    );
  }

  return (
    <div className="page library-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">LIBRARY</p>
          <h1 className="page-title">词库</h1>
          <p className="page-subtitle">
            共 {counts.all} 条 · {counts.word} 个单词 · {counts.phrase} 个短语 · {counts.sentence} 个句子
          </p>
        </div>
        {libraryEntries.length > 0 && (
          <div className="library-global-actions">
            <button
              className="secondary-btn"
              type="button"
              onClick={() => void annotateAll()}
              disabled={Boolean(aiProgress)}
              title="为正式词库中缺少音标、含义、例句、翻译或句法讲解的词条批量调用已配置的 AI"
            >
              <Icon name="sparkles" size={16} />
              {aiProgress ? `正在注释 ${aiProgress.done} / ${aiProgress.total}` : "AI 注释全部"}
            </button>
          </div>
        )}
      </header>

      {aiProgress && (
        <div className="batch-ai-progress" role="status">
          <span><Icon name="sparkles" size={16} /> 正在依次补全不完整的注释，请不要关闭页面</span>
          <strong>{aiProgress.done} / {aiProgress.total}</strong>
          <i><b style={{ width: `${(aiProgress.done / Math.max(1, aiProgress.total)) * 100}%` }} /></i>
        </div>
      )}

      {libraryEntries.length === 0 ? (
        <section className="empty-panel paper-panel">
          <span className="empty-mark"><Icon name="library" size={28} /></span>
          <h2>词库还是空的</h2>
          <p>导入 CSV 后，单词、短语和句子会按统一格式显示在这里。</p>
        </section>
      ) : (
        <div className="library-workspace paper-panel">
          <aside className="library-browser">
            <div className="library-search">
              <Icon name="search" size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索单词、含义、例句或讲解"
                aria-label="搜索词库"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} aria-label="清除搜索">
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
            <div className="kind-tabs" role="tablist" aria-label="内容类型">
              {([
                ["all", "全部"],
                ["word", "单词"],
                ["phrase", "短语"],
                ["sentence", "句子"]
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={kind === value}
                  className={kind === value ? "is-active" : ""}
                  onClick={() => setKind(value)}
                >
                  {label}<span>{counts[value]}</span>
                </button>
              ))}
            </div>
            <div className="library-filters">
              <label>
                <span>状态</span>
                <select value={state} onChange={(event) => setState(event.target.value as StateFilter)}>
                  <option value="all">全部状态</option>
                  <option value="new">新词</option>
                  <option value="learning">学习中</option>
                  <option value="mastered">已掌握</option>
                  <option value="suspended">已暂停</option>
                </select>
              </label>
              <label>
                <span>来源</span>
                <select value={origin} onChange={(event) => setOrigin(event.target.value as OriginFilter)}>
                  <option value="all">全部来源</option>
                  <option value="source">原始内容</option>
                  <option value="dictionary">词典补充</option>
                  <option value="ai">AI 补充</option>
                  <option value="user">我的修改</option>
                  <option value="needs">待补充</option>
                </select>
              </label>
            </div>
            <div className="library-list-meta">
              <span>{filtered.length} 条结果</span>
              <span>按字母排序</span>
            </div>
            <div className="library-list">
              {filtered.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={`library-row ${entry.id === selectedId ? "is-active" : ""}`}
                  onClick={() => setSelectedId(entry.id)}
                >
                  <span className="library-row-top">
                    <span className={`kind-chip kind-${entry.kind}`}>{kindLabel(entry.kind)}</span>
                    {hasAi(entry) && <span className="ai-dot" title="包含 AI 补充" />}
                    <span className="row-state">{stateLabel(entry.state)}</span>
                  </span>
                  <strong>{entry.term}</strong>
                  <span className="library-row-summary">{meaningSummary(entry)}</span>
                </button>
              ))}
              {!filtered.length && (
                <div className="list-empty">
                  <Icon name="search" size={22} />
                  <p>没有符合条件的词条</p>
                  <button className="text-btn" type="button" onClick={() => {
                    setSearch("");
                    setKind("all");
                    setState("all");
                    setOrigin("all");
                  }}>清除筛选</button>
                </div>
              )}
            </div>
          </aside>

          <section className="library-detail">
            {selected ? (
              <EntryDetail key={selected.id} entry={selected} />
            ) : (
              <div className="detail-empty">选择左侧词条查看完整内容</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function EntryDetail({ entry }: { entry: Entry }) {
  const { showToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  async function handleEnrich() {
    setEnriching(true);
    try {
      const result = await enrichOneEntry(entry.id, { useAI: true, forceAI: true });
      showToast(result.message, result.changed ? "success" : "default");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "AI 补充失败。", "error");
    } finally {
      setEnriching(false);
    }
  }

  async function handleSuspend() {
    try {
      const next = await toggleEntrySuspended(entry.id);
      showToast(next.state === "suspended" ? "已暂停这一条，不再进入学习队列。" : "已恢复学习。", "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "操作失败。", "error");
    }
  }

  async function handleDelete() {
    if (!window.confirm(`永久删除「${entry.term}」及它的复习记录？此操作无法撤销。`)) return;
    await deleteEntry(entry.id);
    showToast("词条已删除。", "success");
  }

  function speak() {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器不支持系统语音朗读。", "error");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(entry.term);
    utterance.lang = "en-GB";
    utterance.rate = 0.84;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  if (editing) {
    return <EntryEditor entry={entry} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />;
  }

  const isSentence = entry.kind === "sentence";
  return (
    <article className="entry-detail">
      <div className="detail-toolbar">
        <div className="detail-badges">
          <span className={`kind-chip kind-${entry.kind}`}>{kindLabel(entry.kind)}</span>
          <span className={`state-chip state-${entry.state}`}>{stateLabel(entry.state)}</span>
          {entry.contentStatus !== "ready" && <span className="needs-chip">部分待补充</span>}
        </div>
        <div className="detail-actions">
          <button className="tool-btn accent" type="button" onClick={handleEnrich} disabled={enriching}>
            <Icon name="sparkles" size={15} />
            {enriching ? "正在补充…" : "AI 注释"}
          </button>
          <button className="tool-btn" type="button" onClick={() => setEditing(true)}>
            <Icon name="edit" size={15} /> 编辑
          </button>
          <button className="tool-btn icon-only" type="button" onClick={handleSuspend} title={entry.state === "suspended" ? "恢复学习" : "暂停学习"}>
            <Icon name={entry.state === "suspended" ? "play" : "pause"} size={15} />
          </button>
          <button className="tool-btn icon-only danger" type="button" onClick={handleDelete} title="删除">
            <Icon name="trash" size={15} />
          </button>
        </div>
      </div>

      {isSentence ? (
        <div className="detail-content sentence-detail">
          <p className="detail-kicker">SENTENCE · 句法学习</p>
          <h2 className="sentence-original">{entry.term}</h2>
          <div className="detail-section translation-section">
            <div className="section-label">中文翻译 {sourceBadge(entry.sentence?.translationOrigin)}</div>
            <p className={entry.sentence?.translation ? "translation-text" : "missing-text"}>
              {entry.sentence?.translation || "尚未补充中文翻译"}
            </p>
          </div>
          <div className="detail-section">
            <div className="section-label">句子主干 {sourceBadge(entry.sentence?.mainClauseOrigin)}</div>
            <p className={entry.sentence?.mainClause ? "main-clause" : "missing-text"}>
              {entry.sentence?.mainClause || "尚未提取句子主干"}
            </p>
          </div>
          <div className="detail-section">
            <div className="section-label">常用但特殊的表达 {sourceBadge(entry.sentence?.syntaxOrigin)}</div>
            {entry.sentence?.syntaxNotes.length ? (
              <div className="syntax-detail-list">
                {entry.sentence.syntaxNotes.map((note, index) => (
                  <div className="syntax-detail-card" key={note.id}>
                    <span className="syntax-number">{String(index + 1).padStart(2, "0")}</span>
                    <div>
                      <strong>{note.expression}</strong>
                      <p>{note.meaning}</p>
                      <dl>
                        <div><dt>语法作用</dt><dd>{note.role}</dd></div>
                        {note.usage && <div><dt>可迁移用法</dt><dd>{note.usage}</dd></div>}
                      </dl>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="missing-box">
                <Icon name="sparkles" size={17} />
                <span>还没有句法讲解。点击右上角“AI 注释”，程序会结合原句找出值得学习的表达。</span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="detail-content word-detail">
          <p className="detail-kicker">{entry.kind === "word" ? "WORD" : "PHRASE"} · 词汇学习</p>
          <div className="detail-word-line">
            <h2>{entry.term}</h2>
            <button className={`speak-btn ${speaking ? "is-speaking" : ""}`} type="button" onClick={speak} aria-label="播放发音">
              <Icon name="volume" size={16} />
            </button>
          </div>
          {(entry.phonetic || entry.rawMeaning) && (
            <div className="detail-phonetic-row">
              {entry.phonetic && <span>{entry.phonetic}</span>}
              {entry.phonetic && <span className="origin-tag">{describeOrigin(entry.phoneticOrigin)}</span>}
            </div>
          )}

          <div className="detail-section">
            <div className="section-label">核心含义</div>
            {entry.meanings.length ? (
              <div className="meaning-detail-list">
                {entry.meanings.map((meaning) => (
                  <div className="meaning-detail-row" key={meaning.id}>
                    {meaning.pos && <span className="pos-pill">{meaning.pos}</span>}
                    <p>{meaning.text}</p>
                    {sourceBadge(meaning.origin)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="missing-box">
                <Icon name="warning" size={17} />
                <span>中文含义尚未补充。可以点击“AI 注释”，或进入编辑手动填写。</span>
              </div>
            )}
          </div>

          {entry.note && (
            <div className="detail-note">
              <span className="section-label">用法提示 {sourceBadge(entry.noteOrigin)}</span>
              <p>{entry.note}</p>
            </div>
          )}

          {entry.collocations.length > 0 && (
            <div className="detail-section">
              <div className="section-label">常见搭配</div>
              <div className="collocation-cloud">
                {entry.collocations.map((item) => <span key={item}>{item}</span>)}
              </div>
            </div>
          )}

          <div className="detail-section">
            <div className="section-label">例句与翻译</div>
            {entry.examples.length ? (
              <div className="example-detail-list">
                {entry.examples.map((example) => (
                  <div className="example-detail-card" key={example.id}>
                    <p className="example-en">{example.en}</p>
                    {example.zh && <p className="example-cn">{example.zh}</p>}
                    {sourceBadge(example.origin)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="missing-box subtle">
                <Icon name="info" size={17} />
                <span>暂无例句。点击“AI 注释”可以生成语境自然的例句与中文翻译。</span>
              </div>
            )}
          </div>
        </div>
      )}

      <footer className="detail-footer">
        <span>来源：{entry.sourceName || "手动添加"} · 第 {entry.sourceRow} 行</span>
        <span>最近更新：{formatDate(entry.updatedAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
      </footer>
    </article>
  );
}

function sourceBadge(origin?: ContentOrigin | "empty") {
  if (!origin || origin === "empty") return null;
  const tone = origin === "ai" ? "ai" : origin === "dictionary" ? "dictionary" : origin === "user" ? "user" : "source";
  return <span className={`origin-tag ${tone}`}>{describeOrigin(origin)}</span>;
}

function encodeMeanings(meanings: Meaning[]): string {
  return meanings.map((meaning) => `${meaning.pos} | ${meaning.text}`).join("\n");
}

function decodeMeanings(value: string): Meaning[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [first, ...rest] = line.split("|");
      const hasPipe = rest.length > 0;
      return {
        id: `edit_m_${Date.now()}_${index}`,
        pos: hasPipe ? first.trim() : "",
        text: hasPipe ? rest.join("|").trim() : first.trim(),
        origin: "user" as const
      };
    });
}

function encodeExamples(examples: Example[]): string {
  return examples.map((example) => `${example.en}${example.zh ? ` | ${example.zh}` : ""}`).join("\n");
}

function decodeExamples(value: string): Example[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const parts = line.split("|");
      return {
        id: `edit_e_${Date.now()}_${index}`,
        en: parts[0].trim(),
        zh: parts.slice(1).join("|").trim(),
        origin: "user" as const
      };
    });
}

function encodeSyntax(notes: SyntaxNote[]): string {
  return notes.map((note) => [note.expression, note.meaning, note.role, note.usage].join(" | ")).join("\n");
}

function decodeSyntax(value: string): SyntaxNote[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [expression = "", meaning = "", role = "", ...usage] = line.split("|").map((part) => part.trim());
      return {
        id: `edit_syn_${Date.now()}_${index}`,
        expression,
        meaning,
        role,
        usage: usage.join(" | ")
      };
    })
    .filter((note) => note.expression && note.meaning);
}

function EntryEditor({
  entry,
  onCancel,
  onSaved
}: {
  entry: Entry;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { showToast } = useToast();
  const [kind, setKind] = useState<EntryKind>(entry.kind);
  const [term, setTerm] = useState(entry.term);
  const [phonetic, setPhonetic] = useState(entry.phonetic);
  const [meaningsText, setMeaningsText] = useState(encodeMeanings(entry.meanings));
  const [examplesText, setExamplesText] = useState(encodeExamples(entry.examples));
  const [note, setNote] = useState(entry.note);
  const [collocationsText, setCollocationsText] = useState(entry.collocations.join("\n"));
  const [translation, setTranslation] = useState(entry.sentence?.translation ?? "");
  const [mainClause, setMainClause] = useState(entry.sentence?.mainClause ?? "");
  const [syntaxText, setSyntaxText] = useState(encodeSyntax(entry.sentence?.syntaxNotes ?? []));
  const [tagsText, setTagsText] = useState(entry.tags.join(", "));
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!term.trim()) {
      showToast("英文词条不能为空。", "error");
      return;
    }
    setSaving(true);
    try {
      const meanings = decodeMeanings(meaningsText);
      const examples = decodeExamples(examplesText);
      const draft: EntryDraft = {
        kind,
        term,
        phonetic,
        meanings,
        examples,
        note,
        collocations: collocationsText.split("\n").map((item) => item.trim()).filter(Boolean),
        sentence:
          kind === "sentence"
            ? {
                translation: translation.trim(),
                translationOrigin: translation.trim() ? "user" : "empty",
                mainClause: mainClause.trim(),
                mainClauseOrigin: mainClause.trim() ? "user" : "empty",
                syntaxNotes: decodeSyntax(syntaxText),
                syntaxOrigin: decodeSyntax(syntaxText).length ? "user" : "empty"
              }
            : undefined,
        tags: tagsText.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
      };
      await saveEntryDraft(entry.id, kind, draft);
      showToast("修改已保存，复习进度保持不变。", "success");
      onSaved();
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "保存失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="entry-detail editor-detail">
      <div className="detail-toolbar">
        <div>
          <span className="editor-title">编辑词条</span>
          <small>内容与复习记录分开保存，修改不会重置学习进度。</small>
        </div>
        <div className="detail-actions">
          <button className="tool-btn" type="button" onClick={onCancel}>取消</button>
          <button className="primary-btn compact" type="button" onClick={handleSave} disabled={saving}>
            <Icon name="save" size={15} /> {saving ? "正在保存…" : "保存修改"}
          </button>
        </div>
      </div>
      <div className="editor-form">
        <div className="form-row two">
          <label>
            <span>内容类型</span>
            <select value={kind} onChange={(event) => setKind(event.target.value as EntryKind)}>
              <option value="word">单词</option>
              <option value="phrase">短语</option>
              <option value="sentence">句子</option>
            </select>
          </label>
          <label>
            <span>标签（逗号分隔）</span>
            <input value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder="例如：学术英语, 社会学" />
          </label>
        </div>
        <label>
          <span>{kind === "sentence" ? "英文原句" : "单词或短语"}</span>
          <input className="term-input" value={term} onChange={(event) => setTerm(event.target.value)} />
        </label>
        {kind === "sentence" ? (
          <>
            <label>
              <span>中文翻译</span>
              <textarea value={translation} onChange={(event) => setTranslation(event.target.value)} rows={3} placeholder="输入准确、自然的中文翻译" />
            </label>
            <label>
              <span>句子主干</span>
              <textarea value={mainClause} onChange={(event) => setMainClause(event.target.value)} rows={3} placeholder="说明主语、谓语、宾语及主要从句" />
            </label>
            <label>
              <span>常用但特殊的表达</span>
              <small>每行一个，格式：原句表达 | 语境含义 | 语法作用 | 可迁移用法</small>
              <textarea className="mono-area" value={syntaxText} onChange={(event) => setSyntaxText(event.target.value)} rows={7} placeholder="arising out of | 源于，由……产生 | 现在分词短语，补充说明 knowledge | 常用于说明现象或结果的来源" />
            </label>
          </>
        ) : (
          <>
            <label>
              <span>音标</span>
              <input value={phonetic} onChange={(event) => setPhonetic(event.target.value)} placeholder="/ɪsˈtʃuː/" />
            </label>
            <label>
              <span>全部中文含义</span>
              <small>每行一个，格式：词性 | 含义</small>
              <textarea className="mono-area" value={meaningsText} onChange={(event) => setMeaningsText(event.target.value)} rows={5} />
            </label>
            <label>
              <span>用法提示</span>
              <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
            </label>
            <label>
              <span>常见搭配</span>
              <small>每行一个</small>
              <textarea value={collocationsText} onChange={(event) => setCollocationsText(event.target.value)} rows={3} />
            </label>
            <label>
              <span>例句与翻译</span>
              <small>每行一个，格式：English sentence | 中文翻译</small>
              <textarea className="mono-area" value={examplesText} onChange={(event) => setExamplesText(event.target.value)} rows={5} />
            </label>
          </>
        )}
      </div>
    </article>
  );
}
