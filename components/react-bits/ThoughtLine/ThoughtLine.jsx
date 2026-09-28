"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import './ThoughtLine.css';

const glyphs = { sparkle: '✦', dot: '●', bolt: '↯' };

export default function ThoughtLine({
  working = false,
  steps = /** @type {any[]} */ ([]),
  label = 'Thinking…',
  doneLabel = 'Thought for',
  glyph = 'sparkle',
  fontSize = 16,
  breathPeriod = 1.6,
  breathDepth = 0.45,
  settleDuration = 350,
  settleBlur = 2,
  collapsible = false,
  collapseOnSettle = false,
  showTimer = false,
  onSettle = undefined
}) {
  const startRef = useRef(null);
  const [elapsed, setElapsed] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const wasWorking = useRef(false);

  useEffect(() => {
    if (working && !wasWorking.current) {
      startRef.current = performance.now();
      setElapsed(0);
      setCollapsed(false);
    }
    if (!working && wasWorking.current && startRef.current != null) {
      const seconds = (performance.now() - startRef.current) / 1000;
      setElapsed(seconds);
      onSettle?.(seconds);
      if (collapseOnSettle) window.setTimeout(() => setCollapsed(true), settleDuration);
    }
    wasWorking.current = working;
  }, [working, collapseOnSettle, onSettle, settleDuration]);

  useEffect(() => {
    if (!working || !showTimer) return;
    const id = window.setInterval(() => {
      if (startRef.current != null) setElapsed((performance.now() - startRef.current) / 1000);
    }, 100);
    return () => window.clearInterval(id);
  }, [working, showTimer]);

  const activeIndex = useMemo(() => {
    if (!steps.length) return -1;
    if (!working) return steps.length - 1;
    return Math.min(steps.length - 1, Math.floor(elapsed / 0.9));
  }, [elapsed, steps.length, working]);

  return (
    <div
      className={`thought-line ${working ? 'is-working' : 'is-settled'} ${collapsed ? 'is-collapsed' : ''}`}
      style={{
        fontSize,
        '--thought-period': `${breathPeriod}s`,
        '--thought-depth': breathDepth,
        '--thought-settle': `${settleDuration}ms`,
        '--thought-blur': `${settleBlur}px`
      }}
      role="status"
      aria-live="polite"
      onClick={collapsible ? () => setCollapsed(value => !value) : undefined}
    >
      <div className="thought-line__glyph" aria-hidden>{glyphs[glyph] || glyphs.sparkle}</div>
      <div className="thought-line__body">
        <div className="thought-line__label">
          <span>{working ? label : `${doneLabel}${showTimer ? ` ${elapsed.toFixed(1)}s` : ''}`}</span>
          {working && showTimer ? <b className="thought-line__timer">{elapsed.toFixed(1)}s</b> : null}
        </div>
        {steps.length ? <div className="thought-line__steps">
          {steps.map((step, index) => <span key={`${step}-${index}`} className={`thought-line__step ${index < activeIndex ? 'done' : index === activeIndex ? 'active' : ''}`}>{step}</span>)}
        </div> : null}
      </div>
    </div>
  );
}
