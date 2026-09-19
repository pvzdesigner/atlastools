import { applyHandlingPreset, parseHandlingMeta, patchHandlingEntry, validateHandling } from "../lib/developer-suite/handling";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`ATLAS Handling Lab test failed: ${message}`);
}

const source = `<CHandlingDataMgr>\n  <HandlingData>\n    <Item type="CHandlingData">\n      <handlingName>ATLAS_TEST</handlingName>\n      <fMass value="1500.000000" />\n      <fInitialDriveForce value="0.300000" />\n      <fBrakeForce value="0.800000" />\n      <fTractionCurveMax value="2.500000" />\n      <vecCentreOfMassOffset x="0.000000" y="0.000000" z="0.000000" />\n    </Item>\n  </HandlingData>\n</CHandlingDataMgr>`;

const entries = parseHandlingMeta(source);
assert(entries.length === 1, "handling.meta fixture should parse one entry");
const original = entries[0];
assert(original.name === "ATLAS_TEST", "handlingName must be preserved");

const preset = applyHandlingPreset(original.scalars, "street");
assert(preset.fInitialDriveForce !== undefined, "street preset must keep drive force");

const patched = patchHandlingEntry(source, original.name, { ...original.scalars, fMass: 1650 }, original.vectors);
assert(patched.includes('fMass value="1650.000000"'), "patched handling must write edited mass");
assert(patched.includes("ATLAS_TEST"), "patching must preserve unrelated handling data");

const validation = validateHandling({ ...original, scalars: { ...original.scalars, fMass: -1 } });
assert(validation.some((item) => item.level === "error" || item.level === "warning"), "invalid mass should be reported");

console.log("ATLAS Handling Lab tests: PASS");
