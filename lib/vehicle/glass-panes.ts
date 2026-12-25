import type { ParsedMesh } from "@/lib/rage/types";
import type { VehicleWindowSlot } from "./editor-types";

type V3 = [number, number, number];
type Box = { min: V3; max: V3 };
type Island = { meshId: string; faces: number[]; min: V3; max: V3; area: number };
export type GlassPaneShape = { slot: VehicleWindowSlot; faces: Record<string, number[]>; min: V3; max: V3 };
/** One physics child of the YFT, reduced to what is needed to pair it with a visible window. */
export type GlassChild = { key: string; name: string; valid: boolean; slot: VehicleWindowSlot | null; physicsLod: number; box?: Box; glassMaterial?: boolean; spots?: V3[] };
/** name: the YFT says which window it is. place: same spot and size. shared: glass built into a bigger collision. */
export type GlassLink = { child: GlassChild; by: "name" | "place" | "shared" };

function shaderHash(value: string) {
  let h = 0;
  for (let i = 0; i < value.length; i++) { h = (h + value.charCodeAt(i)) >>> 0; h = (h + (h << 10)) >>> 0; h = (h ^ (h >>> 6)) >>> 0; }
  h = (h + (h << 3)) >>> 0; h = (h ^ (h >>> 11)) >>> 0; return (h + (h << 15)) >>> 0;
}
const GLASS_SHADERS = new Set(["vehicle_vehglass", "vehicle_vehglass_inner"].flatMap((name) => [shaderHash(name), shaderHash(name + ".sps")]));

/** The shader says "this is vehicle glass" even when the texture has a generic name. */
export function hasVehicleGlassShader(mesh: ParsedMesh) {
  return GLASS_SHADERS.has(mesh.material?.shaderHash ?? -1) || GLASS_SHADERS.has(mesh.material?.shaderFileHash ?? -1);
}

/** Splits a glass mesh into connected pieces, joining vertices that share a position. */
function islands(mesh: ParsedMesh): Island[] {
  const p = mesh.positions, ix = mesh.indices, n = p.length / 3, up = new Uint32Array(n), seen = new Map<string, number>();
  for (let i = 0; i < n; i++) { const k = Math.round(p[i * 3] * 1000) + "," + Math.round(p[i * 3 + 1] * 1000) + "," + Math.round(p[i * 3 + 2] * 1000), f = seen.get(k); up[i] = f ?? i; if (f === undefined) seen.set(k, i); }
  const root = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let i = 0; i + 2 < ix.length; i += 3) { const a = root(ix[i]); up[root(ix[i + 1])] = a; up[root(ix[i + 2])] = a; }
  const out = new Map<number, Island>();
  for (let i = 0; i + 2 < ix.length; i += 3) {
    const r = root(ix[i]); let o = out.get(r);
    if (!o) out.set(r, o = { meshId: mesh.id, faces: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], area: 0 });
    o.faces.push(i / 3);
    const v = [0, 1, 2].map((c) => [0, 1, 2].map((a) => p[ix[i + c] * 3 + a]));
    for (const q of v) for (let a = 0; a < 3; a++) { if (q[a] < o.min[a]) o.min[a] = q[a]; if (q[a] > o.max[a]) o.max[a] = q[a]; }
    const e = v[1].map((x, a) => x - v[0][a]), f = v[2].map((x, a) => x - v[0][a]);
    o.area += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
  }
  return [...out.values()];
}

const SIDES = [["left", -1], ["right", 1]] as const;
const mid = (b: Box, a: number) => (b.min[a] + b.max[a]) / 2;
const size = (b: Box, a: number) => b.max[a] - b.min[a];
const gap = (a: Box, b: Box) => Math.hypot(mid(a, 0) - mid(b, 0), mid(a, 1) - mid(b, 1), mid(a, 2) - mid(b, 2));

/**
 * Finds every window of the car by place: x is right, y is forward. Works when one mesh holds every pane.
 * It does not need any collision, so a window can be clicked even when the YFT has nothing linked to it.
 * `known` are named window collisions; they decide which slot a side window belongs to.
 */
export function findGlassPanes(glass: ParsedMesh[], vehicle: Box, known: Array<{ slot: VehicleWindowSlot; box: Box }> = []): GlassPaneShape[] {
  const every = glass.flatMap(islands), big = every.filter((i) => i.area > 0.03), res: GlassPaneShape[] = [], used = new Set<Island>();
  const join = (pane: GlassPaneShape, i: Island) => { used.add(i); const list = (pane.faces[i.meshId] ||= []); for (const face of i.faces) list.push(face); for (let a = 0; a < 3; a++) { pane.min[a] = Math.min(pane.min[a], i.min[a]); pane.max[a] = Math.max(pane.max[a], i.max[a]); } };
  const add = (slot: VehicleWindowSlot, main?: Island) => {
    if (!main || res.some((pane) => pane.slot === slot)) return;
    const pane: GlassPaneShape = { slot, faces: {}, min: [...main.min] as V3, max: [...main.max] as V3 };
    // Inner and outer faces of the same window count as one pane.
    for (const i of every) if (!used.has(i) && (i === main || [0, 1, 2].every((a) => mid(i, a) > main.min[a] - 0.06 && mid(i, a) < main.max[a] + 0.06 && Math.abs(mid(i, a) - mid(main, a)) < 0.2))) join(pane, i);
    res.push(pane);
  };
  const belt = vehicle.min[2] + size(vehicle, 2) * 0.42, y0 = mid(vehicle, 1), len = size(vehicle, 1);
  // Windscreens cross the middle of the car. A flat piece is a glass roof.
  const central = big.filter((i) => i.min[0] < 0.1 && i.max[0] > -0.1 && size(i, 0) > 0.35 && size(i, 2) > 0.1 && mid(i, 2) > belt).sort((a, b) => b.area - a.area);
  const near = (slot: VehicleWindowSlot, list: Island[]) => { const k = known.find((item) => item.slot === slot); return k ? list.filter((i) => gap(i, k.box) < 0.5).sort((a, b) => gap(a, k.box) - gap(b, k.box))[0] : undefined; };
  add("windshield_front", near("windshield_front", central) || central.find((i) => mid(i, 1) > y0));
  const front = res[0];
  const behind = central.filter((i) => !used.has(i) && (front ? mid(i, 1) < front.min[1] : mid(i, 1) < y0));
  add("windshield_rear", near("windshield_rear", behind) || behind.find((i) => mid(i, 1) < y0));
  // Headlight covers, tail lights and light bars often use the same glass material. They are not windows.
  const isWindow = (i: Island) => (front ? mid(i, 1) < front.max[1] + 0.05 && mid(i, 2) > front.min[2] - 0.2 && mid(i, 2) < front.max[2] + 0.08 : mid(i, 2) > belt && mid(i, 1) < vehicle.max[1] - len * 0.2) && mid(i, 1) > vehicle.min[1] + len * 0.08;
  for (const [side, sign] of SIDES) {
    const pool = big.filter((i) => !used.has(i) && mid(i, 0) * sign > 0.3 && size(i, 0) < 0.7 && isWindow(i)).sort((a, b) => b.area - a.area);
    const slots = (["front", "rear", "middle"] as const).map((r) => (r + "_" + side) as VehicleWindowSlot);
    for (const slot of slots) add(slot, near(slot, pool.filter((i) => !used.has(i))));
    const free = slots.filter((slot) => !res.some((pane) => pane.slot === slot)), list: Island[] = [];
    for (const i of pool) if (!used.has(i) && list.length < free.length && !list.some((l) => Math.abs(mid(l, 1) - mid(i, 1)) < 0.2)) list.push(i);
    list.sort((a, b) => mid(b, 1) - mid(a, 1)).forEach((i, k) => add(free[k], i));
  }
  // Loose pieces of a window (split glass, borders) go to the closest pane, so no part of it ignores a click.
  for (const i of every) {
    if (used.has(i) || !isWindow(i) || (front && mid(i, 2) > front.max[2] - 0.02)) continue;
    const x = mid(i, 0), side = Math.abs(x) > 0.3 && size(i, 0) < 0.7 ? (x < 0 ? "left" : "right") : "windshield";
    const best = res.filter((pane) => pane.slot.includes(side) || (side !== "windshield" && pane.slot.startsWith("windshield") && [0, 1, 2].every((a) => mid(i, a) > pane.min[a] - 0.7 && mid(i, a) < pane.max[a] + 0.7))).sort((a, b) => gap(a, i) - gap(b, i))[0];
    // The box of the pane stays as it was: it is compared with the collision later.
    const inside = best && [0, 1, 2].every((a) => mid(i, a) > best.min[a] - 0.1 && mid(i, a) < best.max[a] + 0.1);
    if (best && (inside || (i.area > 0.03 && gap(best, i) < 1.1))) { used.add(i); const list = (best.faces[i.meshId] ||= []); for (const face of i.faces) list.push(face); }
  }
  return res;
}

const NOT_GLASS = /wheel|door|chassis|body|shell|frame|bumper|bonnet|hood|boot|trunk|wing|fender|roof|exhaust|engine|seat|light|siren|mirror|hub|susp|spoiler|skirt|grill|interior|dash|steer|extra|mod_/i;
const otherPart = (name: string) => NOT_GLASS.test(name) && !/wind|glass|screen|vidro/i.test(name);
/** Overlap of two boxes, 0 to 1. A few centimetres of slack keep thin panes comparable. */
function overlap(a: Box, b: Box) {
  let both = 1, va = 1, vb = 1;
  for (let i = 0; i < 3; i++) { both *= Math.max(0, Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]) + 0.1); va *= size(a, i) + 0.1; vb *= size(b, i) + 0.1; }
  return both / (va + vb - both);
}

/**
 * Pairs each window with a collision of the YFT: by name or bone, then by place and size, then by the glass
 * already built into a bigger collision (one child for all windows, or a door with its window).
 * A whole door or body is never turned into glass: it only pairs when it already has glass there.
 */
export function linkGlassPanes(panes: GlassPaneShape[], children: GlassChild[], reserved: ReadonlySet<string> = new Set()) {
  const out = new Map<VehicleWindowSlot, GlassLink>(), taken = new Set(reserved);
  for (const child of [...children].sort((a, b) => a.physicsLod - b.physicsLod || Number(otherPart(a.name)) - Number(otherPart(b.name)))) if (child.valid && child.slot && !out.has(child.slot) && !taken.has(child.key) && (child.glassMaterial || !otherPart(child.name))) { out.set(child.slot, { child, by: "name" }); taken.add(child.key); }
  const pairs = panes.filter((pane) => !out.has(pane.slot)).flatMap((pane) => children.flatMap((child) => {
    if (!child.box || taken.has(child.key)) return [];
    const box = child.box, d = gap(pane, box), same = overlap(pane, box), other = otherPart(child.name);
    const fits = (most: number, least: number) => [0, 1, 2].every((a) => size(box, a) < size(pane, a) * most + 0.25 && size(box, a) > size(pane, a) * least - 0.1);
    // A child named after a door counts only when its shape is the window itself, not the door.
    const ok = other ? /door/i.test(child.name) && d < 0.15 && [0, 1, 2].every((a) => Math.abs(size(box, a) - size(pane, a)) < 0.22) : child.valid ? d < 0.7 && same > 0.05 && fits(1.8, 0.35) : (d < 0.2 && fits(1.5, 0.5)) || (d < 0.35 && same > 0.35 && fits(1.6, 0.45));
    return ok ? [{ pane, child, score: d + (child.valid ? 0 : 0.2) + (other ? 0.2 : 0) + (child.physicsLod - 1) * 0.5 }] : [];
  })).sort((a, b) => a.score - b.score);
  for (const { pane, child } of pairs) if (!out.has(pane.slot) && !taken.has(child.key)) { out.set(pane.slot, { child, by: "place" }); taken.add(child.key); }
  for (const pane of panes) {
    if (out.has(pane.slot)) continue;
    const best = children.filter((child) => !reserved.has(child.key)).map((child) => ({ child, n: (child.spots || []).filter((spot) => [0, 1, 2].every((a) => spot[a] > pane.min[a] - 0.1 && spot[a] < pane.max[a] + 0.1)).length })).filter((item) => item.n > 0).sort((a, b) => a.child.physicsLod - b.child.physicsLod || b.n - a.n)[0];
    if (best) out.set(pane.slot, { child: best.child, by: "shared" });
  }
  return out;
}
