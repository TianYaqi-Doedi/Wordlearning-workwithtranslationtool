import { DefaultScheduler, type DefaultSchedulerCard } from "ts-fsrs";
import type { CardType, FsrsSnapshot, LearningCard } from "../types";

type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>;
type ReviewGrade = Parameters<Scheduler["review"]>[0]["grade"];

const schedulerCache = new Map<number, Promise<Scheduler>>();

function schedulerFor(retention: number): Promise<Scheduler> {
  const normalized = Math.min(0.98, Math.max(0.7, retention));
  if (!schedulerCache.has(normalized)) {
    schedulerCache.set(
      normalized,
      DefaultScheduler({
        version: "FSRS-7",
        desiredRetention: normalized,
        enableFuzz: false,
        maximumInterval: 36_500,
        learningSteps: ["1m", "10m"],
        relearningSteps: ["10m"]
      })
    );
  }
  return schedulerCache.get(normalized)!;
}

export function createNewFsrsSnapshot(cardId: string, now = new Date()): FsrsSnapshot {
  return {
    cardId,
    stability: 0,
    stabilityFast: 0,
    difficulty: 0,
    state: 0,
    scheduleStatus: "new",
    dueAt: now.toISOString(),
    lastReviewAt: null,
    reps: 0,
    lapses: 0,
    scheduledDays: 0,
    learningStep: 0
  };
}

export function newLearningCard(
  entryId: string,
  now = new Date(),
  cardType: CardType = "recall"
): LearningCard {
  const id = `card_${crypto.randomUUID()}`;
  const fsrs = createNewFsrsSnapshot(id, now);
  return {
    id,
    entryId,
    cardType,
    active: true,
    suspended: false,
    leech: false,
    needsRetest: false,
    dueAt: fsrs.dueAt,
    fsrsState: fsrs.state,
    scheduleStatus: fsrs.scheduleStatus,
    fsrs,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
}

function asSchedulerCard(snapshot: FsrsSnapshot): DefaultSchedulerCard {
  return {
    ...snapshot,
    state: snapshot.state as DefaultSchedulerCard["state"],
    scheduleStatus: snapshot.scheduleStatus as DefaultSchedulerCard["scheduleStatus"],
    dueAt: new Date(snapshot.dueAt),
    lastReviewAt: snapshot.lastReviewAt ? new Date(snapshot.lastReviewAt) : null
  };
}

export async function reviewFsrs(
  current: FsrsSnapshot,
  grade: 1 | 2 | 3 | 4,
  retention: number,
  now = new Date()
): Promise<{ fsrs: FsrsSnapshot; previousState: number }> {
  const scheduler = await schedulerFor(retention);
  const result = scheduler.review({
    card: asSchedulerCard(current),
    grade: grade as ReviewGrade,
    now
  });
  const card = result.card;
  return {
    previousState: current.state,
    fsrs: {
      cardId: current.cardId,
      stability: card.stability,
      stabilityFast:
        "stabilityFast" in card && typeof card.stabilityFast === "number"
          ? card.stabilityFast
          : card.stability,
      difficulty: card.difficulty,
      state: card.state as FsrsSnapshot["state"],
      scheduleStatus: card.scheduleStatus as FsrsSnapshot["scheduleStatus"],
      dueAt: card.dueAt.toISOString(),
      lastReviewAt: card.lastReviewAt ? card.lastReviewAt.toISOString() : null,
      reps: card.reps,
      lapses: card.lapses,
      scheduledDays: card.scheduledDays,
      learningStep: card.learningStep
    }
  };
}

export async function previewFsrsIntervals(
  current: FsrsSnapshot,
  retention: number,
  now = new Date()
): Promise<Record<1 | 2 | 3 | 4, string>> {
  const scheduler = await schedulerFor(retention);
  const preview = scheduler.preview({ card: asSchedulerCard(current), now });
  const output = {} as Record<1 | 2 | 3 | 4, string>;
  for (const item of preview) {
    const dueAt = new Date(item.card.dueAt);
    const minutes = Math.max(1, Math.round((dueAt.getTime() - now.getTime()) / 60_000));
    let label: string;
    if (minutes < 60) label = `${minutes} 分钟后`;
    else if (minutes < 24 * 60) label = `${Math.round(minutes / 60)} 小时后`;
    else label = `${Math.max(1, Math.round(minutes / 1440))} 天后`;
    const grade = item.grade as 1 | 2 | 3 | 4;
    output[grade] = label;
  }
  return output;
}
