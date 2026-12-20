export interface ParsedCsv {
  headers: string[];
  records: Array<Record<string, string>>;
}

export function parseCsv(input: string): string[][] {
  const source = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (inQuotes) {
    throw new Error("CSV 中存在未闭合的引号。");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

const columnAliases = {
  term: ["生词", "单词", "词条", "句子", "term", "word", "entry", "text", "vocabulary"],
  meaning: ["释义", "含义", "中文", "翻译", "解释", "meaning", "definition", "translation", "gloss"],
  example: ["例句", "句子", "example", "examples", "sentence", "context"]
} as const;

type ColumnKey = keyof typeof columnAliases;

function findColumn(headers: string[], key: ColumnKey, used: Set<string>): string {
  const aliases = columnAliases[key];
  const exact = headers.find(
    (header) => !used.has(header) && aliases.some((alias) => header.trim().toLowerCase() === alias)
  );
  if (exact) return exact;
  const partial = headers.find(
    (header) => !used.has(header) && aliases.some((alias) => header.toLowerCase().includes(alias))
  );
  return partial ?? headers.find((header) => !used.has(header)) ?? "";
}

export function detectColumns(headers: string[]): {
  term: string;
  meaning: string;
  example: string;
} {
  const used = new Set<string>();
  const term = findColumn(headers, "term", used);
  if (term) used.add(term);
  const meaning = findColumn(headers, "meaning", used);
  if (meaning) used.add(meaning);
  const example = findColumn(headers, "example", used);
  return { term, meaning, example };
}

export function parseVocabularyCsv(input: string): ParsedCsv {
  const matrix = parseCsv(input);
  if (!matrix.length) throw new Error("CSV 文件为空。");
  const headers = matrix[0].map((header, index) => header.trim() || `第 ${index + 1} 列`);
  const records = matrix.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = (cells[index] ?? "").trim();
    });
    return record;
  });
  return { headers, records };
}
