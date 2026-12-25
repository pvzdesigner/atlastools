"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import { ArrowLeft } from "lucide-react";
import { Toast } from "./kit";
import * as C from "./core";
import * as S from "./shield";
import * as T from "./assets";
import "./panel-tools.css";

export const PANEL_TOOLS = {
  manifest: C.Manifest,
  luaperf: C.Perf,
  frameworks: C.Bridge,
  converters: C.Convert,
  scriptaudit: S.Audit,
  servercfg: S.Server,
  eventguard: S.Guard,
  escrow: S.Escrow,
  metaarmor: S.Armor,
  compliance: S.Compliance,
  uvmodel: T.Uv,
  ytdstudio: T.Textures,
  rageformats: T.Formats,
  metaxml: T.Meta,
} satisfies Record<string, ComponentType>;

export type PanelToolId = keyof typeof PANEL_TOOLS;

export function isPanelTool(tool: string): tool is PanelToolId {
  return Object.prototype.hasOwnProperty.call(PANEL_TOOLS, tool);
}

export function PanelTool({ tool, onBack }: { tool: PanelToolId; onBack: () => void }) {
  const Component = PANEL_TOOLS[tool];
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((message: string, error = false) => {
    setToast({ message, error });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 3600);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <Toast.Provider value={show}>
    <div className="rc-panel">
      <button className="btn sm gh rc-back" onClick={onBack}><ArrowLeft size={14}/> Voltar ao hub</button>
      <Component/>
      {toast && <div className={"toast" + (toast.error ? " err" : "")} role="status">{toast.message}</div>}
    </div>
  </Toast.Provider>;
}
