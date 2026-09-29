"use client";

import type { UvIsland, UvOrganizerLayout } from "@/lib/texture/uv-organizer";
import { originalUvToPacked } from "@/lib/texture/uv-organizer";

type Point = [number, number];

function affineFromTriangles(src: [Point, Point, Point], dst: [Point, Point, Point]) {
  const [s0, s1, s2] = src;
  const [d0, d1, d2] = dst;
  const det = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(det) < 1e-8) return null;
  const solve = (v0: number, v1: number, v2: number) => {
    const a = (v0 * (s1[1] - s2[1]) + v1 * (s2[1] - s0[1]) + v2 * (s0[1] - s1[1])) / det;
    const c = (v0 * (s2[0] - s1[0]) + v1 * (s0[0] - s2[0]) + v2 * (s1[0] - s0[0])) / det;
    const e = (v0 * (s1[0] * s2[1] - s2[0] * s1[1]) + v1 * (s2[0] * s0[1] - s0[0] * s2[1]) + v2 * (s0[0] * s1[1] - s1[0] * s0[1])) / det;
    return [a, c, e] as const;
  };
  const x = solve(d0[0], d1[0], d2[0]);
  const y = solve(d0[1], d1[1], d2[1]);
  return { a: x[0], b: y[0], c: x[1], d: y[1], e: x[2], f: y[2] };
}

function mapTriangle(ctx: CanvasRenderingContext2D, source: CanvasImageSource, src: [Point, Point, Point], dst: [Point, Point, Point]) {
  const m = affineFromTriangles(src, dst);
  if (!m) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(dst[0][0], dst[0][1]);
  ctx.lineTo(dst[1][0], dst[1][1]);
  ctx.lineTo(dst[2][0], dst[2][1]);
  ctx.closePath();
  ctx.clip();
  ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

function originalPixel(point: [number, number], width: number, height: number): Point {
  return [point[0] * width, (1 - point[1]) * height];
}

function packedPixel(island: UvIsland, point: [number, number], width: number, height: number): Point {
  const packed = originalUvToPacked(island, point);
  return [packed[0] * width, packed[1] * height];
}

function organizedPixel(island: UvIsland, tri: UvIsland["triangles"][number], vertex: number, width: number, height: number): Point {
  const point = tri.organized?.[vertex];
  if (point) return [point[0] * width, point[1] * height];
  return packedPixel(island, tri.uv[vertex], width, height);
}

export function renderOriginalIntoOrganized(source: HTMLCanvasElement, layout: UvOrganizerLayout, size = 1024) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  for (const island of layout.islands) {
    for (const tri of island.triangles) {
      const src = tri.uv.map((p) => originalPixel(p, source.width, source.height)) as [Point, Point, Point];
      const dst = [0, 1, 2].map((vertex) => organizedPixel(island, tri, vertex, size, size)) as [Point, Point, Point];
      mapTriangle(ctx, source, src, dst);
    }
  }
  return canvas;
}

export function bakeOrganizedIntoOriginal(organized: HTMLCanvasElement, original: HTMLCanvasElement, layout: UvOrganizerLayout, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
  for (const island of layout.islands) {
    for (const tri of island.triangles) {
      const src = [0, 1, 2].map((vertex) => organizedPixel(island, tri, vertex, organized.width, organized.height)) as [Point, Point, Point];
      const dst = tri.uv.map((p) => originalPixel(p, canvas.width, canvas.height)) as [Point, Point, Point];
      mapTriangle(ctx, organized, src, dst);
    }
  }
  return canvas;
}

export function drawOrganizedGuide(ctx: CanvasRenderingContext2D, layout: UvOrganizerLayout, width: number, height: number, selectedIslandId?: string, labels = true) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const island of layout.islands) {
    const selected = island.id === selectedIslandId;
    // Subtle internal topology makes the organized UV usable for livery work
    // without turning it back into the unreadable all-mesh wireframe.
    ctx.strokeStyle = selected ? "rgba(255,255,255,.28)" : "rgba(220,228,232,.18)";
    ctx.lineWidth = selected ? 1.0 : 0.65;
    ctx.beginPath();
    for (const tri of island.triangles) {
      const points = [0, 1, 2].map((vertex) => organizedPixel(island, tri, vertex, width, height)) as [Point, Point, Point];
      ctx.moveTo(points[0][0], points[0][1]); ctx.lineTo(points[1][0], points[1][1]);
      ctx.lineTo(points[2][0], points[2][1]); ctx.closePath();
    }
    ctx.stroke();
    ctx.strokeStyle = selected ? "rgba(255,202,85,.98)" : "rgba(255,104,70,.96)";
    ctx.lineWidth = selected ? 2.4 : 1.2;
    const edges = new Map<string, { a: Point; b: Point; count: number }>();
    const key = (p: Point) => `${Math.round(p[0] * 10000)},${Math.round(p[1] * 10000)}`;
    for (const tri of island.triangles) {
      const points = [0, 1, 2].map((vertex) => organizedPixel(island, tri, vertex, width, height)) as [Point, Point, Point];
      const add = (a: Point, b: Point) => { const ka = key(a), kb = key(b), k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`; const e = edges.get(k); if (e) e.count += 1; else edges.set(k, { a, b, count: 1 }); };
      add(points[0], points[1]); add(points[1], points[2]); add(points[2], points[0]);
    }
    ctx.beginPath();
    for (const edge of edges.values()) {
      if (edge.count !== 1) continue;
      ctx.moveTo(edge.a[0], edge.a[1]); ctx.lineTo(edge.b[0], edge.b[1]);
    }
    ctx.stroke();
    if (labels && island.packed.width * width > 72 && island.packed.height * height > 30) {
      const cx = (island.packed.x + island.packed.width / 2) * width;
      const cy = (island.packed.y + island.packed.height / 2) * height;
      ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const metrics = ctx.measureText(island.label);
      const boxW = Math.min(island.packed.width * width - 6, metrics.width + 12);
      if (boxW > 24) {
        ctx.fillStyle = "rgba(7,10,12,.76)";
        ctx.fillRect(cx - boxW / 2, cy - 10, boxW, 20);
        ctx.fillStyle = selected ? "#ffd26c" : "#ff9278";
        ctx.fillText(island.label, cx, cy, Math.max(10, boxW - 8));
      }
    }
  }
  ctx.restore();
}
