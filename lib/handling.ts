export type HandlingScalarMap = Record<string, number>;
export type HandlingVector = { x: number; y: number; z: number };
export type HandlingEntry = {
  name: string;
  scalars: HandlingScalarMap;
  vectors: Record<string, HandlingVector>;
  raw: string;
  start: number;
  end: number;
};

const SCALAR_TAG = /<([A-Za-z_][\w]*)\b[^>]*\bvalue=["']([^"']+)["'][^>]*\/?>/g;
const VECTOR_TAG = /<([A-Za-z_][\w]*)\b[^>]*\bx=["']([^"']+)["'][^>]*\by=["']([^"']+)["'][^>]*\bz=["']([^"']+)["'][^>]*\/?>/g;
const HANDLING_ITEM = /<Item\b[^>]*type=["']CHandlingData["'][^>]*>[\s\S]*?<\/Item>/gi;

export const HANDLING_GROUPS: Record<string, string[]> = {
  Engine: ["fDriveBiasFront", "nInitialDriveGears", "fInitialDriveForce", "fDriveInertia", "fClutchChangeRateScaleUpShift", "fClutchChangeRateScaleDownShift", "fInitialDriveMaxFlatVel"],
  Brakes: ["fBrakeForce", "fBrakeBiasFront", "fHandBrakeForce"],
  Steering: ["fSteeringLock"],
  Traction: ["fTractionCurveMax", "fTractionCurveMin", "fTractionCurveLateral", "fLowSpeedTractionLossMult", "fTractionBiasFront", "fTractionLossMult"],
  Suspension: ["fSuspensionForce", "fSuspensionCompDamp", "fSuspensionReboundDamp", "fSuspensionUpperLimit", "fSuspensionLowerLimit", "fSuspensionRaise", "fSuspensionBiasFront", "fAntiRollBarForce", "fAntiRollBarBiasFront", "fRollCentreHeightFront", "fRollCentreHeightRear"],
  Body: ["fMass", "fInitialDragCoeff", "fDownforceModifier", "fPercentSubmerged"],
  Damage: ["fCollisionDamageMult", "fWeaponDamageMult", "fDeformationDamageMult", "fEngineDamageMult"],
};

function finite(value: string) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function parseHandlingMeta(xml: string): HandlingEntry[] {
  const entries: HandlingEntry[] = [];
  HANDLING_ITEM.lastIndex = 0;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = HANDLING_ITEM.exec(xml))) {
    const raw = itemMatch[0];
    const name = raw.match(/<handlingName>([\s\S]*?)<\/handlingName>/i)?.[1]?.trim();
    if (!name) continue;
    const scalars: HandlingScalarMap = {};
    const vectors: Record<string, HandlingVector> = {};
    SCALAR_TAG.lastIndex = 0;
    let scalar: RegExpExecArray | null;
    while ((scalar = SCALAR_TAG.exec(raw))) {
      const value = finite(scalar[2]);
      if (value !== undefined) scalars[scalar[1]] = value;
    }
    VECTOR_TAG.lastIndex = 0;
    let vector: RegExpExecArray | null;
    while ((vector = VECTOR_TAG.exec(raw))) {
      const x = finite(vector[2]), y = finite(vector[3]), z = finite(vector[4]);
      if (x !== undefined && y !== undefined && z !== undefined) vectors[vector[1]] = { x, y, z };
    }
    entries.push({ name, scalars, vectors, raw, start: itemMatch.index, end: itemMatch.index + raw.length });
  }
  return entries;
}

export function patchHandlingEntry(xml: string, entryName: string, scalarUpdates: HandlingScalarMap, vectorUpdates: Record<string, HandlingVector> = {}) {
  const entries = parseHandlingMeta(xml);
  const target = entries.find((entry) => entry.name.toLowerCase() === entryName.toLowerCase());
  if (!target) throw new Error(`HandlingData ${entryName} não encontrado.`);
  let raw = target.raw;
  for (const [tag, value] of Object.entries(scalarUpdates)) {
    if (!Number.isFinite(value)) throw new Error(`${tag} precisa ser um número finito.`);
    const expression = new RegExp(`(<${tag}\\b[^>]*\\bvalue=["'])[^"']*(["'][^>]*\\/?>)`, "i");
    if (expression.test(raw)) raw = raw.replace(expression, `$1${value.toFixed(6)}$2`);
  }
  for (const [tag, value] of Object.entries(vectorUpdates)) {
    if (![value.x, value.y, value.z].every(Number.isFinite)) throw new Error(`${tag} contém vetor inválido.`);
    const expression = new RegExp(`<${tag}\\b[^>]*\\bx=["'][^"']*["'][^>]*\\by=["'][^"']*["'][^>]*\\bz=["'][^"']*["'][^>]*\\/?>`, "i");
    const replacement = `<${tag} x="${value.x.toFixed(6)}" y="${value.y.toFixed(6)}" z="${value.z.toFixed(6)}" />`;
    if (expression.test(raw)) raw = raw.replace(expression, replacement);
  }
  return xml.slice(0, target.start) + raw + xml.slice(target.end);
}

export function validateHandling(entry: HandlingEntry) {
  const issues: Array<{ level: "error" | "warning"; field: string; message: string }> = [];
  for (const [field, value] of Object.entries(entry.scalars)) {
    if (!Number.isFinite(value)) issues.push({ level: "error", field, message: "Valor não numérico." });
    if (/Mass$/i.test(field) && value <= 0) issues.push({ level: "error", field, message: "Massa precisa ser maior que zero." });
    if (/BiasFront/i.test(field) && (value < 0 || value > 1)) issues.push({ level: "warning", field, message: "Bias normalmente deve permanecer entre 0 e 1." });
    if (/DriveForce|BrakeForce|TractionCurveMax|TractionCurveMin|SuspensionForce/.test(field) && value < 0) issues.push({ level: "warning", field, message: "Valor negativo pode produzir física inválida ou extrema." });
    if (Math.abs(value) > 100000) issues.push({ level: "warning", field, message: "Valor extremo. Confirme que não houve erro de unidade." });
  }
  const max = entry.scalars.fTractionCurveMax;
  const min = entry.scalars.fTractionCurveMin;
  if (Number.isFinite(max) && Number.isFinite(min) && min > max) issues.push({ level: "warning", field: "fTractionCurveMin", message: "TractionCurveMin está maior que TractionCurveMax." });
  return issues;
}

export type HandlingPreset = "stock" | "street" | "sport" | "super" | "drift" | "offroad" | "police" | "drag";

export function applyHandlingPreset(original: HandlingScalarMap, preset: HandlingPreset): HandlingScalarMap {
  const next = { ...original };
  const mul = (field: string, factor: number, min?: number, max?: number) => {
    if (!Number.isFinite(next[field])) return;
    let value = next[field] * factor;
    if (min !== undefined) value = Math.max(min, value);
    if (max !== undefined) value = Math.min(max, value);
    next[field] = value;
  };
  if (preset === "stock") return next;
  if (preset === "street") {
    mul("fInitialDriveForce", 1.08); mul("fBrakeForce", 1.08); mul("fTractionCurveMax", 1.04); mul("fSuspensionForce", 1.04);
  } else if (preset === "sport") {
    mul("fInitialDriveForce", 1.18); mul("fBrakeForce", 1.16); mul("fTractionCurveMax", 1.10); mul("fTractionCurveMin", 1.08); mul("fSuspensionForce", 1.12); mul("fSteeringLock", 1.05);
  } else if (preset === "super") {
    mul("fInitialDriveForce", 1.32); mul("fBrakeForce", 1.28); mul("fTractionCurveMax", 1.18); mul("fTractionCurveMin", 1.15); mul("fSuspensionForce", 1.20); mul("fDownforceModifier", 1.25);
  } else if (preset === "drift") {
    mul("fInitialDriveForce", 1.22); mul("fTractionCurveMax", 0.88); mul("fTractionCurveMin", 0.78); mul("fLowSpeedTractionLossMult", 1.35); mul("fSteeringLock", 1.30, 20, 65); next.fDriveBiasFront = Math.min(0.2, next.fDriveBiasFront ?? 0);
  } else if (preset === "offroad") {
    mul("fTractionCurveMax", 1.08); mul("fTractionLossMult", 0.82); mul("fSuspensionForce", 1.18); mul("fSuspensionUpperLimit", 1.35); mul("fSuspensionLowerLimit", 1.35);
  } else if (preset === "police") {
    mul("fInitialDriveForce", 1.18); mul("fBrakeForce", 1.24); mul("fTractionCurveMax", 1.12); mul("fSuspensionForce", 1.10); mul("fSteeringLock", 1.08);
  } else if (preset === "drag") {
    mul("fInitialDriveForce", 1.48); mul("fTractionCurveMax", 1.20); mul("fTractionCurveMin", 1.18); mul("fSteeringLock", 0.78); next.fDriveBiasFront = Math.min(0.05, next.fDriveBiasFront ?? 0);
  }
  return next;
}

export function handlingDiff(original: HandlingScalarMap, edited: HandlingScalarMap) {
  return Object.keys({ ...original, ...edited }).flatMap((field) => {
    const before = original[field];
    const after = edited[field];
    if (!Number.isFinite(before) || !Number.isFinite(after) || Math.abs(before - after) < 1e-9) return [];
    return [{ field, before, after, delta: after - before }];
  });
}
