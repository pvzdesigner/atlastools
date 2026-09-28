'use client';

import { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import './PillNav.css';

// Next.js adaptation of the React Bits PillNav registry component.
// Anchor links are used instead of react-router-dom so the landing works
// without a second router/provider.
export default function PillNav({ items = /** @type {any[]} */ ([]), activeHref = '', className = '', ease = 'power2.easeOut', baseColor = '#0d1113', pillColor = '#f4f4f1', hoveredPillTextColor = '#ffffff', pillTextColor = '#111416', initialLoadAnimation = true }) {
  const [open, setOpen] = useState(false);
  const circles = useRef([]);
  const timelines = useRef([]);
  const navRef = useRef(null);

  useEffect(() => {
    const layout = () => {
      circles.current.forEach((circle, index) => {
        if (!circle?.parentElement) return;
        const pill = circle.parentElement;
        const { width: w, height: h } = pill.getBoundingClientRect();
        const r = ((w * w) / 4 + h * h) / (2 * h);
        const d = Math.ceil(2 * r) + 2;
        const delta = Math.ceil(r - Math.sqrt(Math.max(0, r * r - (w * w) / 4))) + 1;
        circle.style.width = `${d}px`; circle.style.height = `${d}px`; circle.style.bottom = `-${delta}px`;
        gsap.set(circle, { xPercent: -50, scale: 0, transformOrigin: `50% ${d - delta}px` });
        const normal = pill.querySelector('.pill-label');
        const hover = pill.querySelector('.pill-label-hover');
        if (normal) gsap.set(normal, { y: 0 });
        if (hover) gsap.set(hover, { y: h + 20, opacity: 0 });
        timelines.current[index]?.kill();
        const tl = gsap.timeline({ paused: true });
        tl.to(circle, { scale: 1.2, duration: .45, ease }, 0);
        if (normal) tl.to(normal, { y: -(h + 8), duration: .45, ease }, 0);
        if (hover) tl.to(hover, { y: 0, opacity: 1, duration: .45, ease }, 0);
        timelines.current[index] = tl;
      });
    };
    layout();
    const resize = () => layout();
    window.addEventListener('resize', resize);
    document.fonts?.ready?.then(layout).catch(() => {});
    if (initialLoadAnimation && navRef.current) gsap.fromTo(navRef.current, { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: .5, ease });
    return () => window.removeEventListener('resize', resize);
  }, [items, ease, initialLoadAnimation]);

  const enter = i => timelines.current[i]?.tweenTo(timelines.current[i].duration(), { duration: .22, ease });
  const leave = i => timelines.current[i]?.tweenTo(0, { duration: .18, ease });
  const vars = { '--base': baseColor, '--pill-bg': pillColor, '--hover-text': hoveredPillTextColor, '--pill-text': pillTextColor };

  return <div ref={navRef} className={`pill-nav-container ${className}`} style={vars}>
    <nav className="pill-nav" aria-label="Navegação principal">
      <div className="pill-nav-items desktop-only"><ul className="pill-list">
        {items.map((item, i) => <li key={item.href}>
          <a href={item.href} className={`pill${activeHref === item.href ? ' is-active' : ''}`} onMouseEnter={() => enter(i)} onMouseLeave={() => leave(i)}>
            <span className="hover-circle" ref={el => { circles.current[i] = el; }} aria-hidden/>
            <span className="label-stack"><span className="pill-label">{item.label}</span><span className="pill-label-hover" aria-hidden>{item.label}</span></span>
          </a>
        </li>)}
      </ul></div>
      <button className="mobile-menu-button mobile-only" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-label="Abrir menu"><span/><span/></button>
    </nav>
    {open ? <div className="mobile-menu-popover mobile-only"><ul>{items.map(item => <li key={item.href}><a href={item.href} onClick={() => setOpen(false)}>{item.label}</a></li>)}</ul></div> : null}
  </div>;
}
