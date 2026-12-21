import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, useState } from "react";
import { db, getSettings, saveSettings } from "../db";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { testAIConnection } from "../lib/enrichment";
import { autoEnrichEntries, clearAllData, exportBackup, importBackup } from "../services";
import type { AppSettings } from "../types";

export function SettingsPage() {
  const { showToast } = useToast();
  const stored = useLiveQuery(() => getSettings(), []);
  const [form, setForm] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [enrichProgress, setEnrichProgress] = useState("");
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (stored && !form) setForm(stored);
  }, [stored, form]);

  if (!form) return <div className="page-loading">正在读取设置…</div>;

  function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  async function handleSave() {
    if (!form) return;
    setSaving(true);
    try {
      const saved = await saveSettings({
        dailyNewLimit: Math.max(0, Math.round(form.dailyNewLimit)),
        dailyReviewLimit: Math.max(1, Math.round(form.dailyReviewLimit)),
        spellingNewLimit: Math.max(0, Math.round(form.spellingNewLimit)),
        spellingReviewLimit: Math.max(1, Math.round(form.spellingReviewLimit)),
        desiredRetention: Math.min(0.98, Math.max(0.7, form.desiredRetention)),
        autoEnrich: form.autoEnrich,
        dictionaryEnabled: form.dictionaryEnabled,
        ai: {
          baseUrl: form.ai.baseUrl.trim(),
          apiKey: form.ai.apiKey.trim(),
          model: form.ai.model.trim()
        }
      });
      setForm(saved);
      showToast("设置已保存在本机。", "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "保存设置失败。", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestAI() {
    if (!form) return;
    setTesting(true);
    try {
      const message = await testAIConnection({
        baseUrl: form.ai.baseUrl.trim(),
        apiKey: form.ai.apiKey.trim(),
        model: form.ai.model.trim()
      });
      showToast(message, "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "连接测试失败。", "error");
    } finally {
      setTesting(false);
    }
  }

  async function handleEnrichMissing() {
    if (!form) return;
    setEnriching(true);
    try {
      await handleSave();
      const entries = await db.entries.toArray();
      const ids = entries
        .filter((entry) => {
          if (entry.state === "ignored") return false;
          if (entry.kind === "sentence") {
            return !entry.sentence?.translation || !entry.sentence?.mainClause || !entry.sentence?.syntaxNotes.length;
          }
          return !entry.meanings.length;
        })
        .map((entry) => entry.id);
      if (!ids.length) {
        showToast("没有发现缺少核心含义、翻译或句法讲解的内容。", "default");
        return;
      }
      const result = await autoEnrichEntries(
        ids,
        (done, total) => setEnrichProgress(`${done} / ${total}`),
        form.autoEnrich
      );
      showToast(`已处理 ${result.processed} 条，补全 ${result.changed} 条。`, "success");
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "自动补全失败。", "error");
    } finally {
      setEnriching(false);
      setEnrichProgress("");
    }
  }

  async function handleBackupImport(file?: File) {
    if (!file) return;
    if (!window.confirm("恢复备份会替换当前本机数据。确定继续吗？")) {
      if (backupInputRef.current) backupInputRef.current.value = "";
      return;
    }
    try {
      await importBackup(file, "replace");
      showToast("备份已恢复。", "success");
      setForm(await getSettings());
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "恢复备份失败。", "error");
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = "";
    }
  }

  async function handleClear() {
    if (!window.confirm("确定清空全部词条、复习记录和设置吗？建议先导出备份。此操作无法撤销。")) return;
    await clearAllData();
    setForm(await getSettings());
    showToast("本机数据已清空。", "success");
  }

  return (
    <div className="page settings-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">PREFERENCES</p>
          <h1 className="page-title">设置</h1>
          <p className="page-subtitle">学习节奏、离线词典、AI 服务和本地备份都只保存在你的设备上。</p>
        </div>
        <button className="primary-btn" type="button" onClick={handleSave} disabled={saving}>
          <Icon name="save" size={16} /> {saving ? "正在保存…" : "保存设置"}
        </button>
      </header>

      <div className="settings-grid">
        <section className="paper-panel settings-card">
          <div className="settings-card-head">
            <span className="settings-icon"><Icon name="today" size={19} /></span>
            <div><h2>学习节奏</h2><p>控制每天进入队列的新内容和复习压力。</p></div>
          </div>
          <div className="settings-fields three">
            <label>
              <span>每日新学上限</span>
              <input
                type="number"
                min={0}
                max={200}
                value={form.dailyNewLimit}
                onChange={(event) => update("dailyNewLimit", Number(event.target.value))}
              />
              <small>首次学习新词条的最大数量</small>
            </label>
            <label>
              <span>每日复习上限</span>
              <input
                type="number"
                min={1}
                max={500}
                value={form.dailyReviewLimit}
                onChange={(event) => update("dailyReviewLimit", Number(event.target.value))}
              />
              <small>超过上限的到期卡会保留到之后</small>
            </label>
            <label>
              <span>目标记忆率</span>
              <div className="range-field">
                <input
                  type="range"
                  min={80}
                  max={97}
                  value={Math.round(form.desiredRetention * 100)}
                  onChange={(event) => update("desiredRetention", Number(event.target.value) / 100)}
                />
                <strong>{Math.round(form.desiredRetention * 100)}%</strong>
              </div>
              <small>越高越不容易忘，复习也越频繁</small>
            </label>
          </div>
        </section>

        <section className="paper-panel settings-card">
          <div className="settings-card-head">
            <span className="settings-icon"><Icon name="edit" size={19} /></span>
            <div><h2>拼写练习</h2><p>听音拼写与看义拼写各自使用同样的每日上限，但队列和 FSRS 状态完全独立。</p></div>
          </div>
          <div className="settings-fields two">
            <label>
              <span>每个模块每日新练上限</span>
              <input
                type="number"
                min={0}
                max={200}
                value={form.spellingNewLimit}
                onChange={(event) => update("spellingNewLimit", Number(event.target.value))}
              />
              <small>听音、看义分别计算，不影响闪卡新学数量</small>
            </label>
            <label>
              <span>每个模块每日复习上限</span>
              <input
                type="number"
                min={1}
                max={500}
                value={form.spellingReviewLimit}
                onChange={(event) => update("spellingReviewLimit", Number(event.target.value))}
              />
              <small>包含到期拼写卡和需要隐藏重测的卡片</small>
            </label>
          </div>
          <div className="license-note">
            <Icon name="info" size={15} />
            拼写只考察已经在闪卡中学过的单词，导入的生词不会直接进入拼写队列。首拼错误时先完成纠错，再隔 3 张卡隐藏答案独立重测。
          </div>
        </section>

        <section className="paper-panel settings-card">
          <div className="settings-card-head">
            <span className="settings-icon"><Icon name="book" size={19} /></span>
            <div><h2>本地词典</h2><p>内置约 4 万条常用词的 ECDICT 精简数据。</p></div>
          </div>
          <label className="toggle-row">
            <span>
              <strong>使用本地词典自动补全</strong>
              <small>仅补缺失的音标和中文含义；结果标记为“词典补充”，可随时修改。</small>
            </span>
            <input
              type="checkbox"
              checked={form.dictionaryEnabled}
              onChange={(event) => update("dictionaryEnabled", event.target.checked)}
            />
            <i />
          </label>
          <div className="license-note">
            <Icon name="info" size={15} />
            离线词典来自 ECDICT（MIT），采用精简子集，仅在需要查询时首次加载约 1.4 MB 数据。
          </div>
        </section>

        <section className="paper-panel settings-card ai-settings-card">
          <div className="settings-card-head">
            <span className="settings-icon"><Icon name="sparkles" size={19} /></span>
            <div>
              <h2>AI 补全</h2>
              <p>接入兼容 OpenAI Chat Completions 格式的服务，用于短语、例句和句法讲解。</p>
            </div>
          </div>
          <div className="settings-fields">
            <label>
              <span>服务地址 Base URL</span>
              <input
                value={form.ai.baseUrl}
                onChange={(event) => update("ai", { ...form.ai, baseUrl: event.target.value })}
                placeholder="例如 https://api.openai.com/v1"
                autoComplete="off"
              />
              <small>程序会请求该地址下的 /chat/completions</small>
            </label>
            <div className="settings-fields two">
              <label>
                <span>模型</span>
                <input
                  value={form.ai.model}
                  onChange={(event) => update("ai", { ...form.ai, model: event.target.value })}
                  placeholder="例如 gpt-4.1-mini / deepseek-chat"
                  autoComplete="off"
                />
              </label>
              <label>
                <span>API Key</span>
                <input
                  type="password"
                  value={form.ai.apiKey}
                  onChange={(event) => update("ai", { ...form.ai, apiKey: event.target.value })}
                  placeholder="仅保存在当前浏览器"
                  autoComplete="new-password"
                />
              </label>
            </div>
          </div>
          <label className="toggle-row">
            <span>
              <strong>自动补全缺失的核心内容</strong>
              <small>只发送缺少含义、翻译或句法讲解的条目，不会自动上传整份 CSV 或已有学习记录。</small>
            </span>
            <input
              type="checkbox"
              checked={form.autoEnrich}
              onChange={(event) => update("autoEnrich", event.target.checked)}
            />
            <i />
          </label>
          <div className="ai-actions">
            <button className="secondary-btn" type="button" onClick={handleTestAI} disabled={testing}>
              <Icon name="cloud" size={16} /> {testing ? "正在测试连接…" : "测试连接"}
            </button>
            <button className="secondary-btn" type="button" onClick={handleEnrichMissing} disabled={enriching}>
              <Icon name="sparkles" size={16} /> {enriching ? `正在补全 ${enrichProgress}` : "扫描并补全缺失内容"}
            </button>
          </div>
          <div className="privacy-note warm">
            <Icon name="warning" size={16} />
            <span>浏览器会直接连接你填写的服务地址。若服务商禁止跨域请求，连接会失败；程序不会把密钥发送到其他地址。</span>
          </div>
        </section>

        <section className="paper-panel settings-card">
          <div className="settings-card-head">
            <span className="settings-icon"><Icon name="download" size={19} /></span>
            <div><h2>备份与恢复</h2><p>完整备份包括词条、学习卡、FSRS 状态、复习日志和设置。</p></div>
          </div>
          <div className="backup-actions">
            <button className="secondary-btn" type="button" onClick={() => void exportBackup()}>
              <Icon name="download" size={16} /> 导出完整备份
            </button>
            <button className="secondary-btn" type="button" onClick={() => backupInputRef.current?.click()}>
              <Icon name="upload" size={16} /> 从备份恢复
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(event) => void handleBackupImport(event.target.files?.[0])}
            />
          </div>
          <div className="privacy-note">
            <Icon name="info" size={15} />
            第一版数据保存在当前浏览器。清除浏览器站点数据前请先导出备份。云端同步会在后续阶段单独接入。
          </div>
        </section>

        <section className="paper-panel settings-card danger-card">
          <div className="settings-card-head">
            <span className="settings-icon danger"><Icon name="trash" size={19} /></span>
            <div><h2>清空本机数据</h2><p>删除当前浏览器中的全部词条、学习记录和设置。</p></div>
          </div>
          <button className="danger-btn" type="button" onClick={handleClear}><Icon name="trash" size={16} /> 清空全部数据</button>
        </section>
      </div>
    </div>
  );
}
