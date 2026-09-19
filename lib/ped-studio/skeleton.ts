import { inflateSync } from "fflate";
import type { ParsedSkeleton } from "@/lib/rage/types";
import type { PedBone } from "./types";

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  let size = ((((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) + (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 0x1) << 4)) * unit);
  for (let i = 0; i < 4; i += 1) if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  return size;
}

const BONE_PATTERNS = [
  /^(SKEL|PH|IK|MH|FACIAL|FB|RB|SM|SPR|BONETAG|BONE)[_A-Za-z0-9.-]{1,80}$/i,
  /^(head|neck|spine|pelvis|root|clavicle|thigh|calf|foot|toe|hand|finger|forearm|upperarm)[_A-Za-z0-9.-]{0,60}$/i,
];


export function pedBonesFromParsedSkeleton(skeleton: ParsedSkeleton): PedBone[] {
  const bones: PedBone[] = skeleton.bones.map((bone) => ({
    id: `bone:${skeleton.id}:${bone.index}:${bone.id}`,
    name: bone.name || `Bone_${bone.index}`,
    index: bone.index,
    boneId: bone.id,
    sourceOffset: bone.sourceOffset,
    parentIndex: bone.parentIndex >= 0 ? bone.parentIndex : undefined,
    children: [],
    rotation: bone.rotation,
    translation: bone.translation,
    scale: bone.scale,
    source: "ydd-skeleton",
  }));

  for (const bone of bones) {
    if (bone.parentIndex === undefined || bone.parentIndex < 0 || bone.parentIndex >= bones.length) continue;
    const parent = bones[bone.parentIndex];
    bone.parentId = parent.id;
    parent.children.push(bone.id);
  }
  return bones;
}

export function extractPedBonesFromYft(file: Uint8Array): { bones: PedBone[]; warning?: string } {
  if (file.byteLength < 16) return { bones: [], warning: "YFT pequeno demais para inspeção de skeleton." };
  const sig = new TextDecoder("ascii").decode(file.subarray(0, 4));
  if (sig !== "RSC7") return { bones: [], warning: sig === "RSC8" ? "Skeleton RSC8/Enhanced ainda não é suportado." : "YFT não é RSC7." };
  const header = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const cpuSize = sizeFromFlag(header.getUint32(8, true));
  let data: Uint8Array;
  try { data = inflateSync(file.subarray(16)); } catch { return { bones: [], warning: "Não foi possível descompactar YFT para inspecionar skeleton." }; }
  const limit = Math.min(data.byteLength, cpuSize || data.byteLength);
  const decoder = new TextDecoder("ascii");
  const seen = new Map<string, PedBone>();
  let start = -1;
  for (let i = 0; i <= limit; i += 1) {
    const byte = i < limit ? data[i] : 0;
    const printable = byte >= 32 && byte <= 126;
    if (printable && start < 0) start = i;
    if ((!printable || i === limit) && start >= 0) {
      const length = i - start;
      if (length >= 3 && length <= 96) {
        const text = decoder.decode(data.subarray(start, i)).trim();
        if (BONE_PATTERNS.some((pattern) => pattern.test(text)) && !seen.has(text.toLowerCase())) {
          const id = `bone:${start.toString(16)}:${text.toLowerCase()}`;
          seen.set(text.toLowerCase(), { id, name: text, sourceOffset: start, children: [], source: "yft-string-table" });
        }
      }
      start = -1;
    }
  }
  return { bones: [...seen.values()].sort((a, b) => a.sourceOffset - b.sourceOffset), warning: seen.size ? undefined : "Nenhum nome de bone confiável foi encontrado na string table do YFT." };
}
