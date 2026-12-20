import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState } from "react";
import { ActivityHeatmap, VolumeChart } from "../components/Charts";
import { Icon } from "../components/Icon";
import { db, getSettings } from "../db";
import { addDays, dayKey, startOfDay } from "../lib/id";
import { meaningSummary } from "../lib/text";
import { getNextSevenDays } from "../services";

export function StatsPage() {
  const [days, setDays] = useState<7 | 30>(7);
  const snapshot = useLiveQuery(async () => {
    const [entries, cards, logs, spellingAttempts, settings] = await Promise.all([
      db.entries.toArray(),
      db.cards.toArray(),
      db.reviewLogs.toArray(),
      db.spellingAttempts.toArray(),
      getSettings()
    ]);
    return { entries, cards, logs, spellingAttempts, settings };
  }, []);

  const metrics = useMemo(() => {
    if (!snapshot) return null;
    const now = new Date();
    const { logs, cards, entries, spellingAttempts } = snapshot;
    const last30Start = addDays(startOfDay(now), -29).getTime();
    const recent = logs.filter(
      (log) =>
        new Date(log.reviewedAt).getTime() >= last30Start &&
        !log.cardType?.startsWith("spelling_")
    );
    const retention = recent.length
      ? Math.round((recent.filter((log) => log.rating >= 3).length / recent.length) * 100)
      : 0;
    const remembered = recent.filter((log) => log.rating >= 3).length;
    const avgSeconds = recent.length
      ? Math.round(recent.reduce((sum, log) => sum + log.elapsedMs, 0) / recent.length / 1000)
      : 0;
    const activeDays = new Set(logs.map((log) => dayKey(log.reviewedAt)));
    let streak = 0;
    let cursor = startOfDay(now);
    if (!activeDays.has(dayKey(cursor))) cursor = addDays(cursor, -1);
    while (activeDays.has(dayKey(cursor))) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }
    const activeEntries = entries.filter((entry) => !["pending", "ignored", "suspended"].includes(entry.state));
    const entryMap = new Map(entries.map((entry) => [entry.id, entry]));
    const reviewedCards = cards
      .filter((card) => card.active && !card.suspended)
      .sort((a, b) => b.fsrs.lapses - a.fsrs.lapses || b.fsrs.reps - a.fsrs.reps);
    const difficult = reviewedCards
      .filter((card) => card.fsrs.lapses > 0)
      .slice(0, 5)
      .map((card) => ({ card, entry: entryMap.get(card.entryId) }))
      .filter((item): item is { card: typeof item.card; entry: NonNullable<typeof item.entry> } => Boolean(item.entry));
    const forecastDays = getNextSevenDays(now);
    const forecast = forecastDays.map((day) => {
      const key = dayKey(day.date);
      const count = cards.filter(
        (card) =>
          card.active &&
          !card.suspended &&
          card.scheduleStatus !== "new" &&
          dayKey(card.dueAt) === key
      ).length;
      return { ...day, count };
    });
    const initialAttempts = spellingAttempts.filter((attempt) => attempt.attemptType === "initial");
    const spellingStat = (mode: "audio" | "meaning") => {
      const items = initialAttempts.filter((attempt) => attempt.promptMode === mode);
      const correct = items.filter((attempt) => attempt.correct).length;
      return {
        attempts: items.length,
        correct,
        rate: items.length ? Math.round((correct / items.length) * 100) : 0
      };
    };
    return {
      now,
      logs,
      retention,
      remembered,
      reviewedCount: recent.length,
      avgSeconds,
      activeDayCount: activeDays.size,
      streak,
      totalActive: activeEntries.length,
      words: activeEntries.filter((entry) => entry.kind === "word").length,
      phrases: activeEntries.filter((entry) => entry.kind === "phrase").length,
      sentences: activeEntries.filter((entry) => entry.kind === "sentence").length,
      difficult,
      forecast,
      spelling: {
        audio: spellingStat("audio"),
        meaning: spellingStat("meaning"),
        totalAttempts: spellingAttempts.length,
        corrections: spellingAttempts.filter((attempt) => attempt.attemptType === "correction").length,
        retests: spellingAttempts.filter((attempt) => attempt.attemptType === "retest").length
      }
    };
  }, [snapshot]);

  if (!snapshot || !metrics) return <div className="page-loading">正在整理学习统计…</div>;

  const maxForecast = Math.max(4, ...metrics.forecast.map((day) => day.count));
  const kindSegments = [
    { label: "单词", value: metrics.words, tone: "word" },
    { label: "短语", value: metrics.phrases, tone: "phrase" },
    { label: "句子", value: metrics.sentences, tone: "sentence" }
  ];

  return (
    <div className="page stats-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">LEARNING RHYTHM</p>
          <h1 className="page-title">学习统计</h1>
          <p className="page-subtitle">只关注你的节奏与记忆情况，不做比较，也不制造排名。</p>
        </div>
      </header>

      <div className="stat-overview-grid">
        <div className="stat-card paper-panel">
          <span className="stat-icon"><Icon name="check" size={18} /></span>
          <span className="stat-label">近 30 天记忆率</span>
          <strong>{metrics.reviewedCount ? `${metrics.retention}%` : "—"}</strong>
          <small>{metrics.reviewedCount ? `${metrics.remembered} / ${metrics.reviewedCount} 次回忆通过` : "完成一次复习后开始统计"}</small>
        </div>
        <div className="stat-card paper-panel">
          <span className="stat-icon"><Icon name="clock" size={18} /></span>
          <span className="stat-label">平均每张用时</span>
          <strong>{metrics.avgSeconds ? `${metrics.avgSeconds}s` : "—"}</strong>
          <small>{metrics.avgSeconds ? `${metrics.avgSeconds < 20 ? "回答很果断" : "保持自己的节奏即可"}` : "暂无计时记录"}</small>
        </div>
        <div className="stat-card paper-panel">
          <span className="stat-icon"><Icon name="today" size={18} /></span>
          <span className="stat-label">连续学习</span>
          <strong>{metrics.streak}<em>天</em></strong>
          <small>累计有 {metrics.activeDayCount} 天完成复习</small>
        </div>
        <div className="stat-card paper-panel">
          <span className="stat-icon"><Icon name="library" size={18} /></span>
          <span className="stat-label">正式词库</span>
          <strong>{metrics.totalActive}<em>条</em></strong>
          <small>{metrics.words} 单词 · {metrics.phrases} 短语 · {metrics.sentences} 句子</small>
        </div>
      </div>

      <div className="stats-main-grid">
        <section className="paper-panel stats-chart-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">学习量</h2>
              <p className="panel-subtitle">新学与复习的每日完成次数</p>
            </div>
            <div className="range-switch">
              <button type="button" className={days === 7 ? "is-active" : ""} onClick={() => setDays(7)}>7 天</button>
              <button type="button" className={days === 30 ? "is-active" : ""} onClick={() => setDays(30)}>30 天</button>
            </div>
          </div>
          <div className="chart-legend stats-legend">
            <span><i className="legend-dot fresh" />新学</span>
            <span><i className="legend-dot review" />复习</span>
            <span><i className="legend-dot spelling" />拼写</span>
          </div>
          <VolumeChart logs={metrics.logs} days={days} now={metrics.now} />
        </section>

        <section className="paper-panel heatmap-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">学习日历</h2>
              <p className="panel-subtitle">最近 5 周的复习活跃度</p>
            </div>
          </div>
          <ActivityHeatmap logs={metrics.logs} now={metrics.now} />
          <div className="kind-distribution">
            <div className="section-label">词库构成</div>
            <div className="kind-bar" aria-label="词库内容类型构成">
              {kindSegments.map((item) => item.value > 0 && (
                <i key={item.tone} className={item.tone} style={{ width: `${(item.value / Math.max(1, metrics.totalActive)) * 100}%` }} />
              ))}
            </div>
            <div className="kind-bar-labels">
              {kindSegments.map((item) => <span key={item.tone}><i className={item.tone} />{item.label} {item.value}</span>)}
            </div>
          </div>
        </section>
      </div>

      <section className="paper-panel spelling-stats-panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">拼写练习</h2>
            <p className="panel-subtitle">首次独立拼写的正确率，不把查看答案后的纠错算作首拼成功</p>
          </div>
          <span className="spelling-total">{metrics.spelling.totalAttempts} 次输入记录</span>
        </div>
        <div className="spelling-stat-grid">
          <div className="spelling-stat-card">
            <span className="spelling-stat-icon"><Icon name="volume" size={18} /></span>
            <div>
              <span>听音拼写 · 首次正确率</span>
              <strong>{metrics.spelling.audio.attempts ? `${metrics.spelling.audio.rate}%` : "—"}</strong>
              <small>{metrics.spelling.audio.attempts ? `${metrics.spelling.audio.correct} / ${metrics.spelling.audio.attempts} 次一次拼对` : "完成一次听音拼写后开始统计"}</small>
            </div>
            <i><b style={{ width: `${metrics.spelling.audio.rate}%` }} /></i>
          </div>
          <div className="spelling-stat-card">
            <span className="spelling-stat-icon meaning"><Icon name="book" size={18} /></span>
            <div>
              <span>看义拼写 · 首次正确率</span>
              <strong>{metrics.spelling.meaning.attempts ? `${metrics.spelling.meaning.rate}%` : "—"}</strong>
              <small>{metrics.spelling.meaning.attempts ? `${metrics.spelling.meaning.correct} / ${metrics.spelling.meaning.attempts} 次一次拼对` : "完成一次看义拼写后开始统计"}</small>
            </div>
            <i><b style={{ width: `${metrics.spelling.meaning.rate}%` }} /></i>
          </div>
          <div className="spelling-stat-notes">
            <span><strong>{metrics.spelling.corrections}</strong> 次纠错完成</span>
            <span><strong>{metrics.spelling.retests}</strong> 次隐藏重测</span>
          </div>
        </div>
      </section>

      <div className="stats-lower-grid">
        <section className="paper-panel forecast-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">未来 7 天复习量</h2>
              <p className="panel-subtitle">根据当前 FSRS 到期时间预测</p>
            </div>
          </div>
          <div className="forecast-bars">
            {metrics.forecast.map((day) => (
              <div className="forecast-col" key={day.key}>
                <span className="forecast-count">{day.count || ""}</span>
                <div className="forecast-track">
                  <i style={{ height: `${Math.max(3, (day.count / maxForecast) * 100)}%` }} />
                </div>
                <strong>{day.label}</strong>
                <small>{day.date.getMonth() + 1}/{day.date.getDate()}</small>
              </div>
            ))}
          </div>
        </section>

        <section className="paper-panel difficult-panel">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">最需要留意的内容</h2>
              <p className="panel-subtitle">按照遗忘次数排序</p>
            </div>
          </div>
          {metrics.difficult.length ? (
            <div className="difficult-list">
              {metrics.difficult.map(({ card, entry }) => (
                <div className="difficult-row" key={card.id}>
                  <span><strong>{entry.term}</strong><small>{meaningSummary(entry)}</small></span>
                  <em>遗忘 {card.fsrs.lapses} 次</em>
                </div>
              ))}
            </div>
          ) : (
            <div className="difficult-empty">
              <Icon name="sparkles" size={23} />
              <p>目前还没有反复遗忘的内容。完成几次复习后，这里会列出真正需要加强的词条。</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
