import { addDays, dayKey, startOfDay } from "../lib/id";
import type { ReviewLog } from "../types";

interface DayDatum {
  date: Date;
  key: string;
  label: string;
  review: number;
  fresh: number;
  spelling: number;
  planned: number;
  total: number;
}

function buildDays(logs: ReviewLog[], days: number, now: Date, plannedToday = 0): DayDatum[] {
  const byDay = new Map<string, { review: number; fresh: number; spelling: number }>();
  for (const log of logs) {
    const key = dayKey(log.reviewedAt);
    const value = byDay.get(key) ?? { review: 0, fresh: 0, spelling: 0 };
    if (log.cardType?.startsWith("spelling_")) value.spelling += 1;
    else if (log.prevState === 0) value.fresh += 1;
    else value.review += 1;
    byDay.set(key, value);
  }
  const today = startOfDay(now);
  return Array.from({ length: days }, (_, index) => {
    const date = addDays(today, index - days + 1);
    const key = dayKey(date);
    const value = byDay.get(key) ?? { review: 0, fresh: 0, spelling: 0 };
    const isToday = index === days - 1;
    const label =
      days <= 7
        ? isToday
          ? "今天"
          : new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(date).replace("周", "")
        : index % Math.max(1, Math.floor(days / 7)) === 0 || isToday
          ? `${date.getMonth() + 1}/${date.getDate()}`
          : "";
    return {
      date,
      key,
      label,
      review: value.review,
      fresh: value.fresh,
      spelling: value.spelling,
      planned: isToday ? plannedToday : 0,
      total: value.review + value.fresh + value.spelling + (isToday ? plannedToday : 0)
    };
  });
}

export function VolumeChart({
  logs,
  days,
  now = new Date(),
  plannedToday = 0
}: {
  logs: ReviewLog[];
  days: 7 | 30;
  now?: Date;
  plannedToday?: number;
}) {
  const data = buildDays(logs, days, now, plannedToday);
  const max = Math.max(8, ...data.map((item) => item.total));
  const ceiling = Math.ceil(max / 5) * 5;
  const ticks = [ceiling, Math.round(ceiling * 0.66), Math.round(ceiling * 0.33), 0];
  return (
    <div className={`volume-chart days-${days}`}>
      <div className="volume-axis" aria-hidden="true">
        {ticks.map((tick, index) => (
          <span key={`${tick}-${index}`}>{tick}</span>
        ))}
      </div>
      <div className="volume-main">
        <div className="volume-plot">
          <div className="volume-grid" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="volume-bars">
            {data.map((item, index) => {
              const height = (value: number) => ceiling ? `${(value / ceiling) * 100}%` : "0%";
              const tip = `${item.date.getMonth() + 1}月${item.date.getDate()}日 · 新学 ${item.fresh} · 复习 ${item.review} · 拼写 ${item.spelling}${
                item.planned ? ` · 今日待学 ${item.planned}` : ""
              }`;
              return (
                <div
                  className={`volume-col ${index === data.length - 1 ? "is-today" : ""}`}
                  key={item.key}
                  title={tip}
                  aria-label={tip}
                  tabIndex={0}
                >
                  <div className="volume-stack">
                    {item.planned > 0 && (
                      <i
                        className="volume-planned"
                        style={{ height: height(item.planned) }}
                      />
                    )}
                    {item.fresh > 0 && (
                      <i
                        className="volume-fresh"
                        style={{ height: height(item.fresh) }}
                      />
                    )}
                    {item.spelling > 0 && (
                      <i
                        className="volume-spelling"
                        style={{ height: height(item.spelling) }}
                      />
                    )}
                    {item.review > 0 && (
                      <i
                        className="volume-review"
                        style={{ height: height(item.review) }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="volume-labels">
          {data.map((item, index) => (
            <span key={item.key} className={index === data.length - 1 ? "is-today" : ""}>
              {item.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ActivityHeatmap({
  logs,
  now = new Date(),
  weeks = 5
}: {
  logs: ReviewLog[];
  now?: Date;
  weeks?: number;
}) {
  const totalDays = weeks * 7;
  const counts = new Map<string, number>();
  for (const log of logs) counts.set(dayKey(log.reviewedAt), (counts.get(dayKey(log.reviewedAt)) ?? 0) + 1);
  const today = startOfDay(now);
  const endOffset = 6 - today.getDay();
  const end = addDays(today, endOffset);
  const start = addDays(end, -(totalDays - 1));
  const max = Math.max(10, ...counts.values());
  const cells = Array.from({ length: totalDays }, (_, index) => {
    const date = addDays(start, index);
    const count = counts.get(dayKey(date)) ?? 0;
    const level = count === 0 ? 0 : Math.min(4, Math.ceil((count / max) * 4));
    const future = date.getTime() > today.getTime();
    return { date, count, level, future, key: dayKey(date) };
  });
  return (
    <div className="heatmap-wrap">
      <div className="heatmap-weekdays" aria-hidden="true">
        <span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span>
      </div>
      <div className="heatmap-grid" aria-label="学习活跃度热力图">
        {cells.map((cell) => (
          <span
            key={cell.key}
            className={`heat-cell level-${cell.level} ${cell.future ? "is-future" : ""}`}
            title={`${cell.date.getMonth() + 1}月${cell.date.getDate()}日 · ${cell.count} 张卡片`}
          />
        ))}
      </div>
      <div className="heatmap-legend">
        <span>少</span>
        <i className="level-0" /><i className="level-1" /><i className="level-2" /><i className="level-3" /><i className="level-4" />
        <span>多</span>
      </div>
    </div>
  );
}
