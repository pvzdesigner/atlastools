'use client';

import { useMemo, useState } from 'react';
import './CurvedInput.css';

// React Bits CurvedInput API, adapted to the RageCore/Next form flow.
export default function CurvedInput({ placeholder = 'Search components...', buttonText = 'Get Started', theme = 'dark', bend = 28, height = 64, width = 450, onSubmit, showButton = true, showIcon = true, type = 'text' }) {
  const [value, setValue] = useState('');
  const radius = useMemo(() => Math.max(16, Math.abs(bend) * 1.2), [bend]);
  const submit = event => { event.preventDefault(); const clean = value.trim(); if (clean) onSubmit?.(clean); };
  return <form className={`curved-input curved-input--${theme}`} style={{ '--ci-width': `${width}px`, '--ci-height': `${height}px`, '--ci-radius': `${radius}px`, '--ci-bend': `${bend}px` }} onSubmit={submit}>
    <div className="curved-input__shell">
      {showIcon ? <span className="curved-input__icon" aria-hidden>⌕</span> : null}
      <input type={type} value={value} onChange={event => setValue(event.target.value)} placeholder={placeholder} aria-label={placeholder}/>
      {showButton ? <button type="submit">{buttonText}<span aria-hidden>→</span></button> : null}
    </div>
  </form>;
}
