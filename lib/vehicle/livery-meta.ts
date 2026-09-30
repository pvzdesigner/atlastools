function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findVariationItem(xml: string, modelName: string) {
  const modelRe = new RegExp(`<modelName>\\s*${escapeRegExp(modelName)}\\s*</modelName>`, "i");
  const match = modelRe.exec(xml);
  if (!match) return null;
  const modelIndex = match.index;
  const start = xml.lastIndexOf("<Item>", modelIndex);
  if (start < 0) return null;
  const tagRe = /<Item(?:\s[^>]*)?\/>|<Item(?:\s[^>]*)?>|<\/Item>/gi;
  tagRe.lastIndex = start;
  let depth = 0;
  let first = true;
  for (let token = tagRe.exec(xml); token; token = tagRe.exec(xml)) {
    if (token.index < start) continue;
    if (/^<Item/i.test(token[0]) && /\/>$/.test(token[0])) continue;
    if (/^<Item/i.test(token[0])) depth += 1;
    else depth -= 1;
    if (first) first = false;
    if (depth === 0) return { start, end: tagRe.lastIndex, modelIndex, modelMatch: match[0] };
  }
  return null;
}

export function liverySlotFromTextureName(textureName: string) {
  const match = /(?:^|[_-])sign[_-]?(\d+)$/i.exec(textureName) || /(?:^|[_-])livery[_-]?(\d+)$/i.exec(textureName);
  return Math.max(1, Number(match?.[1] || 1));
}

export function patchVehiclesMetaForLivery(xml: string, modelName: string) {
  const found = findVariationItem(xml, modelName);
  if (!found) return { xml, changed: false };
  const block = xml.slice(found.start, found.end);
  const flagsRe = /<flags>([\s\S]*?)<\/flags>/i;
  const flags = flagsRe.exec(block);
  let patched = block;
  if (flags) {
    if (/\bFLAG_HAS_LIVERY\b/i.test(flags[1])) return { xml, changed: false };
    patched = block.replace(flagsRe, (_whole, value: string) => `<flags>${value.trim()} FLAG_HAS_LIVERY</flags>`);
  } else {
    patched = block.replace(/(<modelName>[\s\S]*?<\/modelName>)/i, `$1\n      <flags>FLAG_HAS_LIVERY</flags>`);
  }
  return { xml: xml.slice(0, found.start) + patched + xml.slice(found.end), changed: patched !== block };
}

function enableLiverySlot(block: string, slot: number) {
  let changed = false;
  const patched = block.replace(/<liveries>([\s\S]*?)<\/liveries>/gi, (whole, inner: string) => {
    const itemRe = /<Item\s+value="(true|false)"\s*\/>/gi;
    const items = [...inner.matchAll(itemRe)];
    const indent = /\n([ \t]*)<Item\s+value=/i.exec(inner)?.[1] || "            ";
    const values = items.map((item) => item[1].toLowerCase() === "true");
    while (values.length < slot) values.push(false);
    if (!values[slot - 1]) { values[slot - 1] = true; changed = true; }
    const rebuilt = `\n${values.map((value) => `${indent}<Item value="${value ? "true" : "false"}" />`).join("\n")}\n${indent.slice(0, Math.max(0, indent.length - 2))}`;
    return `<liveries>${rebuilt}</liveries>`;
  });
  return { block: patched, changed };
}

export function patchCarvariationsMetaForLivery(xml: string, modelName: string, slot: number) {
  const found = findVariationItem(xml, modelName);
  if (!found) return { xml, changed: false };
  const block = xml.slice(found.start, found.end);
  let patched = block;
  let changed = false;
  if (!/<flags\s+value="1"\s*\/>/i.test(patched)) {
    if (/<flags\s+value="\d+"\s*\/>/i.test(patched)) patched = patched.replace(/<flags\s+value="\d+"\s*\/>/i, '<flags value="1" />');
    else patched = patched.replace(/(<modelName>[\s\S]*?<\/modelName>)/i, `$1\n      <flags value="1" />`);
    changed = true;
  }
  const liveries = enableLiverySlot(patched, Math.max(1, slot));
  patched = liveries.block;
  changed ||= liveries.changed;
  return { xml: xml.slice(0, found.start) + patched + xml.slice(found.end), changed };
}
