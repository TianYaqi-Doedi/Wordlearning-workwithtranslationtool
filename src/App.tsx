import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { db } from "./db";
import { Icon, type IconName } from "./components/Icon";
import { ToastProvider } from "./components/Toast";
import { TodayPage } from "./pages/TodayPage";
import { StudyPage } from "./pages/StudyPage";
import { LibraryPage } from "./pages/LibraryPage";
import { PendingPage } from "./pages/PendingPage";
import { ImportPage } from "./pages/ImportPage";
import { StatsPage } from "./pages/StatsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SpellingPage } from "./pages/SpellingPage";
import { ensureSpellingCardsForLibrary } from "./services";

type PageName = "today" | "library" | "pending" | "import" | "stats" | "settings" | "study" | "spelling";

const validPages: PageName[] = ["today", "library", "pending", "import", "stats", "settings", "study", "spelling"];

function parseHash(): { page: PageName; detail?: string } {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const [first, ...rest] = raw.split(":");
  const page = validPages.includes(first as PageName) ? (first as PageName) : "today";
  return { page, detail: rest.join(":") || undefined };
}

const navigation: Array<{ page: PageName; label: string; icon: IconName }> = [
  { page: "today", label: "今日", icon: "today" },
  { page: "library", label: "词库", icon: "library" },
  { page: "pending", label: "待确认", icon: "pending" },
  { page: "import", label: "导入更新", icon: "import" },
  { page: "stats", label: "学习统计", icon: "stats" },
  { page: "settings", label: "设置", icon: "settings" }
];

export default function App() {
  const [route, setRoute] = useState(parseHash);
  const counts = useLiveQuery(async () => {
    const entries = await db.entries.toArray();
    return {
      active: entries.filter((entry) => !["pending", "ignored"].includes(entry.state)).length,
      pending: entries.filter((entry) => entry.state === "pending").length
    };
  }, []);

  useEffect(() => {
    const onHashChange = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHashChange);
    if (!window.location.hash) window.history.replaceState(null, "", "#today");
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    void ensureSpellingCardsForLibrary();
  }, []);

  function navigate(target: string) {
    window.location.hash = target;
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  if (route.page === "study") {
    return (
      <ToastProvider>
        <StudyPage onNavigate={navigate} />
      </ToastProvider>
    );
  }

  if (route.page === "spelling") {
    return (
      <ToastProvider>
        <SpellingPage
          mode={route.detail === "meaning" ? "meaning" : "audio"}
          onNavigate={navigate}
        />
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <div className="app-shell">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                <rect x="5.2" y="4.5" width="11.5" height="14.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
                <path d="M8.2 4.5v-1h10.2a2 2 0 0 1 2 2v11.7h-3.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <path d="M8.6 9h4.8M8.6 12h4.8M8.6 15h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </div>
            <div className="brand-copy">
              <span className="brand-name">Remind Me</span>
              <span className="brand-tagline">WORD &amp; SENTENCE CARDS</span>
            </div>
          </div>

          <div className="nav-label">学习</div>
          <nav className="nav" aria-label="主导航">
            {navigation.map((item) => (
              <button
                key={item.page}
                className={`nav-item ${route.page === item.page ? "is-active" : ""} ${item.page === "pending" && counts?.pending ? "has-pending" : ""}`}
                type="button"
                onClick={() => navigate(item.page)}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
                {item.page === "library" && counts?.active ? <span className="nav-count">{counts.active}</span> : null}
                {item.page === "pending" && counts?.pending ? <span className="nav-count pending">{counts.pending}</span> : null}
              </button>
            ))}
          </nav>

          <div className="sidebar-spacer" />

          <div className="sync-card">
            <span className="sync-dot" aria-hidden="true" />
            <div className="sync-copy">
              <strong>本地数据已保存</strong>
              <span>离线可用 · 记得定期导出备份</span>
            </div>
          </div>
          <div className="sidebar-footnote">
            <span>Remind Me 0.1</span>
            <span>Local-first</span>
          </div>
        </aside>

        <main className="app-main">
          {route.page === "today" && <TodayPage onNavigate={navigate} />}
          {route.page === "library" && <LibraryPage initialEntryId={route.detail} />}
          {route.page === "pending" && <PendingPage />}
          {route.page === "import" && <ImportPage onNavigate={navigate} />}
          {route.page === "stats" && <StatsPage />}
          {route.page === "settings" && <SettingsPage />}
        </main>
      </div>
    </ToastProvider>
  );
}
