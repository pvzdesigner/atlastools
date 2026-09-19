import type { PedMetadata, PedMetadataProfile } from "./types";

const PROFILE_MALE = [/CIVMALE/i, /ambient_male/i, /generic.*male/i, /^Male(?:_|$)/i, /STANDARD_MALE/i, /SERVICEMALES/i];
const PROFILE_FEMALE = [/CIVFEMALE/i, /ambient_female/i, /generic.*female/i, /^Female(?:_|$)/i, /STANDARD_FEMALE/i, /SERVICEFEMALES/i];


export function validatePedsMetaXml(xml: string): string | null {
  const input = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  const tags = input.match(/<\/?[A-Za-z_][A-Za-z0-9_.:-]*(?:\s[^<>]*?)?\s*\/?>/g) || [];
  const stack: string[] = [];
  for (const tag of tags) {
    if (/^<\//.test(tag)) {
      const name = tag.match(/^<\/([A-Za-z_][A-Za-z0-9_.:-]*)/)?.[1];
      const expected = stack.pop();
      if (!name || !expected || name !== expected) return `Tag de fechamento ${name || "desconhecida"} não corresponde a ${expected || "nenhuma tag aberta"}.`;
    } else if (!/\/>$/.test(tag)) {
      const name = tag.match(/^<([A-Za-z_][A-Za-z0-9_.:-]*)/)?.[1];
      if (name) stack.push(name);
    }
  }
  if (stack.length) return `Tag não fechada: ${stack[stack.length - 1]}.`;
  if (!/<CPedModelInfo__InitDataList\b/i.test(xml)) return "Root CPedModelInfo__InitDataList não encontrado.";
  if (!/<Item\b/i.test(xml)) return "Nenhum Item de Ped encontrado.";
  return null;
}

function decodeEntities(value: string) {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

export function parsePedsMeta(xml: string): PedMetadata {
  const fields: Record<string, string> = {};
  const warnings: string[] = [];
  const item = xml.match(/<Item\b[^>]*>([\s\S]*?)<\/Item>/i)?.[1] || xml;
  const tagRegex = /<([A-Za-z0-9_]+)(?:\s+value=["']([^"']*)["'])?\s*>(?:([^<]*)<\/\1>)?/g;
  for (const match of item.matchAll(tagRegex)) {
    const key = match[1];
    if (["Item", "InitDatas", "CPedModelInfo__InitDataList"].includes(key)) continue;
    const value = decodeEntities((match[2] ?? match[3] ?? "").trim());
    if (!(key in fields)) fields[key] = value;
  }
  const modelName = fields.Name || "";
  const corpus = Object.values(fields).join(" ");
  let profile: PedMetadataProfile = "unknown";
  if (PROFILE_MALE.some((pattern) => pattern.test(corpus))) profile = "male";
  if (PROFILE_FEMALE.some((pattern) => pattern.test(corpus))) profile = profile === "male" ? "unknown" : "female";
  const xmlError = validatePedsMetaXml(xml);
  if (xmlError) warnings.push(`XML inválido: ${xmlError}`);
  if (!modelName) warnings.push("Campo Name não encontrado no primeiro Item de peds.meta.");
  return { rawXml: xml, fields, modelName, profile, parseWarnings: warnings };
}

export function setPedsMetaField(xml: string, field: string, value: string) {
  const escaped = value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const normal = new RegExp(`(<${field}\\b[^>]*>)([^<]*)(<\\/${field}>)`, "i");
  if (normal.test(xml)) return xml.replace(normal, (_all, open, _old, close) => `${open}${escaped}${close}`);
  const attr = new RegExp(`<${field}\\b[^>]*\\svalue=["'][^"']*["'][^>]*/?>`, "i");
  if (attr.test(xml)) return xml.replace(attr, `<${field} value="${escaped}" />`);
  const itemClose = /<\/Item>/i;
  if (!itemClose.test(xml)) throw new Error("peds.meta não possui um Item editável.");
  return xml.replace(itemClose, `   <${field}>${escaped}</${field}>\n      </Item>`);
}

export function metadataFieldOptions() {
  return [
    "Name", "Pedtype", "ClipDictionaryName", "MovementClipSet", "StrafeClipSet", "MovementToStrafeClipSet",
    "ExpressionSetName", "FacialClipsetGroupName", "PoseMatcherName", "PoseMatcherProneName", "PedCapsuleName",
    "RelationshipGroup", "Personality", "CombatInfo", "DecisionMakerName", "MotionTaskDataSetName",
    "DefaultTaskDataSetName", "NavCapabilitiesName", "PerceptionInfo", "DefaultBrawlingStyle", "DefaultUnarmedWeapon",
  ];
}
