import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { db } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import {
  diffSpelling,
  isSpellingCorrect,
  normalizeSpelling,
  spellingErrorSummary,
  type DiffToken
} from "../lib/spelling";
import {
  getSpellingQueue,
  recordSpellingAttempt,
  reviewCard,
  setCardNeedsRetest
} from "../services";
import type { Entry, LearningCard, SpellingPromptMode } from "../types";

interface QueueItem {
  card: LearningCard;
  entry: Entry;
}

type Phase = "input" | "correcting" | "passed" | "corrected";
type ResultKind = "first-pass" | "retest-pass" | "corrected";

const modeCopy: Record<
  SpellingPromptMode,
  {
    label: string;
    shortLabel: string;
    steps: string[];
    title: string;
    description: string;
  }
> = {
  audio: {
    label: "听音拼写",
    shortLabel: "听音",
    steps: ["发音", "听写", "批改纠错", "词义例句"],
    title: "听发音，拼出这个单词",
    description: "点击发音按钮可以再次播放；拼写正确后才会显示完整词义。"
  },
  meaning: {
    label: "看义拼写",
    shortLabel: "看义",
    steps: ["释义提示", "拼写", "批改纠错", "发音与例句"],
    title: "根据词性和释义，写出完整英文单词",
    description: "这里不会显示单词长度或首字母；拼写正确后再揭示完整词形。"
  }
};

function resultLabel(kind: ResultKind): { title: string; detail: string } {
  if (kind === "retest-pass") {
    return {
      title: "隐藏重测通过",
      detail: "这一次没有看到答案，独立拼写正确。"
    };
  }
  if (kind === "corrected") {
    return {
      title: "纠错已完成",
      detail: "准确拼写一次后，这张卡会在本轮稍后隐藏答案再测一次。"
    };
  }
  return {
    title: "拼写正确",
    detail: "第一次独立拼写就完全正确，已按成功结果安排下次复习。"
  };
}

export function SpellingPage({
  mode,
  onNavigate
}: {
  mode: SpellingPromptMode;
  onNavigate: (page: string) => void;
}) {
  const copy = modeCopy[mode];
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [initialTotal, setInitialTotal] = useState(0);
  const [passed, setPassed] = useState(0);
  const [firstTryPassed, setFirstTryPassed] = useState(0);
  const [attemptCount, setAttemptCount] = useState(0);
  const [phase, setPhase] = useState<Phase>("input");
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [correctionInput, setCorrectionInput] = useState("");
  const [correctionError, setCorrectionError] = useState("");
  const [resultKind, setResultKind] = useState<ResultKind>("first-pass");
  const [reviewedCard, setReviewedCard] = useState<LearningCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [visitKey, setVisitKey] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const correctionRef = useRef<HTMLInputElement>(null);
  const startedAtRef = useRef(performance.now());
  const sessionStartedAt = useRef(Date.now());

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cards = await getSpellingQueue(mode);
        const entries = await Promise.all(cards.map((card) => db.entries.get(card.entryId)));
        if (!active) return;
        const items: QueueItem[] = [];
        cards.forEach((card, index) => {
          const entry = entries[index];
          if (entry) items.push({ card, entry });
        });
        setQueue(items);
        setInitialTotal(items.length);
        setLoading(false);
        sessionStartedAt.current = Date.now();
      } catch (caught) {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "无法准备拼写练习。");
        setLoading(false);
      }
    })();
    return () => {
      active = false;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [mode]);

  const current = queue[0];

  const steps = copy.steps;
  const activeStep =
    phase === "input"
      ? input.trim().length > 0
        ? 1
        : 0
      : phase === "correcting"
        ? 2
        : 3;

  const diff = useMemo(
    () => (phase === "correcting" && current ? diffSpelling(submitted, current.entry.term) : null),
    [phase, submitted, current]
  );

  useEffect(() => {
    if (!current) return;
    setPhase("input");
    setInput("");
    setSubmitted("");
    setCorrectionInput("");
    setCorrectionError("");
    setReviewedCard(null);
    startedAtRef.current = performance.now();
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 80);
    const speechTimer =
      mode === "audio"
        ? window.setTimeout(() => speak(current.entry.term), 360)
        : undefined;
    return () => {
      window.clearTimeout(focusTimer);
      if (speechTimer) window.clearTimeout(speechTimer);
    };
  }, [current?.card.id, visitKey, mode]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onNavigate("today");
        return;
      }
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select");
      if (event.altKey && event.key.toLowerCase() === "r" && current) {
        event.preventDefault();
        speak(current.entry.term);
        return;
      }
      if (event.key === "Enter" && !editing && (phase === "passed" || phase === "corrected")) {
        event.preventDefault();
        handleContinue();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function speak(text: string) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-GB";
    utterance.rate = 0.82;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  async function submitInitial(event: FormEvent) {
    event.preventDefault();
    if (!current || phase !== "input" || busy || !normalizeSpelling(input)) return;
    setBusy(true);
    const card = current.card;
    const entry = current.entry;
    const isRetest = Boolean(card.needsRetest);
    const correct = isSpellingCorrect(input, entry.term);
    const elapsedMs = performance.now() - startedAtRef.current;
    try {
      await recordSpellingAttempt({
        cardId: card.id,
        entryId: entry.id,
        promptMode: mode,
        attemptType: isRetest ? "retest" : "initial",
        userInput: input,
        correctAnswer: entry.term,
        correct,
        elapsedMs
      });
      setAttemptCount((count) => count + 1);
      if (correct) {
        const result = await reviewCard(card.id, 3, elapsedMs);
        const cleanCard = isRetest
          ? await setCardNeedsRetest(card.id, false)
          : result.card;
        setReviewedCard({ ...cleanCard, needsRetest: false });
        setResultKind(isRetest ? "retest-pass" : "first-pass");
        setPhase("passed");
        setPassed((count) => count + 1);
        if (!isRetest) setFirstTryPassed((count) => count + 1);
      } else {
        const flagged = await setCardNeedsRetest(card.id, true);
        setQueue((items) =>
          items.map((item, index) =>
            index === 0 ? { ...item, card: flagged } : item
          )
        );
        setSubmitted(input);
        setCorrectionInput("");
        setCorrectionError("");
        setPhase("correcting");
        window.setTimeout(() => correctionRef.current?.focus(), 80);
      }
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "保存拼写记录失败。", "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitCorrection(event: FormEvent) {
    event.preventDefault();
    if (!current || phase !== "correcting" || busy) return;
    if (!isSpellingCorrect(correctionInput, current.entry.term)) {
      setCorrectionError("还没有完全拼对。请对照上方批改结果，再完整输入一次。");
      correctionRef.current?.focus();
      return;
    }
    setBusy(true);
    const elapsedMs = performance.now() - startedAtRef.current;
    try {
      await recordSpellingAttempt({
        cardId: current.card.id,
        entryId: current.entry.id,
        promptMode: mode,
        attemptType: "correction",
        userInput: correctionInput,
        correctAnswer: current.entry.term,
        correct: true,
        elapsedMs
      });
      setAttemptCount((count) => count + 1);
      const result = await reviewCard(current.card.id, 1, elapsedMs);
      const flagged = await setCardNeedsRetest(result.card.id, true);
      setReviewedCard({ ...result.card, ...flagged, needsRetest: true });
      setResultKind("corrected");
      setPhase("corrected");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "保存纠错记录失败。", "error");
    } finally {
      setBusy(false);
    }
  }

  function handleContinue() {
    if (!current) return;
    const [, ...rest] = queue;
    if (phase === "corrected" && reviewedCard) {
      const insertAt = Math.min(3, rest.length);
      const requeued = { card: reviewedCard, entry: current.entry };
      setQueue([...rest.slice(0, insertAt), requeued, ...rest.slice(insertAt)]);
    } else {
      setQueue(rest);
    }
    setVisitKey((value) => value + 1);
  }

  if (loading) {
    return <div className="study-page"><div className="page-loading">正在准备拼写队列…</div></div>;
  }

  if (error) {
    return (
      <div className="study-page">
        <div className="study-empty">
          <span className="empty-mark error"><Icon name="warning" size={28} /></span>
          <h1>未能开始拼写练习</h1>
          <p>{error}</p>
          <button className="primary-btn" type="button" onClick={() => onNavigate("today")}>返回今日</button>
        </div>
      </div>
    );
  }

  if (!current) {
    const finished = initialTotal > 0;
    const durationMinutes = Math.max(1, Math.round((Date.now() - sessionStartedAt.current) / 60_000));
    return (
      <div className="study-page spelling-page">
        <header className="study-topbar">
          <button className="back-btn" type="button" onClick={() => onNavigate("today")}>
            <Icon name="back" size={17} /> 返回今日
          </button>
          <div className="session-progress">
            <div className="session-meta"><span>{copy.label}</span><span>{passed} / {initialTotal}</span></div>
            <div className="progress-track"><div className="progress-fill" style={{ width: finished ? "100%" : "0%" }} /></div>
          </div>
          <div className="study-top-right"><span className="prototype-pill">独立 FSRS</span></div>
        </header>
        <div className="study-empty">
          <span className={`empty-mark ${finished ? "success" : ""}`}><Icon name={finished ? "check" : "book"} size={30} /></span>
          <p className="eyebrow">{finished ? "PRACTICE COMPLETE" : "NOTHING DUE"}</p>
          <h1>{finished ? `${copy.label}完成。` : `此刻没有到期的${copy.label}。`}</h1>
          <p>
            {finished
              ? `本轮通过 ${initialTotal} 个单词，其中一次拼对 ${firstTryPassed} 个。共完成 ${attemptCount} 次输入与纠错，用时约 ${durationMinutes} 分钟。`
              : "拼写只考察已经在闪卡中学过的单词。请先完成闪卡学习，解锁后会按拼写复习计划出现。"}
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
  const result = resultLabel(resultKind);
  const progress = Math.min(100, (passed / Math.max(1, initialTotal)) * 100);
  const showPrompt = phase === "input" || phase === "correcting";

  return (
    <div className="study-page spelling-page">
      <header className="study-topbar">
        <button className="back-btn" type="button" onClick={() => onNavigate("today")}>
          <Icon name="back" size={17} /> 返回今日
        </button>
        <div className="session-progress">
          <div className="session-meta">
            <span>{copy.label}</span>
            <span>已通过 {passed} / {initialTotal}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
        </div>
        <div className="study-top-right"><span className="prototype-pill">独立 FSRS</span></div>
      </header>

      <div className="spelling-stage">
        <div className="spelling-wrap">
          <ol className="spelling-steps" aria-label="拼写步骤">
            {steps.map((step, index) => {
              const done = index < activeStep || phase === "passed" || phase === "corrected";
              const active = index === activeStep && phase !== "passed" && phase !== "corrected";
              return (
                <li key={step} className={`${done ? "is-done" : ""} ${active ? "is-active" : ""}`}>
                  <span>{done ? <Icon name="check" size={12} /> : index + 1}</span>
                  <strong>{step}</strong>
                </li>
              );
            })}
          </ol>

          <article className={`spelling-card phase-${phase}`}>
            <div className="card-topline">
              <div className="card-tags">
                <span className={`type-pill spelling ${mode === "meaning" ? "meaning" : ""}`}>
                  {copy.label}
                </span>
                <span className="meta-pill">仅单词</span>
              </div>
              <span className="card-index">
                {current.card.needsRetest && phase !== "corrected" ? "隐藏重测" : `本轮 ${Math.min(passed + 1, initialTotal)} / ${initialTotal}`}
              </span>
            </div>

            {showPrompt && (
              <div className="spelling-prompt">
                {mode === "audio" ? (
                  <>
                    <button
                      className={`audio-orb ${speaking ? "is-speaking" : ""}`}
                      type="button"
                      onClick={() => speak(entry.term)}
                      aria-label="播放英文发音"
                    >
                      <Icon name="volume" size={34} />
                    </button>
                    <div className={`audio-bars ${speaking ? "is-active" : ""}`} aria-hidden="true">
                      <i /><i /><i /><i /><i />
                    </div>
                    <h2>{copy.title}</h2>
                    <p>{copy.description}</p>
                  </>
                ) : (
                  <>
                    <div className="meaning-prompt-card">
                      <span className="prompt-kicker">中文释义提示</span>
                      <div className="prompt-meanings">
                        {entry.meanings.length ? (
                          entry.meanings.slice(0, 2).map((meaning) => (
                            <div key={meaning.id}>
                              {meaning.pos && <span className="pos-pill">{meaning.pos}</span>}
                              <strong>{meaning.text}</strong>
                            </div>
                          ))
                        ) : (
                          <div><strong>{entry.rawMeaning || "中文含义待补充"}</strong></div>
                        )}
                      </div>
                    </div>
                    <p className="meaning-prompt-desc">{copy.description}</p>
                  </>
                )}
              </div>
            )}

            {phase === "input" && (
              <form className="spelling-form" onSubmit={submitInitial}>
                <label htmlFor="spelling-answer">写出完整英文单词</label>
                <input
                  ref={inputRef}
                  id="spelling-answer"
                  className="spelling-input"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder={mode === "audio" ? "听清后在这里拼写" : "根据释义拼写英文"}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={busy}
                />
                <div className="spelling-submit-row">
                  <span>按 Enter 提交 · 忽略大小写与首尾空格</span>
                  <button className="primary-btn" type="submit" disabled={busy || !normalizeSpelling(input)}>
                    {busy ? "正在检查…" : "提交检查"}
                    <Icon name="arrow" size={16} />
                  </button>
                </div>
              </form>
            )}

            {phase === "correcting" && diff && (
              <div className="correction-zone">
                <div className="correction-banner">
                  <span><Icon name="edit" size={19} /></span>
                  <div>
                    <strong>还差一点，先完成纠错</strong>
                    <small>{spellingErrorSummary(diff)}</small>
                  </div>
                </div>
                <div className="spelling-compare" aria-label="拼写批改结果">
                  <div>
                    <span className="compare-label">你的拼写</span>
                    <div className="letter-row">
                      {diff.user.map((token, index) => (
                        <LetterToken key={`${token.char}-${index}`} token={token} />
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="compare-label">正确拼写</span>
                    <div className="letter-row correct-row">
                      {diff.correct.map((token, index) => (
                        <LetterToken key={`${token.char}-${index}`} token={token} />
                      ))}
                    </div>
                  </div>
                </div>
                <form className="spelling-form correction-form" onSubmit={submitCorrection}>
                  <label htmlFor="spelling-correction">照着正确拼写，完整重输一次</label>
                  <input
                    ref={correctionRef}
                    id="spelling-correction"
                    className="spelling-input"
                    value={correctionInput}
                    onChange={(event) => {
                      setCorrectionInput(event.target.value);
                      setCorrectionError("");
                    }}
                    placeholder="输入正确拼写"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={busy}
                  />
                  {correctionError && <div className="correction-error"><Icon name="warning" size={14} />{correctionError}</div>}
                  <div className="spelling-submit-row">
                    <span>这次只算完成纠错；稍后还要隐藏答案独立重测。</span>
                    <button className="primary-btn" type="submit" disabled={busy || !normalizeSpelling(correctionInput)}>
                      {busy ? "正在检查…" : "完成纠错"}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {(phase === "passed" || phase === "corrected") && (
              <div className="spelling-result">
                <div className={`result-banner ${phase === "corrected" ? "is-correction" : ""}`}>
                  <span><Icon name={phase === "corrected" ? "edit" : "check"} size={21} /></span>
                  <div>
                    <strong>{result.title}</strong>
                    <small>{result.detail}</small>
                  </div>
                </div>

                <div className="revealed-word-row">
                  <div>
                    <h2>{entry.term}</h2>
                    {entry.phonetic && <span>{entry.phonetic}</span>}
                  </div>
                  <button
                    className={`speak-btn ${speaking ? "is-speaking" : ""}`}
                    type="button"
                    onClick={() => speak(entry.term)}
                    aria-label="播放英文发音"
                  >
                    <Icon name="volume" size={17} />
                  </button>
                </div>

                <div className="revealed-modules">
                  <section>
                    <span className="answer-label">词性与词义</span>
                    <div className="revealed-meanings">
                      {entry.meanings.map((meaning) => (
                        <div key={meaning.id}>
                          {meaning.pos && <span className="pos-pill">{meaning.pos}</span>}
                          <p>{meaning.text}</p>
                        </div>
                      ))}
                    </div>
                  </section>
                  {entry.note && (
                    <section className="revealed-note">
                      <span className="answer-label">用法提示</span>
                      <p>{entry.note}</p>
                    </section>
                  )}
                  <section>
                    <span className="answer-label">例句与翻译</span>
                    {entry.examples[0] ? (
                      <div className="example-card">
                        <p className="example-en">{entry.examples[0].en}</p>
                        {entry.examples[0].zh && <p className="example-cn">{entry.examples[0].zh}</p>}
                      </div>
                    ) : (
                      <p className="revealed-missing">例句尚未补充，可在词库中编辑或使用 AI 注释。</p>
                    )}
                  </section>
                </div>

                <div className="result-footer">
                  <span>
                    {phase === "corrected"
                      ? "已记录本次遗忘，完成隐藏重测后才会通过。"
                      : `已通过，FSRS 下次复习：${reviewedCard ? new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(reviewedCard.dueAt)) : "稍后"}。`}
                  </span>
                  <button className="primary-btn" type="button" onClick={handleContinue}>
                    {phase === "corrected" ? "稍后再测" : "继续下一个"}
                    <Icon name="arrow" size={16} />
                  </button>
                </div>
              </div>
            )}
          </article>

          <div className="keyboard-help">
            <span><kbd>Alt</kbd>+<kbd>R</kbd>重听发音</span>
            <span><kbd>Enter</kbd>提交或继续</span>
            <span><kbd>Esc</kbd>返回今日</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function LetterToken({ token }: { token: DiffToken }) {
  return (
    <span className={`letter-token ${token.status}`} title={token.status}>
      {token.char === " " ? "·" : token.char}
    </span>
  );
}
