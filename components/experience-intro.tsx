"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "./brand-mark";

export function ExperienceIntro() {
  const [visible, setVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const key = "atlas-v7-intro";
    if (window.sessionStorage.getItem(key)) return;
    window.sessionStorage.setItem(key, "1");
    setVisible(true);
    const fade = window.setTimeout(() => setLeaving(true), 1150);
    const done = window.setTimeout(() => setVisible(false), 1750);
    return () => { window.clearTimeout(fade); window.clearTimeout(done); };
  }, []);

  if (!visible) return null;
  return <div className={`atlas-entry ${leaving ? "leaving" : ""}`} aria-hidden>
    <div className="atlas-entry-grid" />
    <div className="atlas-entry-glow" />
    <div className="atlas-entry-core">
      <BrandMark />
      <div className="atlas-entry-line"><i /></div>
      <span>FIVEM CREATOR SYSTEM</span>
      <strong>Build. Inspect. Ship.</strong>
    </div>
  </div>;
}
