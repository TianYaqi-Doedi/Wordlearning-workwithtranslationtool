import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState } from "react";
import { VolumeChart } from "../components/Charts";
import { Icon } from "../components/Icon";
import { addDays, dayKey, formatDate, startOfDay } from "../lib/id";
import { meaningSummary } from "../lib/text";
import { getDashboardData } from "../services";
import type { ReviewLog } from "../types";

function calculateStreak(logs: ReviewLog[], now: Date): number {
  const days = new Set(logs.map((log) => dayKey(log.reviewedAt)));
  let cursor = startOfDay(now);
  if (!days.has(dayKey(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

function kindLabel(kind: string): string {
  if (kind === "word") return "单词";
  if (kind === "phrase") return "短语";
  return "句子";
}

export function TodayPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const data = useLiveQuery(() => getDashboardData(), []);
  const [mode, setMode] = useState<"flash" | "audio" | "meaning">("flash");

  const derived = useMemo(() => {
    if (!data) return null;
    const { logs, now } = data;
    const start = addDays(startOfDay(now), -6).getTime();
    const recentLogs = logs.filter((log) => new Date(log.reviewedAt).getTime() >= start);
    const last30Start = addDays(startOfDay(now), -29).getTime();
    const last30 = logs.filter(
      (log) =>
        new Date(log.reviewedAt).getTime() >= last30Start &&
        !log.cardType?.startsWith("spelling_")
    );
    const retention = last30.length
      ? Math.round((last30.filter((log) => log.rating >= 3).length / last30.length) * 100)
      : 0;
    const averageMinutes = last30.length
      ? Math.max(1, Math.round(last30.reduce((sum, log) => sum + log.elapsedMs, 0) / last30.length / 60_000))
      : 0;
    return {
      last7Count: recentLogs.length,
      dailyAverage: Math.round(recentLogs.length / 7),
      retention,
      averageMinutes,
      streak: calculateStreak(logs, now)
    };
  }, [data]);

  if (!data || !derived) return <div className="page-loading">正在读取本地词库…</div>;

  const { counts, entries, logs, now } = data;
  const activeEntries = entries
    .filter((entry) => !["pending", "ignored", "suspended"].includes(entry.state))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const hasLibrary = entries.some(
    (entry) => !["ignored", "pending"].includes(entry.state)
  );
  const todayCompleted = logs.filter((log) => dayKey(log.reviewedAt) === dayKey(now)).length;
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(startOfDay(now), index - 6));
  const activeDays = new Set(logs.map((log) => dayKey(log.reviewedAt)));
  const modes = [
    {
      id: "flash" as const,
      label: "闪卡复习",
      shortLabel: "闪卡",
      count: counts.totalToday,
      newCount: counts.newRemaining,
      reviewCount: counts.dueReviews,
      kicker: "FLASHCARDS",
      unit: "张卡片",
      title: "把今天的卡片，一张一张慢慢学完。",
      description: "看英文先回忆，再揭晓词义。每张卡都按你的评分安排下一次复习。",
      button: "开始闪卡复习",
      metaNew: "新学",
      metaReview: "复习",
      target: "study",
      noDue: "当前没有到期的闪卡。可以切换到拼写模块，或者去词库补充内容。"
    },
    {
      id: "audio" as const,
      label: "听音拼写",
      shortLabel: "听音",
      count: counts.spellingAudio.total,
      newCount: counts.spellingAudio.newRemaining,
      reviewCount: counts.spellingAudio.dueReviews,
      kicker: "LISTEN & SPELL",
      unit: "个单词",
      title: "听发音，把单词完整拼出来。",
      description: "输入后逐字批改；拼错先纠错，再隐藏答案独立重测。一次拼对才通过。",
      button: "开始听音拼写",
      metaNew: "新练",
      metaReview: "待复习",
      target: "spelling:audio",
      noDue: "拼写只考察已经在闪卡中学过的单词。先完成闪卡学习，拼写卡会自动解锁；已完成的拼写会按复习计划再次出现。"
    },
    {
      id: "meaning" as const,
      label: "看义拼写",
      shortLabel: "看义",
      count: counts.spellingMeaning.total,
      newCount: counts.spellingMeaning.newRemaining,
      reviewCount: counts.spellingMeaning.dueReviews,
      kicker: "MEANING & SPELL",
      unit: "个单词",
      title: "看词性和释义，把英文拼回来。",
      description: "不显示长度和首字母；拼错先纠错，再隐藏答案重测一次才通过。",
      button: "开始看义拼写",
      metaNew: "新练",
      metaReview: "待复习",
      target: "spelling:meaning",
      noDue: "拼写只考察已经在闪卡中学过的单词。先完成闪卡学习，拼写卡会自动解锁；已完成的拼写会按复习计划再次出现。"
    }
  ];
  const selectedMode = modes.find((item) => item.id === mode) ?? modes[0];
  const selectedHasDue = selectedMode.count > 0;

  return (
    <div className="page today-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatDate(now)}</p>
          <h1 className="page-title">今日学习</h1>
          <p className="page-subtitle">留一段安静的时间，把今天该记住的慢慢学完。</p>
        </div>
        {derived.streak > 0 && (
          <div className="streak-chip">
            <Icon name="today" size={17} />
            <span>已连续学习 <strong>{derived.streak} 天</strong></span>
          </div>
        )}
      </header>

      {counts.pending > 0 && (
        <button className="attention-banner" type="button" onClick={() => onNavigate("pending")}>
          <span className="attention-icon"><Icon name="warning" size={17} /></span>
          <span>
            <strong>{counts.pending} 条内容等待确认</strong>
            <small>它们不会进入学习队列。请确认分类、补全内容或忽略异常文本。</small>
          </span>
          <Icon name="arrow" size={17} />
        </button>
      )}

      {!hasLibrary ? (
        <section className="onboarding-card paper-panel">
          <div className="onboarding-mark"><Icon name="book" size={30} /></div>
          <p className="eyebrow">WELCOME TO REMIND ME</p>
          <h2>从你的生词本开始</h2>
          <p>
            导入现有的 CSV 生词本。Remind Me 会在本机完成分类、去重和增量比较，
            把单词、短语与句子整理成安静、可靠的复习卡。
          </p>
          <div className="onboarding-actions">
            <button className="primary-btn" type="button" onClick={() => onNavigate("import")}>
              <Icon name="upload" size={17} />
              导入生词本
            </button>
            <button className="secondary-btn" type="button" onClick={() => onNavigate("settings")}>
              <Icon name="settings" size={16} />
              先配置 AI 服务
            </button>
          </div>
          <div className="onboarding-points">
            <span><Icon name="check" size={14} /> 本地离线可用</span>
            <span><Icon name="check" size={14} /> 更新不重置进度</span>
            <span><Icon name="check" size={14} /> 原始内容与 AI 内容分开保存</span>
          </div>
        </section>
      ) : (
        <>
          <div className="today-grid">
            <div className="left-stack">
              <section className="focus-card paper-panel">
                <div className="focus-copy">
                  <div className="focus-mode-tabs" role="tablist" aria-label="今日学习模块">
                    {modes.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={mode === item.id}
                        className={mode === item.id ? "is-active" : ""}
                        onClick={() => setMode(item.id)}
                      >
                        <span>{item.label}</span>
                        <b>{item.count}</b>
                      </button>
                    ))}
                  </div>
                  <span className="soft-label">
                    <Icon name="today" size={14} />
                    {selectedHasDue ? "今日计划" : todayCompleted > 0 ? "今日已完成" : "今日安排"}
                  </span>
                  <h2 className="focus-title">
                    {selectedHasDue
                      ? selectedMode.title
                      : todayCompleted > 0
                        ? "这个模块今天已经完成。"
                        : "这个模块没有到期内容。"}
                  </h2>
                  <p className="focus-desc">
                    {selectedHasDue ? selectedMode.description : selectedMode.noDue}
                  </p>
                  <div className="focus-actions">
                    {selectedHasDue ? (
                      <button className="primary-btn" type="button" onClick={() => onNavigate(selectedMode.target)}>
                        {selectedMode.button}
                        <Icon name="arrow" size={17} />
                      </button>
                    ) : counts.allRemaining > 0 ? (
                      <button
                        className="primary-btn"
                        type="button"
                        onClick={() => {
                          const next = modes.find((item) => item.id !== selectedMode.id && item.count > 0);
                          if (next) setMode(next.id);
                        }}
                      >
                        切换到其他模块
                        <Icon name="arrow" size={17} />
                      </button>
                    ) : (
                      <button className="primary-btn" type="button" onClick={() => onNavigate("library")}>
                        打开词库
                        <Icon name="arrow" size={17} />
                      </button>
                    )}
                    {selectedHasDue && (
                      <button className="text-btn" type="button" onClick={() => onNavigate("library")}>
                        查看词库
                      </button>
                    )}
                  </div>
                </div>
                <div className="plan-figure">
                  <span className="plan-kicker">{selectedMode.kicker}</span>
                  <strong className="plan-number">{selectedMode.count}</strong>
                  <span className="plan-label">{selectedMode.unit}</span>
                  <div className="plan-meta">
                    <span><i />{selectedMode.metaNew} {selectedMode.newCount}</span>
                    <span><i />{selectedMode.metaReview} {selectedMode.reviewCount}</span>
                  </div>
                </div>
              </section>

              <section className="paper-panel chart-panel">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">每日学习量</h2>
                    <p className="panel-subtitle">过去 7 天完成量与今天剩余计划</p>
                  </div>
                  <div className="chart-legend">
                    <span><i className="legend-dot planned" />今日待学</span>
                    <span><i className="legend-dot fresh" />新学</span>
                    <span><i className="legend-dot review" />复习</span>
                    <span><i className="legend-dot spelling" />拼写</span>
                  </div>
                </div>
                <VolumeChart logs={logs} days={7} now={now} plannedToday={counts.allRemaining} />
                <div className="chart-metrics">
                  <div><span>近 7 天已完成</span><strong>{derived.last7Count}<small>张</small></strong></div>
                  <div><span>每日平均</span><strong>{derived.dailyAverage}<small>张</small></strong></div>
                  <div><span>今日已完成</span><strong>{todayCompleted}<small>张</small></strong></div>
                </div>
              </section>
            </div>

            <div className="right-stack">
              <section className="paper-panel rhythm-panel">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">学习节奏</h2>
                    <p className="panel-subtitle">近 30 天的复习表现</p>
                  </div>
                </div>
                <div className="rhythm-content">
                  <div
                    className="retention-ring"
                    style={{ "--retention": `${derived.retention}%` } as React.CSSProperties}
                  >
                    <div className="retention-value">
                      <strong>{derived.retention ? `${derived.retention}%` : "—"}</strong>
                      <span>记忆率</span>
                    </div>
                  </div>
                  <div className="rhythm-stats">
                    <div><span>连续学习</span><strong>{derived.streak}<small>天</small></strong></div>
                    <div><span>词库内容</span><strong>{counts.active}<small>条</small></strong></div>
                    <div><span>平均用时</span><strong>{derived.averageMinutes || "—"}<small>{derived.averageMinutes ? "分" : ""}</small></strong></div>
                  </div>
                </div>
                <div className="week-strip">
                  {weekDays.map((date, index) => {
                    const isToday = index === 6;
                    const done = activeDays.has(dayKey(date));
                    return (
                      <div key={date.toISOString()} className={`week-day ${done ? "is-done" : ""} ${isToday ? "is-today" : ""}`}>
                        <span className="week-dot">{done ? <Icon name="check" size={12} /> : isToday ? "今" : ""}</span>
                        <span>{new Intl.DateTimeFormat("zh-CN", { weekday: "narrow" }).format(date)}</span>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="paper-panel words-panel">
                <div className="panel-head">
                  <div>
                    <h2 className="panel-title">最近的词</h2>
                    <p className="panel-subtitle">来自你最近添加或更新的内容</p>
                  </div>
                  <button className="panel-link" type="button" onClick={() => onNavigate("library")}>
                    全部 {counts.active} 条
                  </button>
                </div>
                <div className="word-list">
                  {activeEntries.slice(0, 3).map((entry) => (
                    <button className="word-row" type="button" key={entry.id} onClick={() => onNavigate(`library:${entry.id}`)}>
                      <span className="word-row-copy">
                        <strong>{entry.term}</strong>
                        <span>{meaningSummary(entry)}</span>
                      </span>
                      <span className="kind-mini">{kindLabel(entry.kind)}</span>
                    </button>
                  ))}
                </div>
                <div className="words-foot">
                  <span>词条内容与学习记录分开保存</span>
                  <span className="sample-note">本地数据</span>
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
