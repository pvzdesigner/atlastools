"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { BrandMark } from "./brand-mark";

export function ToolShell({ title, badge, children, onBack, aside, status = "LOCAL" }: { title: string; badge?: string; children: ReactNode; onBack: () => void; aside?: ReactNode; status?: string }) {
  const [controlsOpen, setControlsOpen] = useState(false);
  return (
    <main className={`tool-page v892-tool-page ${controlsOpen ? "atlas-controls-open" : ""}`}>
      <header className="tool-page-header v892-tool-header">
        <button onClick={onBack} className="tool-back"><ArrowLeft size={15} /> hub</button>
        <BrandMark />
        <strong>{title}</strong>
        {badge && <span className="tool-badge">{badge}</span>}
        <div className="v892-tool-status-glass">
            <span className="tool-page-status"><ShieldCheck size={13} /> {status}</span>
        </div>
        {aside && <button className="atlas-controls-toggle tool-back" aria-expanded={controlsOpen} onClick={() => setControlsOpen(value => !value)}>{controlsOpen ? "Fechar controles" : "Controles"}</button>}
      </header>
      <div className={`tool-page-grid ${aside ? "with-aside" : ""}`}>
        <section className="tool-page-main">{children}</section>
        {aside && <aside className="tool-page-aside v892-tool-aside"><div className="v892-tool-aside-scroll">{aside}</div></aside>}
      </div>
    </main>
  );
}
