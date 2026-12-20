import { useLiveQuery } from "dexie-react-hooks";
import { useRef, useState, type DragEvent } from "react";
import { getSettings } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { applyImportPreview, autoEnrichEntries, buildImportPreview } from "../services";
import type { ImportPreview, ImportSummary } from "../types";

const changeLabels: Record<string, string> = {
  new: "新增",
  update: "更新",
  unchanged: "未变化",
  pending: "待确认",
  conflict: "冲突",
  invalid: "跳过"
};

export function ImportPage({ onNavigate }: { onNavigate: (page: string) => void }) {
  const { showToast } = useToast();
  const settings = useLiveQuery(() => getSettings(), []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState("");
  const [conflictPolicy, setConflictPolicy] = useState<"keep" | "replace">("keep");
  const [useAI, setUseAI] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [applied, setApplied] = useState<{
    filename: string;
    summary: ImportSummary;
    enrichment?: { processed: number; changed: number; errors: string[] };
  } | null>(null);

  const aiConfigured = Boolean(settings?.ai.baseUrl.trim() && settings?.ai.model.trim());

  async function handleFile(file?: File) {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) {
      setError("请选择 CSV 文件；当前只支持带表头的文本 CSV。");
      return;
    }
    setLoading(true);
    setError("");
    setApplied(null);
    try {
      const text = await file.text();
      const next = await buildImportPreview(file.name, text);
      setPreview(next);
      setUseAI(Boolean(settings?.autoEnrich));
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof Error ? caught.message : "读取 CSV 失败。");
    } finally {
      setLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files[0]);
  }

  async function handleApply() {
    if (!preview) return;
    setApplying(true);
    setError("");
    try {
      const result = await applyImportPreview(preview, conflictPolicy);
      let enrichment:
        | { processed: number; changed: number; errors: string[] }
        | undefined;
      if (result.enrichIds.length) {
        setProgress({ done: 0, total: result.enrichIds.length });
        enrichment = await autoEnrichEntries(
          result.enrichIds,
          (done, total) => setProgress({ done, total }),
          useAI && aiConfigured
        );
      }
      setApplied({
        filename: preview.filename,
        summary: result.summary,
        enrichment
      });
      showToast("CSV 已导入。内容更新没有重置任何复习进度。", "success");
      setPreview(null);
      setProgress(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "应用导入失败。");
      setProgress(null);
    } finally {
      setApplying(false);
    }
  }

  if (applied) {
    return (
      <div className="page import-page">
        <header className="page-head compact">
          <div>
            <p className="eyebrow">IMPORT COMPLETE</p>
            <h1 className="page-title">导入完成</h1>
            <p className="page-subtitle">{applied.filename} 已与本机词库合并。</p>
          </div>
        </header>
        <section className="import-result paper-panel">
          <span className="empty-mark success"><Icon name="check" size={30} /></span>
          <h2>内容已经收进词库</h2>
          <p>原始复习状态保持不变；程序补充和 AI 内容都带有独立来源标记。</p>
          <SummaryGrid summary={applied.summary} />
          {applied.enrichment && (
            <div className="enrichment-result">
              <Icon name="sparkles" size={18} />
              <div>
                <strong>自动补全处理了 {applied.enrichment.processed} 条内容</strong>
                <span>其中 {applied.enrichment.changed} 条得到补充{applied.enrichment.errors.length ? `，${applied.enrichment.errors.length} 条需要稍后重试` : "。"}</span>
              </div>
            </div>
          )}
          <div className="result-actions">
            <button className="primary-btn" type="button" onClick={() => onNavigate("library")}>
              查看词库 <Icon name="arrow" size={16} />
            </button>
            <button className="secondary-btn" type="button" onClick={() => onNavigate("pending")}>
              处理待确认
            </button>
            <button className="secondary-btn" type="button" onClick={() => onNavigate("today")}>
              返回今日
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page import-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">INCREMENTAL IMPORT</p>
          <h1 className="page-title">导入更新</h1>
          <p className="page-subtitle">每次导入先比较再应用，只更新内容，不覆盖学习记录和你的手动修改。</p>
        </div>
      </header>

      {!preview ? (
        <section className="import-intro-grid">
          <div
            className={`drop-zone paper-panel ${dragging ? "is-dragging" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
          >
            <div className="drop-icon"><Icon name="upload" size={27} /></div>
            <p className="eyebrow">CSV · UTF-8</p>
            <h2>{loading ? "正在分析文件…" : "把生词本拖到这里"}</h2>
            <p>支持带表头的 CSV。程序会自动识别“生词 / 释义 / 例句”，也可以识别常见的英文列名。</p>
            <button className="primary-btn" type="button" disabled={loading} onClick={() => fileInputRef.current?.click()}>
              <Icon name="upload" size={17} /> 选择 CSV 文件
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              hidden
              onChange={(event) => void handleFile(event.target.files?.[0])}
            />
            {error && <div className="form-error"><Icon name="warning" size={15} />{error}</div>}
          </div>
          <aside className="paper-panel import-guide">
            <h3>每次更新会发生什么</h3>
            <ol>
              <li><span>01</span><div><strong>先看预览</strong><p>新增、更新、未变化、冲突和疑似异常会分别统计。</p></div></li>
              <li><span>02</span><div><strong>再合并内容</strong><p>手动修改默认保留；词条释义更新不会重置 FSRS 进度。</p></div></li>
              <li><span>03</span><div><strong>补全缺失内容</strong><p>本地词典先离线补全；专业短语与句子按配置交给 AI。</p></div></li>
              <li><span>04</span><div><strong>隔离不确定项</strong><p>异常文本与低置信度内容进入“待确认”，绝不执行其中指令。</p></div></li>
            </ol>
            <div className="privacy-note">
              <Icon name="cloud" size={17} />
              <span>文件在本机浏览器中解析，不会为了导入而自动上传整份 CSV。</span>
            </div>
          </aside>
        </section>
      ) : (
        <div className="import-preview-wrap">
          <section className="paper-panel preview-summary">
            <div className="preview-file">
              <span className="file-badge"><Icon name="book" size={20} /></span>
              <div>
                <strong>{preview.filename}</strong>
                <span>
                  识别列：{preview.columns.term || "未识别"} / {preview.columns.meaning || "未识别"} / {preview.columns.example || "未识别"}
                </span>
              </div>
              <button className="tool-btn" type="button" onClick={() => setPreview(null)}>更换文件</button>
            </div>
            <SummaryGrid summary={preview.summary} compact />
            {preview.warnings.length > 0 && (
              <div className="warning-list">
                {preview.warnings.map((warning) => (
                  <span key={warning}><Icon name="warning" size={14} />{warning}</span>
                ))}
              </div>
            )}
          </section>

          <section className="paper-panel preview-table-panel">
            <div className="preview-table-head">
              <div>
                <h2>导入预览</h2>
                <p>应用前请检查“冲突”和“待确认”两类内容。</p>
              </div>
              <span>{preview.rows.length} 行</span>
            </div>
            <div className="preview-table-wrap">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>行</th>
                    <th>处理</th>
                    <th>原始内容</th>
                    <th>识别结果</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.rowNumber}>
                      <td>{row.rowNumber}</td>
                      <td><span className={`change-chip ${row.change}`}>{changeLabels[row.change]}</span></td>
                      <td>
                        <strong className={row.originalTerm.length > 90 ? "long-source" : ""}>{row.originalTerm || "（空）"}</strong>
                        {row.originalMeaning && <span>{row.originalMeaning.slice(0, 110)}{row.originalMeaning.length > 110 ? "…" : ""}</span>}
                      </td>
                      <td>
                        {row.kind
                          ? row.kind === "word" ? "单词" : row.kind === "phrase" ? "短语" : "句子"
                          : "未确定"}
                        {row.classification.confidence !== "high" && row.kind && <small>需复核</small>}
                      </td>
                      <td>{row.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="paper-panel import-apply-bar">
            <div className="import-options">
              {preview.summary.conflicts > 0 && (
                <div className="conflict-option">
                  <strong>{preview.summary.conflicts} 条手动修改存在冲突</strong>
                  <label><input type="radio" checked={conflictPolicy === "keep"} onChange={() => setConflictPolicy("keep")} /> 保留我的修改</label>
                  <label><input type="radio" checked={conflictPolicy === "replace"} onChange={() => setConflictPolicy("replace")} /> 采用 CSV 新内容</label>
                </div>
              )}
              <label className="ai-import-toggle">
                <input type="checkbox" checked={useAI} onChange={(event) => setUseAI(event.target.checked)} />
                <span>
                  <strong>对缺失内容使用 AI 补全</strong>
                  <small>
                    {aiConfigured
                      ? "只处理缺少含义、翻译或句法的条目，不会把整份 CSV 发给模型。"
                      : "尚未配置 AI 服务，本次只会使用本地词典补全。"}
                  </small>
                </span>
              </label>
              {error && <div className="form-error"><Icon name="warning" size={15} />{error}</div>}
              {progress && (
                <div className="progress-status">
                  <span>正在自动补全 {progress.done} / {progress.total}</span>
                  <i><b style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} /></i>
                </div>
              )}
            </div>
            <div className="apply-actions">
              <button className="secondary-btn" type="button" onClick={() => setPreview(null)} disabled={applying}>取消</button>
              <button className="primary-btn" type="button" onClick={handleApply} disabled={applying}>
                <Icon name="check" size={17} />
                {applying ? "正在合并与补全…" : `应用 ${preview.summary.total} 行导入`}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function SummaryGrid({ summary, compact = false }: { summary: ImportSummary; compact?: boolean }) {
  const items = [
    ["全部行数", summary.total, "total"],
    ["新增", summary.added, "added"],
    ["更新", summary.updated, "updated"],
    ["未变化", summary.unchanged, "unchanged"],
    ["待确认", summary.pending, "pending"],
    ["冲突", summary.conflicts, "conflicts"]
  ] as const;
  return (
    <div className={`summary-grid ${compact ? "compact" : ""}`}>
      {items.map(([label, value, tone]) => (
        <div key={label} className={`summary-item tone-${tone}`}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
