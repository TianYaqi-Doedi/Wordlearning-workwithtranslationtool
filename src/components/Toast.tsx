import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

interface ToastState {
  message: string;
  tone: "default" | "success" | "error";
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastState["tone"]) => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => undefined
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "default") => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    setToast({ message, tone });
    timerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={`toast ${toast ? "is-visible" : ""} ${toast?.tone ?? ""}`} role="status" aria-live="polite">
        {toast?.message ?? ""}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
