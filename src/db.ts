import Dexie, { type Table } from "dexie";
import type {
  AppSettings,
  Entry,
  ImportRecord,
  LearningCard,
  ReviewLog,
  SpellingAttempt
} from "./types";

export interface EntryRevision {
  id?: number;
  entryId: string;
  savedAt: string;
  reason: string;
  snapshot: Entry;
}

class RemindMeDatabase extends Dexie {
  entries!: Table<Entry, string>;
  cards!: Table<LearningCard, string>;
  reviewLogs!: Table<ReviewLog, string>;
  spellingAttempts!: Table<SpellingAttempt, string>;
  imports!: Table<ImportRecord, string>;
  settings!: Table<AppSettings, string>;
  revisions!: Table<EntryRevision, number>;

  constructor() {
    super("remind-me");
    this.version(1).stores({
      entries: "id,&normalized,kind,state,updatedAt,createdAt",
      cards: "id,entryId,active,dueAt,scheduleStatus",
      reviewLogs: "id,cardId,entryId,reviewedAt",
      imports: "id,importedAt",
      settings: "id",
      revisions: "++id,entryId,savedAt"
    });
    this.version(2).stores({
      entries: "id,&normalized,kind,state,updatedAt,createdAt",
      cards: "id,entryId,active,dueAt,scheduleStatus",
      reviewLogs: "id,cardId,entryId,reviewedAt",
      spellingAttempts: "id,cardId,entryId,attemptedAt,promptMode",
      imports: "id,importedAt",
      settings: "id",
      revisions: "++id,entryId,savedAt"
    });
  }
}

export const db = new RemindMeDatabase();

export function defaultSettings(): AppSettings {
  return {
    id: "app",
    dailyNewLimit: 15,
    dailyReviewLimit: 80,
    spellingNewLimit: 10,
    spellingReviewLimit: 40,
    desiredRetention: 0.9,
    autoEnrich: true,
    dictionaryEnabled: true,
    ai: {
      baseUrl: "",
      apiKey: "",
      model: ""
    },
    updatedAt: new Date().toISOString()
  };
}

export async function getSettings(): Promise<AppSettings> {
  const saved = await db.settings.get("app");
  return saved ? { ...defaultSettings(), ...saved } : defaultSettings();
}

export async function saveSettings(patch: Partial<Omit<AppSettings, "id">>): Promise<AppSettings> {
  const existing = await getSettings();
  const next: AppSettings = {
    ...existing,
    ...patch,
    id: "app",
    updatedAt: new Date().toISOString()
  };
  await db.settings.put(next);
  return next;
}
