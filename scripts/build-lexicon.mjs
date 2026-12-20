import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const sourcePath = path.resolve("node_modules/ecdict/data/dict.json");
const outputPath = path.resolve("public/lexicon.dat");
const source = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
const entries = {};

const hasChinese = (value) => /[\u3400-\u9fff]/.test(value);
const cleanTranslation = (value) =>
  value
    .split(/\\n|\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("[网络]"))
    .slice(0, 5)
    .join("；");

let count = 0;
for (const item of source) {
  const word = String(item.word ?? "").toLowerCase();
  if (!/^[a-z][a-z'-]{1,38}$/.test(word)) continue;
  const translation = cleanTranslation(String(item.translation ?? ""));
  if (!translation || !hasChinese(translation)) continue;

  const bnc = Number(item.bnc) || 0;
  const frq = Number(item.frq) || 0;
  const ranks = [bnc, frq].filter((rank) => rank > 0);
  const bestRank = ranks.length ? Math.min(...ranks) : Number.POSITIVE_INFINITY;
  const tagged = Boolean(item.tag || item.collins || item.oxford);

  if (bestRank > 32000 && !tagged) continue;
  if (translation.length > 420) continue;

  entries[word] = [
    String(item.phonetic ?? "").trim(),
    translation,
    String(item.exchange ?? "").trim(),
    String(item.tag ?? "").trim()
  ];
  count += 1;
}

const json = JSON.stringify({
  version: 1,
  source: "ECDICT (MIT) — compact offline subset",
  entries
});
fs.writeFileSync(outputPath, zlib.gzipSync(Buffer.from(json), { level: 9 }));
console.log(`Built ${count} entries: ${(fs.statSync(outputPath).size / 1024 / 1024).toFixed(2)} MB`);
