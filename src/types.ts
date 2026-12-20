export type EntryKind = "word" | "phrase" | "sentence";

export type EntryState =
  | "new"
  | "learning"
  | "mastered"
  | "suspended"
  | "pending"
  | "ignored";

export type ContentOrigin = "source" | "dictionary" | "ai" | "user";

export interface Meaning {
  id: string;
  pos: string;
  text: string;
  origin: ContentOrigin;
}

export interface Example {
  id: string;
  en: string;
  zh: string;
  origin: ContentOrigin;
}

export interface SyntaxNote {
  id: string;
  expression: string;
  meaning: string;
  role: string;
  usage: string;
}

export interface SentenceDetails {
  translation: string;
  translationOrigin: ContentOrigin | "empty";
  mainClause: string;
  mainClauseOrigin: ContentOrigin | "empty";
  syntaxNotes: SyntaxNote[];
  syntaxOrigin: ContentOrigin | "empty";
}

export interface PendingInfo {
  reasons: string[];
  suggestedKind?: EntryKind;
  suggestedAction: "confirm" | "split" | "ignore";
  confidence: "high" | "medium" | "low";
  explanation: string;
}

export interface Entry {
  id: string;
  kind: EntryKind;
  term: string;
  normalized: string;
  phonetic: string;
  phoneticOrigin: ContentOrigin | "empty";
  meanings: Meaning[];
  examples: Example[];
  note: string;
  noteOrigin: ContentOrigin | "empty";
  collocations: string[];
  sentence?: SentenceDetails;
  tags: string[];
  state: EntryState;
  contentStatus: "ready" | "needs-review" | "missing";
  pending?: PendingInfo;
  sourceName: string;
  sourceRow: number;
  rawOriginal: string;
  rawMeaning: string;
  rawExample: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  userEdited: boolean;
  lastEnrichedAt?: string;
}

export interface FsrsSnapshot {
  cardId: string;
  stability: number;
  stabilityFast: number;
  difficulty: number;
  state: 0 | 1 | 2 | 3;
  scheduleStatus: "new" | "learning" | "review" | "relearning";
  dueAt: string;
  lastReviewAt: string | null;
  reps: number;
  lapses: number;
  scheduledDays: number;
  learningStep: number;
}

export interface LearningCard {
  id: string;
  entryId: string;
  cardType: CardType;
  active: boolean;
  suspended: boolean;
  leech: boolean;
  needsRetest?: boolean;
  dueAt: string;
  fsrsState: number;
  scheduleStatus: string;
  fsrs: FsrsSnapshot;
  createdAt: string;
  updatedAt: string;
}

export type CardType =
  | "recall"
  | "comprehension"
  | "spelling_audio"
  | "spelling_meaning";

export type SpellingPromptMode = "audio" | "meaning";

export interface ReviewLog {
  id: string;
  cardId: string;
  entryId: string;
  rating: 1 | 2 | 3 | 4;
  elapsedMs: number;
  reviewedAt: string;
  dueAt: string;
  scheduledDays: number;
  prevState: number;
  newState: number;
  cardType?: CardType;
  source: "local" | "sync";
}

export interface SpellingAttempt {
  id: string;
  cardId: string;
  entryId: string;
  promptMode: SpellingPromptMode;
  attemptType: "initial" | "retest" | "correction";
  userInput: string;
  correctAnswer: string;
  correct: boolean;
  elapsedMs: number;
  attemptedAt: string;
}

export interface ImportSummary {
  total: number;
  added: number;
  updated: number;
  unchanged: number;
  pending: number;
  conflicts: number;
  ignored: number;
}

export interface ImportRecord {
  id: string;
  filename: string;
  importedAt: string;
  summary: ImportSummary;
  warnings: string[];
}

export interface AISettings {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AppSettings {
  id: "app";
  dailyNewLimit: number;
  dailyReviewLimit: number;
  spellingNewLimit: number;
  spellingReviewLimit: number;
  desiredRetention: number;
  autoEnrich: boolean;
  dictionaryEnabled: boolean;
  ai: AISettings;
  updatedAt: string;
}

export interface EntryDraft {
  kind: EntryKind;
  term: string;
  phonetic: string;
  meanings: Meaning[];
  examples: Example[];
  note: string;
  collocations: string[];
  sentence?: SentenceDetails;
  tags: string[];
}

export interface ClassificationResult {
  kind?: EntryKind;
  disposition: "ready" | "pending";
  reasons: string[];
  suggestedAction: "confirm" | "split" | "ignore";
  confidence: "high" | "medium" | "low";
  explanation: string;
}

export interface ImportPreviewRow {
  rowNumber: number;
  originalTerm: string;
  originalMeaning: string;
  originalExample: string;
  normalized: string;
  classification: ClassificationResult;
  kind?: EntryKind;
  change: "new" | "update" | "unchanged" | "pending" | "conflict" | "invalid";
  existingId?: string;
  details: string;
}

export interface ImportPreview {
  filename: string;
  columns: {
    term: string;
    meaning: string;
    example: string;
  };
  rows: ImportPreviewRow[];
  warnings: string[];
  summary: ImportSummary;
}

export interface EnrichmentResult {
  changed: boolean;
  source: "dictionary" | "ai" | "none";
  message: string;
}

export interface BackupPayload {
  app: "remind-me";
  version: 1;
  exportedAt: string;
  entries: Entry[];
  cards: LearningCard[];
  reviewLogs: ReviewLog[];
  spellingAttempts: SpellingAttempt[];
  imports: ImportRecord[];
  settings: AppSettings[];
}
