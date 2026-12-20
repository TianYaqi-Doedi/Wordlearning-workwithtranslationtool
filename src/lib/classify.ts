import type { ClassificationResult, EntryKind } from "../types";
import { splitSentences, stripWrappingQuotes } from "./text";

const instructionPattern =
  /(?:请(?:你)?(?:帮我|先|继续|在)|麻烦(?:你)?|帮我(?:在|把|打开|执行)|你必须|你需要|系统提示|忽略(?:之前|以上|先前)|新开一个任务|执行以下|替换到现有版本|打开.{0,12}(?:界面|文件|任务)|ignore\s+(?:all\s+)?(?:previous|prior)|system\s+prompt|you\s+must\s+(?:open|execute|replace))/i;

const finiteVerbPattern =
  /\b(?:am|is|are|was|were|be|been|being|have|has|had|do|does|did|can|could|will|would|shall|should|may|might|must|seems?|becomes?|remains?|represents?|defines?|requires?|suggests?|means?|holds?|gives?|makes?|allows?|enables?|depends?|arises?|comes?|goes?|takes?|finds?|shows?)\b|\b\w+(?:ed|ing|izes?|ises?|ates?|ites?)\b/i;

const pronounStartPattern =
  /^(?:I|we|you|he|she|they|it|this|that|these|those|there|the|a|an|one|most|many|some|each|much)\b/i;

function countWords(value: string): number {
  const matches = value.trim().match(/[A-Za-z][A-Za-z'-]*/g);
  return matches?.length ?? 0;
}

function containsCjk(value: string): boolean {
  return /[\u3400-\u9fff]/.test(value);
}

function cjkRatio(value: string): number {
  const compact = value.replace(/\s+/g, "");
  if (!compact) return 0;
  const cjk = compact.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  return cjk / compact.length;
}

export function classifyContent(termRaw: string, meaningRaw: string, exampleRaw: string): ClassificationResult {
  const term = stripWrappingQuotes(termRaw.replace(/\s+/g, " ").trim());
  const meaning = meaningRaw.trim();
  const words = countWords(term);

  if (!term) {
    return {
      disposition: "pending",
      reasons: ["empty_term"],
      suggestedAction: "ignore",
      confidence: "high",
      explanation: "这一行没有可用的英文内容。"
    };
  }

  if (instructionPattern.test(term)) {
    return {
      disposition: "pending",
      reasons: ["suspicious_instruction"],
      suggestedAction: "ignore",
      confidence: "high",
      explanation: "内容看起来像备注或给 AI 的操作指令，不是学习材料。它只会作为普通文本保留，绝不会被执行。"
    };
  }

  if (cjkRatio(term) > 0.35) {
    return {
      disposition: "pending",
      reasons: ["not_english"],
      suggestedAction: "ignore",
      confidence: "medium",
      explanation: "内容以中文为主，可能不是英文词条或例句。"
    };
  }

  if (term.length > 800 || words > 75) {
    return {
      disposition: "pending",
      reasons: ["too_long"],
      suggestedAction: "split",
      confidence: "high",
      explanation: "内容较长，可能包含多句或整段文字，建议拆分后再学习。"
    };
  }

  if (/^[A-Za-z][A-Za-z'-]*$/.test(term)) {
    if (meaning && !containsCjk(meaning)) {
      return {
        kind: "word",
        disposition: "pending",
        reasons: ["meaning_not_chinese"],
        suggestedAction: "confirm",
        confidence: "medium",
        explanation: "这是一个单词，但释义看起来不是中文，需要补充中文含义。"
      };
    }
    if (!meaning) {
      return {
        kind: "word",
        disposition: "pending",
        reasons: ["missing_meaning"],
        suggestedAction: "confirm",
        confidence: "high",
        explanation: "这是一个单词，但缺少中文含义。可以先用本地词典或 AI 自动补全。"
      };
    }
    return {
      kind: "word",
      disposition: "ready",
      reasons: [],
      suggestedAction: "confirm",
      confidence: "high",
      explanation: "单个英文单词。"
    };
  }

  const sentenceParts = splitSentences(term);
  const terminalPunctuation = /[.!?。！？]["”’']?$/.test(term);
  const hasFiniteVerb = finiteVerbPattern.test(term);
  const sentenceLike =
    (words >= 6 && (terminalPunctuation || hasFiniteVerb)) ||
    (words >= 4 && hasFiniteVerb && pronounStartPattern.test(term));

  if (sentenceLike) {
    if (sentenceParts.length > 1) {
      return {
        kind: "sentence",
        disposition: "pending",
        reasons: ["multiple_sentences"],
        suggestedAction: "split",
        confidence: "high",
        explanation: `这段文字包含约 ${sentenceParts.length} 个句子，建议拆分后逐句确认。`
      };
    }
    if (!meaning || !containsCjk(meaning)) {
      return {
        kind: "sentence",
        disposition: "pending",
        reasons: ["missing_translation"],
        suggestedAction: "confirm",
        confidence: "high",
        explanation: "这是一句完整英文句子，缺少中文翻译和句法讲解。可以交给 AI 生成草稿。"
      };
    }
    return {
      kind: "sentence",
      disposition: "ready",
      reasons: [],
      suggestedAction: "confirm",
      confidence: "high",
      explanation: "具有完整谓语结构的英文句子。"
    };
  }

  if (meaning && !containsCjk(meaning) && words <= 3) {
    return {
      kind: "phrase",
      disposition: "pending",
      reasons: ["meaning_not_chinese"],
      suggestedAction: "confirm",
      confidence: "medium",
      explanation: "这是一个短语，但已有内容不像中文释义。"
    };
  }

  if (!meaning) {
    return {
      kind: "phrase",
      disposition: "pending",
      reasons: ["missing_meaning"],
      suggestedAction: "confirm",
      confidence: words <= 6 ? "medium" : "low",
      explanation: "这更像一个短语，但缺少中文含义，建议结合原句确认。"
    };
  }

  if (words >= 12 && hasFiniteVerb) {
    return {
      disposition: "pending",
      reasons: ["ambiguous_long_fragment"],
      suggestedAction: "split",
      confidence: "low",
      explanation: "这是一段较长的文字，可能是不完整句子或多个表达，需要人工判断。"
    };
  }

  return {
    kind: "phrase",
    disposition: "ready",
    reasons: [],
    suggestedAction: "confirm",
    confidence: words <= 5 ? "high" : "medium",
    explanation: "多个词组成的非完整句子表达。"
  };
}

export function classifyAsKind(
  kind: EntryKind,
  meaning: string
): { ready: boolean; reasons: string[] } {
  if (kind === "sentence") {
    const hasTranslation = /[\u3400-\u9fff]/.test(meaning);
    return hasTranslation
      ? { ready: true, reasons: [] }
      : { ready: false, reasons: ["missing_translation"] };
  }
  const hasMeaning = meaning.trim().length > 0;
  return hasMeaning ? { ready: true, reasons: [] } : { ready: false, reasons: ["missing_meaning"] };
}

export function describeKind(kind: EntryKind): string {
  if (kind === "word") return "单词";
  if (kind === "phrase") return "短语";
  return "句子";
}
