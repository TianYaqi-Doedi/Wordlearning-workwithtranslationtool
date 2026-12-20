export interface DiffToken {
  char: string;
  status: "same" | "wrong" | "missing" | "extra";
}

export interface SpellingDiff {
  user: DiffToken[];
  correct: DiffToken[];
}

export function normalizeSpelling(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[‘’‛`´]/g, "'")
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/^[\s.,!?;:，。！？；：]+|[\s.,!?;:，。！？；：]+$/g, "")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-US");
}

export function isSpellingCorrect(input: string, answer: string): boolean {
  return normalizeSpelling(input) === normalizeSpelling(answer);
}

export function diffSpelling(inputRaw: string, answerRaw: string): SpellingDiff {
  const displayForm = (value: string) =>
    value
      .normalize("NFKC")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/[‘’‛`´]/g, "'")
      .replace(/[‐‑‒–—−]/g, "-")
      .replace(/^[\s.,!?;:，。！？；：]+|[\s.,!?;:，。！？；：]+$/g, "")
      .replace(/\s+/g, " ");
  const userChars = Array.from(displayForm(inputRaw));
  const answerChars = Array.from(displayForm(answerRaw));
  const left = userChars.map((char) => char.toLocaleLowerCase("en-US"));
  const right = answerChars.map((char) => char.toLocaleLowerCase("en-US"));

  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix: number[][] = Array.from({ length: rows }, () => Array(cols).fill(0));
  for (let row = 0; row < rows; row += 1) matrix[row][0] = row;
  for (let col = 0; col < cols; col += 1) matrix[0][col] = col;

  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1;
      matrix[row][col] = Math.min(
        matrix[row - 1][col] + 1,
        matrix[row][col - 1] + 1,
        matrix[row - 1][col - 1] + cost
      );
    }
  }

  const userReversed: DiffToken[] = [];
  const correctReversed: DiffToken[] = [];
  let row = left.length;
  let col = right.length;
  while (row > 0 || col > 0) {
    if (
      row > 0 &&
      col > 0 &&
      left[row - 1] === right[col - 1] &&
      matrix[row][col] === matrix[row - 1][col - 1]
    ) {
      userReversed.push({ char: userChars[row - 1], status: "same" });
      correctReversed.push({ char: answerChars[col - 1], status: "same" });
      row -= 1;
      col -= 1;
    } else if (row > 0 && col > 0 && matrix[row][col] === matrix[row - 1][col - 1] + 1) {
      userReversed.push({ char: userChars[row - 1], status: "wrong" });
      correctReversed.push({ char: answerChars[col - 1], status: "wrong" });
      row -= 1;
      col -= 1;
    } else if (col > 0 && matrix[row][col] === matrix[row][col - 1] + 1) {
      correctReversed.push({ char: answerChars[col - 1], status: "missing" });
      col -= 1;
    } else {
      userReversed.push({ char: userChars[row - 1], status: "extra" });
      row -= 1;
    }
  }

  return {
    user: userReversed.reverse(),
    correct: correctReversed.reverse()
  };
}

export function spellingErrorSummary(diff: SpellingDiff): string {
  const wrong = diff.user.filter((token) => token.status === "wrong").length;
  const extra = diff.user.filter((token) => token.status === "extra").length;
  const missing = diff.correct.filter((token) => token.status === "missing").length;
  const parts: string[] = [];
  if (wrong) parts.push(`替换 ${wrong} 个字母`);
  if (missing) parts.push(`缺少 ${missing} 个字母`);
  if (extra) parts.push(`多写 ${extra} 个字母`);
  return parts.length ? parts.join("，") : "字母顺序需要调整";
}
