"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { StudioCar } from "./studio-car";
import s from "./landing.module.css";

const glassNames = ["Para-brisa", "Dianteiro esquerdo", "Dianteiro direito", "Traseiro esquerdo", "Traseiro direito", "Vigia esquerdo", "Vigia direito", "Vidro traseiro"];
const levels = [
  { id: "Original", detail: "Sem blindagem" },
  { id: "16T", detail: "Quebra após 16 tiros" },
  { id: "32T", detail: "Quebra após 32 tiros" },
  { id: "64T", detail: "Quebra após 64 tiros" },
  { id: "Full", detail: "Não quebra" },
];

export function ArmorShowcase() {
  const [selected, setSelected] = useState<number[]>([0, 1]);
  const [armor, setArmor] = useState<number[]>([2, 2, 0, 0, 0, 0, 0, 0]);
  const toggle = (index: number) => setSelected(current => current.includes(index) ? current.filter(item => item !== index) : [...current, index]);
  const apply = (level: number) => setArmor(current => current.map((value, index) => selected.includes(index) ? level : value));
  const shared = selected.length && selected.every(index => armor[index] === armor[selected[0]]) ? armor[selected[0]] : -1;

  return <div className={s.armor}>
    <div className={s.armorStage}>
      <StudioCar label="Sedã cinza em 3D com os vidros selecionados em azul" selected={selected} onGlassClick={toggle}/>
      <p className={s.stageHint}>Clique em um vidro para marcar. Arraste para mudar o ângulo.</p>
    </div>
    <div className={s.armorPanel}>
      <div className={s.panelHead}><b>Vidros</b><span aria-live="polite">{selected.length} de {glassNames.length} marcados</span></div>
      <div className={s.glassList}>{glassNames.map((name, index) => <button key={name} type="button" aria-pressed={selected.includes(index)} onClick={() => toggle(index)}>
        <i>{selected.includes(index) ? <Check size={11} strokeWidth={3}/> : null}</i><span>{name}</span><em>{levels[armor[index]].id}</em>
      </button>)}</div>
      <div className={s.panelHead}><b>Nível</b><span>{shared >= 0 ? levels[shared].detail : selected.length ? "Níveis diferentes" : "Marque um vidro"}</span></div>
      <div className={s.levels}>{levels.map((level, index) => <button key={level.id} type="button" disabled={!selected.length} aria-pressed={shared === index} onClick={() => apply(index)}>{level.id}</button>)}</div>
    </div>
  </div>;
}

const sirenRows = [
  "11001100000000001100110000000000",
  "00000000110011000000000011001100",
  "10101010101010100000000000000000",
  "00000000000000001010101010101010",
  "11110000111100001111000011110000",
];

export function SirenPattern() {
  return <div className={s.siren} aria-hidden>{sirenRows.map((row, index) => <div key={index}>{[...row].map((step, column) => <i key={column} data-on={step === "1" || undefined}/>)}</div>)}</div>;
}

const handling = [
  { name: "fInitialDriveForce", min: 0.1, max: 0.6, step: 0.01, value: 0.34 },
  { name: "fBrakeForce", min: 0.2, max: 2, step: 0.05, value: 1.1 },
  { name: "fTractionCurveMax", min: 1, max: 3.5, step: 0.05, value: 2.55 },
];

export function HandlingSliders() {
  const [values, setValues] = useState(handling.map(item => item.value));
  return <div className={s.handling}>{handling.map((item, index) => <label key={item.name}>
    <span>{item.name}</span><output>{values[index].toFixed(2)}</output>
    <input type="range" min={item.min} max={item.max} step={item.step} value={values[index]} style={{ "--fill": `${((values[index] - item.min) / (item.max - item.min)) * 100}%` } as React.CSSProperties} onChange={event => setValues(current => current.map((value, position) => position === index ? Number(event.target.value) : value))}/>
  </label>)}</div>;
}
