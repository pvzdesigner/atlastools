"use client";

import { useEffect, useState } from "react";

type NavigatorWithMemory = Navigator & { deviceMemory?: number };

export type AtlasPerformanceMode = {
  lite: boolean;
  pixelRatio: number;
  maxFps: number;
};

export function usePerformanceMode(): AtlasPerformanceMode {
  const [mode, setMode] = useState<AtlasPerformanceMode>({ lite: false, pixelRatio: 1, maxFps: 30 });

  useEffect(() => {
    const nav = navigator as NavigatorWithMemory;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const cores = nav.hardwareConcurrency || 8;
    const memory = nav.deviceMemory || 8;
    const narrow = window.innerWidth < 900;
    const lite = reduced || cores <= 4 || memory <= 4 || narrow;
    const pixelRatio = lite ? 0.85 : Math.min(window.devicePixelRatio || 1, 1);
    const next = { lite, pixelRatio, maxFps: lite ? 24 : 30 };
    setMode(next);
    document.documentElement.dataset.atlasPerformance = lite ? "lite" : "balanced";
    return () => { delete document.documentElement.dataset.atlasPerformance; };
  }, []);

  return mode;
}
