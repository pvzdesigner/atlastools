"use client";

import type { ReactNode } from "react";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { BrandMark } from "./brand-mark";
import { GlassSurface, GradualBlur } from "./react-bits/compat";

export function ToolShell({ title, badge, children, onBack, aside, status = "LOCAL" }: { title: string; badge?: string; children: ReactNode; onBack: () => void; aside?: ReactNode; status?: string }) {
  return (
    <main className="tool-page v892-tool-page">
      <header className="tool-page-header v892-tool-header">
        <button onClick={onBack} className="tool-back"><ArrowLeft size={15} /> hub</button>
        <BrandMark />
        <strong>{title}</strong>
        {badge && <span className="tool-badge">{badge}</span>}
        <div className="v892-tool-status-glass">
          <GlassSurface width={124} height={30} borderRadius={11} displace={4} distortionScale={-70} redOffset={4} greenOffset={7} blueOffset={10} brightness={48} opacity={0.66} mixBlendMode="screen" className="v892-tool-glass">
            <span className="tool-page-status"><ShieldCheck size={13} /> {status}</span>
          </GlassSurface>
        </div>
      </header>
      <div className={`tool-page-grid ${aside ? "with-aside" : ""}`}>
        <section className="tool-page-main">{children}</section>
        {aside && <aside className="tool-page-aside v892-tool-aside"><div className="v892-tool-aside-scroll">{aside}</div><GradualBlur target="parent" position="bottom" height="2.75rem" strength={1.35} divCount={4} curve="bezier" exponential={true} opacity={0.72}/></aside>}
      </div>
    </main>
  );
}
