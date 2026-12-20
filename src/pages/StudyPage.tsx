import { useEffect, useRef, useState } from "react";
import { db } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { coreMeaning } from "../lib/text";
import { getPreviewIntervals, getStudyQueue, reviewCard } from "../services";
import type { Entry, LearningCard, ReviewLog } from "../types";

interface QueueItem {
  card: LearningCard;
  entry: Entry;
}

const ratingDefinitions: Array<{
  rating: 1 | 2 | 3 | 4;
  key: string;
  label: string;
  tone: string;
}> = [
  { rating: 1, key: "1", label: "忘记", tone: "again" },
  { rating: 2, key: "2", label: "模糊", tone: "hard" },
  { rating: 3, key: "3", label: "认识", tone: "good" },
  { rating: 4, key: "4", label: "太简单", tone: "easy" }
];

function kindLabel(kind: Entry["kind"]): string {
  if (kind === "word") return "单词";
  if (kind === "phrase") return "短语";
  return "句子";
}

export function StudyPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [completed, setCompleted] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [intervals, setIntervals] = useState<Record<1 | 2 | 3 | 4, string>>({
    1: "即将",
    2: "稍后",
    3: "稍后",
    4: "稍后"
  });
  const [sessionLogs, setSessionLogs] = useState<ReviewLog[]>([]);
  const startedAtRef = useRef(performance.now());
  const sessionStartedAt = useRef(Date.now());

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cards = await getStudyQueue();
        const entries = await Promise.all(cards.map((card) => db.entries.get(card.entryId)));
        if (!active) return;
        const items: QueueItem[] = [];
        cards.forEach((card, index) => {
          const entry = entries[index];
          if (entry) items.push({ card, entry });
        });
        setQueue(items);
        setSessionTotal(items.length);
        setLoading(false);
        startedAtRef.current = performance.now();
        sessionStartedAt.current = Date.now();
      } catch (caught) {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "无法开始学习。");
        setLoading(false);
      }
    })();
    return () => {
      active = false;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  const current = queue[0];

  useEffect(() => {
    if (!revealed || !current) return;
    let active = true;
    getPreviewIntervals(current.card)
      .then((value) => {
        if (active) setIntervals(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [revealed, current]);

  async function handleRating(rating: 1 | 2 | 3 | 4) {
    if (!revealed || !current || busy) return;
    setBusy(true);
    try {
      const elapsedMs = performance.now() - startedAtRef.current;
      const result = await reviewCard(current.card.id, rating, elapsedMs);
      const definition = ratingDefinitions.find((item) => item.rating === rating)!;
      const hint = intervals[rating];
      setSessionLogs((logs) => [
        ...logs,
        {
          id: `session_${Date.now()}`,
          cardId: current.card.id,
          entryId: current.entry.id,
          rating,
          elapsedMs,
          reviewedAt: new Date().toISOString(),
          dueAt: result.nextDueAt,
          scheduledDays: result.card.fsrs.scheduledDays,
          prevState: current.card.fsrsState,
          newState: result.card.fsrsState,
          source: "local"
        }
      ]);
      showToast(`已记录「${definition.label}」· 下次复习：${hint}`, "success");
      setQueue((items) => items.slice(1));
      setCompleted((value) => value + 1);
      setRevealed(false);
      setSpeaking(false);
      startedAtRef.current = performance.now();
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "保存复习记录失败。", "error");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select")) return;
      if (event.key === "Escape") {
        onNavigate("today");
        return;
      }
      if (!current) return;
      if (event.code === "Space" && !revealed) {
        event.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && ["1", "2", "3", "4"].includes(event.key)) {
        event.preventDefault();
        void handleRating(Number(event.key) as 1 | 2 | 3 | 4);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function speak(text: string) {
    if (!("speechSynthesis" in window)) {
      showToast("当前浏览器不支持系统语音朗读。", "error");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-GB";
    utterance.rate = 0.84;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  if (loading) {
    return <div className="study-page"><div className="page-loading">正在准备今日队列…</div></div>;
  }

  if (error) {
    return (
      <div className="study-page">
        <div className="study-empty">
          <span className="empty-mark error"><Icon name="warning" size={28} /></span>
          <h1>未能开始学习</h1>
          <p>{error}</p>
          <button className="primary-btn" type="button" onClick={() => onNavigate("today")}>返回今日</button>
        </div>
      </div>
    );
  }

  if (!current) {
    const durationMinutes = Math.max(1, Math.round((Date.now() - sessionStartedAt.current) / 60_000));
    const passed = sessionLogs.filter((log) => log.rating >= 3).length;
    return (
      <div className="study-page">
        <header className="study-topbar">
          <button className="back-btn" type="button" onClick={() => onNavigate("today")}>
            <Icon name="back" size={17} /> 返回今日
          </button>
          <div className="session-progress">
            <div className="session-meta"><span>今日学习</span><span>{sessionTotal} / {sessionTotal}</span></div>
            <div className="progress-track"><div className="progress-fill" style={{ width: "100%" }} /></div>
          </div>
          <div />
        </header>
        <div className="study-empty">
          <span className="empty-mark success"><Icon name="check" size={30} /></span>
          <p className="eyebrow">{sessionTotal ? "SESSION COMPLETE" : "NOTHING DUE"}</p>
          <h1>{sessionTotal ? "今日学习完成。" : "此刻没有到期卡片。"}</h1>
          <p>
            {sessionTotal
              ? `完成 ${sessionTotal} 张，回忆顺利 ${passed} 张，用时约 ${durationMinutes} 分钟。复习时间已经按 FSRS 安排。`
              : "可以去词库补全内容，或者稍后回来。新的学习内容不会因为导入更新而重置。"}
          </p>
          <div className="empty-actions">
            <button className="primary-btn" type="button" onClick={() => onNavigate("today")}>返回今日</button>
            <button className="secondary-btn" type="button" onClick={() => onNavigate("library")}>打开词库</button>
          </div>
        </div>
      </div>
    );
  }

  const { entry } = current;
  const isSentence = entry.kind === "sentence";
  const position = Math.min(completed + 1, sessionTotal);
  const longWord = entry.term.length > 14 || entry.kind === "phrase";

  return (
    <div className="study-page">
      <header className="study-topbar">
        <button className="back-btn" type="button" onClick={() => onNavigate("today")}>
          <Icon name="back" size={17} /> 返回今日
        </button>
        <div className="session-progress">
          <div className="session-meta">
            <span>今日学习</span>
            <span>{position} / {sessionTotal}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${(position / Math.max(1, sessionTotal)) * 100}%` }} />
          </div>
        </div>
        <div className="study-top-right"><span className="prototype-pill">FSRS 复习</span></div>
      </header>

      <div className="study-stage">
        <div className="study-wrap">
          <article className={`study-card ${revealed ? "is-revealed" : ""}`}>
            <div className="card-topline">
              <div className="card-tags">
                <span className={`type-pill ${current.card.scheduleStatus === "new" ? "" : "review"}`}>
                  {current.card.scheduleStatus === "new" ? "新学" : "复习"}
                </span>
                <span className="meta-pill">{kindLabel(entry.kind)}</span>
                {entry.tags.slice(0, 1).map((tag) => <span className="meta-pill" key={tag}>{tag}</span>)}
              </div>
              <span className="card-index">词卡 {String(position).padStart(2, "0")}</span>
            </div>

            <div className={`question-zone ${isSentence ? "is-sentence" : ""}`}>
              <h2 className={`word ${isSentence ? "sentence-text" : longWord ? "is-long" : ""}`}>{entry.term}</h2>
              {entry.phonetic && (
                <div className="pronunciation-row">
                  <span className="phonetic">{entry.phonetic}</span>
                  <button
                    className={`speak-btn ${speaking ? "is-speaking" : ""}`}
                    type="button"
                    onClick={() => speak(entry.term)}
                    aria-label="播放英文发音"
                    title="播放发音"
                  >
                    <Icon name="volume" size={16} />
                  </button>
                </div>
              )}
            </div>

            {!revealed ? (
              <div className="recall-zone">
                <span className="recall-rule" />
                <h3 className="recall-title">
                  {isSentence ? "先理解句意，留意常用而特殊的表达" : "先在心里回想它的意思"}
                </h3>
                <button className="reveal-btn" type="button" onClick={() => setRevealed(true)}>
                  显示{isSentence ? "翻译与讲解" : "释义"}
                  <kbd>Space</kbd>
                </button>
              </div>
            ) : isSentence ? (
              <div className="answer-zone sentence-answer">
                <div className="answer-block">
                  <div className="answer-label">中文翻译</div>
                  <p className="definition sentence-translation">{entry.sentence?.translation || "翻译待补充"}</p>
                </div>
                <div className="answer-block compact">
                  <div className="answer-label">句子主干</div>
                  <p className="main-clause">{entry.sentence?.mainClause || "句子主干待补充"}</p>
                </div>
                <div className="syntax-section">
                  <div className="answer-label">常用但特殊的表达</div>
                  {entry.sentence?.syntaxNotes.length ? (
                    <div className="syntax-grid">
                      {entry.sentence.syntaxNotes.slice(0, 5).map((note) => (
                        <div className="syntax-note" key={note.id}>
                          <strong>{note.expression}</strong>
                          <p>{note.meaning}</p>
                          <span><b>作用</b>{note.role}</span>
                          {note.usage && <span><b>迁移</b>{note.usage}</span>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="missing-inline">句法讲解尚未补充，可先完成评分，稍后在词库中使用 AI 补充。</p>
                  )}
                </div>
                <RatingRow
                  intervals={intervals}
                  busy={busy}
                  onRate={handleRating}
                />
              </div>
            ) : (
              <div className="answer-zone">
                <div className="answer-heading">
                  {entry.meanings[0]?.pos && <span className="pos-badge">{entry.meanings[0].pos}</span>}
                  <div className="meaning-list">
                    {entry.meanings.length ? (
                      entry.meanings.slice(0, 4).map((meaning) => (
                        <div className="meaning-row" key={meaning.id}>
                          {entry.meanings.length > 1 && meaning.pos && <span className="meaning-pos">{meaning.pos}</span>}
                          <span>{meaning.text}</span>
                          {meaning.origin === "ai" && <b className="ai-mark">AI 补充</b>}
                          {meaning.origin === "dictionary" && <b className="source-mark">词典</b>}
                        </div>
                      ))
                    ) : (
                      <p className="definition">{coreMeaning(entry)}</p>
                    )}
                  </div>
                </div>
                {entry.note && (
                  <p className="nuance"><span>用法提示</span>{entry.note}</p>
                )}
                {entry.collocations.length > 0 && (
                  <div className="collocation-row">
                    {entry.collocations.map((item) => <span key={item}>{item}</span>)}
                  </div>
                )}
                {entry.examples.length > 0 ? (
                  <div className="example-card">
                    <div className="example-label">
                      例句
                      {entry.examples[0].origin === "ai" && <span className="ai-mark"><Icon name="sparkles" size={10} /> AI 补充</span>}
                    </div>
                    <p className="example-en">{entry.examples[0].en}</p>
                    {entry.examples[0].zh && <p className="example-cn">{entry.examples[0].zh}</p>}
                  </div>
                ) : (
                  <div className="example-placeholder">
                    <Icon name="info" size={15} />
                    例句尚未补充，可以在词库中手动编辑或使用 AI 补充。
                  </div>
                )}
                <RatingRow intervals={intervals} busy={busy} onRate={handleRating} />
              </div>
            )}
          </article>
          <div className="keyboard-help">
            <span><kbd>Space</kbd>显示答案</span>
            <span><kbd>1</kbd>–<kbd>4</kbd>评价</span>
            <span><kbd>Esc</kbd>返回今日</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function RatingRow({
  intervals,
  busy,
  onRate
}: {
  intervals: Record<1 | 2 | 3 | 4, string>;
  busy: boolean;
  onRate: (rating: 1 | 2 | 3 | 4) => void;
}) {
  return (
    <div className="rating-row" aria-label="为这次回忆评分">
      {ratingDefinitions.map((item) => (
        <button
          className="rating-btn"
          type="button"
          data-rating={item.tone}
          disabled={busy}
          key={item.rating}
          onClick={() => onRate(item.rating)}
        >
          <i className="rating-dot" />
          <span className="rating-copy">
            <strong>{item.label}</strong>
            <span>{intervals[item.rating]}</span>
          </span>
          <kbd>{item.key}</kbd>
        </button>
      ))}
    </div>
  );
}
