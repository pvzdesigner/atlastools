"use client";

import { downloadBlobWithCredits } from "@/lib/credits/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import JSZip from "jszip";
import {
  Box,
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  Eye,
  FileArchive,
  FileImage,
  FileType2,
  FolderOpen,
  Grid3X3,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  MousePointer2,
  PackageOpen,
  Palette,
  Rotate3D,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { buildMtl, buildObj } from "@/lib/rage/export";
import { createDds, decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { LOD_LABELS } from "@/lib/rage/types";
import { canvasToBlob, drawUvMap, meshHasUsableUv } from "@/lib/rage/uv";
import { BrandMark } from "./brand-mark";
import { LanguageSwitcher, useAtlasLanguage } from "./language-provider";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";

export type StageTab = "uv" | "model" | "design" | "texture";
type FileEntry = { name: string; size: number; kind: string; state: "ready" | "error"; error?: string };

const ACCEPTED_EXTENSIONS = ["ytd", "ydd", "yft", "ydr"];
const ACCEPTED_UPLOAD_EXTENSIONS = [...ACCEPTED_EXTENSIONS, "zip"];
const ModelPreview = dynamic(
  () => import("./model-preview").then((module) => module.ModelPreview),
  { ssr: false },
);
const DesignStudio = dynamic(
  () => import("./design-studio").then((module) => module.DesignStudio),
  { ssr: false },
);

function extensionOf(name: string) {
  return name.split(".").pop()?.toLowerCase() || "";
}

function normalizedAssetName(name: string) {
  return name.toLowerCase().replace(/\\/g, "/").split("/").pop()?.replace(/\.[^.]+$/, "") || name.toLowerCase();
}

function scoreUvTarget(name: string, triangleCount: number, textureNames: Set<string>) {
  const value = name.toLowerCase();
  let score = Math.min(150, Math.log2(Math.max(2, triangleCount)) * 8);

  if (/(^|[_\-.])(sign|livery|wrap|skin|decal)([_\-.]|$)/.test(value)) score += 1200;
  if (/(body|bodyshell|carpaint|vehiclepaint|vehicle_paint|paint|chassis|shell)/.test(value)) score += 650;
  if (/(door|bonnet|hood|boot|trunk|bumper|fender|wing|roof|quarter|skirt)/.test(value)) score += 300;

  if (/(glass|window|windscreen|windshield|interior|dashboard|dash|seat|steering)/.test(value)) score -= 1200;
  if (/(wheel|tyre|tire|rim|brake|caliper|suspension|engine|exhaust)/.test(value)) score -= 1000;
  if (/(light|lamp|headlight|taillight|indicator|plate|numberplate|badge|emblem|mirror|grill|grille)/.test(value)) score -= 850;
  if (/(normal|spec|detail|generic|vehshare)/.test(value)) score -= 350;

  if (textureNames.has(normalizedAssetName(name))) score += 180;
  return score;
}

type UvTarget = {
  id: string;
  label: string;
  meshes: ParsedMesh[];
  triangles: number;
  score: number;
};

type ParserWorkerResponse =
  | { ok: true; asset: ParsedAsset }
  | { ok: false; error: string };

async function parseFileInWorker(file: File): Promise<ParsedAsset> {
  if (file.size > 512 * 1024 * 1024) {
    throw new Error("Arquivo maior que 512 MB. Use o asset individual para evitar travar o navegador.");
  }
  const buffer = await file.arrayBuffer();
  return new Promise<ParsedAsset>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/rage-parser.worker.ts", import.meta.url), {
      type: "module",
      name: "atlas-rage-parser",
    });
    const timeoutMs = Math.min(90_000, 30_000 + Math.ceil(file.size / (10 * 1024 * 1024)) * 2_000);
    const timeout = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("Este asset demorou demais para ser analisado. O processamento foi interrompido sem travar a página."));
    }, timeoutMs);

    worker.addEventListener("message", (event: MessageEvent<ParserWorkerResponse>) => {
      window.clearTimeout(timeout);
      worker.terminate();
      if (event.data.ok) resolve(event.data.asset);
      else reject(new Error(event.data.error));
    }, { once: true });
    worker.addEventListener("error", () => {
      window.clearTimeout(timeout);
      worker.terminate();
      reject(new Error("O analisador isolado encontrou um erro inesperado neste asset."));
    }, { once: true });
    worker.postMessage({ fileName: file.name, buffer }, [buffer]);
  });
}

function readableBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

async function downloadBlob(blob: Blob, fileName: string) {
  try {
    await downloadBlobWithCredits(blob, fileName);
  } catch (error) {
    console.warn("RageCore export blocked:", error instanceof Error ? error.message : error);
  }
}

function textBlob(value: string) {
  return new Blob([value], { type: "text/plain;charset=utf-8" });
}

async function texturePng(texture: ParsedTexture) {
  const canvas = document.createElement("canvas");
  canvas.width = texture.width;
  canvas.height = texture.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas indisponível.");
  const rgba = decodeTexture(texture);
  context.putImageData(new ImageData(rgba, texture.width, texture.height), 0, 0);
  return canvasToBlob(canvas);
}

function TexturePreview({ texture }: { texture?: ParsedTexture }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !texture) return;
    canvas.width = texture.width;
    canvas.height = texture.height;
    const context = canvas.getContext("2d");
    if (!context) return;
    try {
      context.putImageData(new ImageData(decodeTexture(texture), texture.width, texture.height), 0, 0);
    } catch {
      context.fillStyle = "#151719";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
  }, [texture]);
  return <canvas className="texture-canvas" ref={canvasRef} />;
}

export function AssetStudio({ accessUser, initialTab = "uv" }: { accessUser: { username: string; keyHint: string; durationLabel: string; expiresAt: string | null }; initialTab?: StageTab }) {
  const { t } = useAtlasLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const uvCanvasRef = useRef<HTMLCanvasElement>(null);
  const recoveryAttemptedRef = useRef(false);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [processing, setProcessing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [selectedDrawable, setSelectedDrawable] = useState("");
  const [selectedLod, setSelectedLod] = useState(0);
  const [selectedTexture, setSelectedTexture] = useState("");
  const [uvFilter, setUvFilter] = useState("__auto__");
  const [stageTab, setStageTab] = useState<StageTab>(initialTab);
  const [uvSize, setUvSize] = useState(2048);
  const [uvBackground, setUvBackground] = useState<"transparent" | "dark" | "light">("transparent");
  const [lineColor, setLineColor] = useState("#f2f0ea");
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const verifyAccess = async () => {
      try {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (response.status === 401) window.location.reload();
      } catch {
        // A temporary connection failure does not interrupt local asset work.
      }
    };
    const interval = window.setInterval(verifyAccess, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void verifyAccess();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const drawables = useMemo(() => assets.flatMap((asset) => asset.drawables), [assets]);
  const textures = useMemo(() => assets.flatMap((asset) => asset.textures), [assets]);
  const clothingDrawableNames = useMemo(() => new Set(assets.filter((asset) => asset.kind === "ydd").flatMap((asset) => asset.drawables.map((item) => item.name))), [assets]);
  const drawable = useMemo(
    () => drawables.find((item) => item.name === selectedDrawable) || drawables[0],
    [drawables, selectedDrawable],
  );
  const availableLods = useMemo(
    () => [...new Set((drawable?.meshes || []).map((mesh) => mesh.lod))].sort(),
    [drawable],
  );
  const meshes = useMemo(
    () => (drawable?.meshes || []).filter((mesh) => mesh.lod === selectedLod),
    [drawable, selectedLod],
  );
  const texture = useMemo(
    () => textures.find((item) => item.name === selectedTexture) || textures[0],
    [textures, selectedTexture],
  );
  const clothingUvAllowed = Boolean(drawable && clothingDrawableNames.has(drawable.name));

  const uvTargets = useMemo<UvTarget[]>(() => {
    if (!clothingUvAllowed) return [];
    const groups = new Map<string, { label: string; meshes: ParsedMesh[]; triangles: number }>();
    const textureNames = new Set(textures.map((item) => normalizedAssetName(item.name)));

    for (const mesh of meshes) {
      if (!meshHasUsableUv(mesh)) continue;
      const label = mesh.textureName || mesh.materialName || `Material ${mesh.materialIndex + 1}`;
      const id = normalizedAssetName(label);
      const current = groups.get(id) || { label, meshes: [], triangles: 0 };
      current.meshes.push(mesh);
      current.triangles += Math.floor(mesh.indices.length / 3);
      groups.set(id, current);
    }

    return [...groups.entries()]
      .map(([id, group]) => ({
        id,
        label: group.label,
        meshes: group.meshes,
        triangles: group.triangles,
        score: scoreUvTarget(group.label, group.triangles, textureNames),
      }))
      .sort((a, b) => b.score - a.score || b.triangles - a.triangles);
  }, [clothingUvAllowed, meshes, textures]);

  const autoUvTarget = uvTargets[0];
  const usableUvMeshes = useMemo(() => clothingUvAllowed ? meshes.filter(meshHasUsableUv) : [], [clothingUvAllowed, meshes]);
  const uvMeshes = useMemo(() => {
    if (uvFilter === "__all__") return usableUvMeshes;
    if (uvFilter === "__auto__") return autoUvTarget?.meshes || usableUvMeshes;
    return uvTargets.find((target) => target.id === uvFilter)?.meshes || autoUvTarget?.meshes || usableUvMeshes;
  }, [autoUvTarget, usableUvMeshes, uvFilter, uvTargets]);

  const activeUvTarget = uvFilter === "__all__"
    ? null
    : uvFilter === "__auto__"
      ? autoUvTarget
      : uvTargets.find((target) => target.id === uvFilter) || autoUvTarget;

  const designerTexture = useMemo(() => {
    const preferredNames = new Set<string>();
    for (const mesh of activeUvTarget?.meshes || uvMeshes) {
      if (mesh.textureName) preferredNames.add(normalizedAssetName(mesh.textureName));
      for (const name of mesh.textureNames || []) preferredNames.add(normalizedAssetName(name));
    }
    return textures.find((item) => preferredNames.has(normalizedAssetName(item.name))) || texture;
  }, [activeUvTarget, texture, textures, uvMeshes]);

  const stats = useMemo(() => {
    return {
      vertices: meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0),
      triangles: meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0),
      materials: new Set(meshes.map((mesh) => mesh.materialName)).size,
    };
  }, [meshes]);

  useEffect(() => {
    if (!selectedDrawable && drawables[0]) setSelectedDrawable(drawables[0].name);
    if (!selectedTexture && textures[0]) setSelectedTexture(textures[0].name);
    if (drawables.length === 0 && textures.length > 0) setStageTab("texture");
  }, [drawables, selectedDrawable, selectedTexture, textures]);

  useEffect(() => {
    if (availableLods.length > 0 && !availableLods.includes(selectedLod)) setSelectedLod(availableLods[0]);
  }, [availableLods, selectedLod]);

  useEffect(() => {
    const canvas = uvCanvasRef.current;
    if (!canvas || stageTab !== "uv" || uvMeshes.length === 0) return;
    const frame = requestAnimationFrame(() => {
      drawUvMap(canvas, uvMeshes, {
        size: 1024,
        lineColor,
        background: "dark",
        grid: true,
        maxTriangles: 90_000,
        wrap: true,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [lineColor, stageTab, uvMeshes]);

  const addFiles = useCallback(async (incoming: FileList | File[]) => {
    const initial = Array.from(incoming).filter((file) => ACCEPTED_UPLOAD_EXTENSIONS.includes(extensionOf(file.name)));
    if (initial.length === 0) {
      setNotice("Use .zip, .ydd, .yft, .ydr ou .ytd do FiveM Legacy.");
      return;
    }

    setNotice("");
    setProcessing(true);
    void saveWorkspaceFiles("asset-studio", initial).catch(() => undefined);

    const expanded: File[] = [];
    const archiveRows: FileEntry[] = [];
    const zipWarnings: string[] = [];

    const expandZip = async (zipFile: File, depth = 0): Promise<void> => {
      if (depth > 1) {
        zipWarnings.push(`${zipFile.name}: ZIP interno ignorado (limite de 1 nível).`);
        return;
      }

      const zip = await JSZip.loadAsync(zipFile);
      const rawEntries = Object.values(zip.files)
        .filter((entry) => !entry.dir && !entry.name.startsWith("__MACOSX/"))
        .filter((entry) => ACCEPTED_UPLOAD_EXTENSIONS.includes(extensionOf(entry.name)));

      if (rawEntries.length === 0) {
        throw new Error("nenhum .YFT, .YTD, .YDD ou .YDR foi encontrado dentro do ZIP");
      }

      const preferred = rawEntries.sort((a, b) => {
        const rank = (name: string) => {
          const ext = extensionOf(name);
          const lower = name.toLowerCase();
          if (ext === "yft" && /_hi\.yft$/.test(lower)) return 0;
          if (ext === "yft") return 1;
          if (ext === "ydd" || ext === "ydr") return 2;
          if (ext === "ytd") return 3;
          return 4;
        };
        return rank(a.name) - rank(b.name);
      });

      let extractedBytes = 0;
      for (const entry of preferred.slice(0, 300)) {
        const ext = extensionOf(entry.name);
        const bytes = await entry.async("uint8array");
        extractedBytes += bytes.byteLength;

        if (extractedBytes > 900 * 1024 * 1024) {
          zipWarnings.push(`${zipFile.name}: limite de 900 MB descompactados atingido; o restante foi ignorado.`);
          break;
        }

        const cleanName = entry.name.replace(/\\/g, "/").split("/").pop() || entry.name;
        const buffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buffer).set(bytes);
        const extractedFile = new File([buffer], cleanName);

        if (ext === "zip") {
          await expandZip(extractedFile, depth + 1);
        } else {
          expanded.push(extractedFile);
        }
      }

      if (preferred.length > 300) {
        zipWarnings.push(`${zipFile.name}: ${preferred.length} assets encontrados; os primeiros 300 foram carregados.`);
      }

      archiveRows.push({
        name: zipFile.name,
        size: zipFile.size,
        kind: "zip",
        state: "ready",
      });
    };

    for (const file of initial) {
      if (extensionOf(file.name) !== "zip") {
        expanded.push(file);
        continue;
      }

      try {
        await expandZip(file);
      } catch (error) {
        const message = error instanceof Error ? error.message : "ZIP inválido ou não suportado.";
        archiveRows.push({ name: file.name, size: file.size, kind: "zip", state: "error", error: message });
        zipWarnings.push(`${file.name}: ${message}`);
      }
    }

    if (expanded.length === 0) {
      setFiles((current) => {
        const names = new Set(archiveRows.map((entry) => entry.name));
        return [...current.filter((entry) => !names.has(entry.name)), ...archiveRows];
      });
      setNotice(zipWarnings.join(" "));
      setProcessing(false);
      return;
    }

    const parsed: ParsedAsset[] = [];
    const entries: FileEntry[] = [...archiveRows];

    for (const file of expanded) {
      try {
        parsed.push(await parseFileInWorker(file));
        entries.push({ name: file.name, size: file.size, kind: extensionOf(file.name), state: "ready" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Falha ao ler o arquivo.";
        entries.push({ name: file.name, size: file.size, kind: extensionOf(file.name), state: "error", error: message });
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    setAssets((current) => {
      const names = new Set(parsed.map((asset) => asset.fileName));
      return [...current.filter((asset) => !names.has(asset.fileName)), ...parsed];
    });
    setFiles((current) => {
      const names = new Set(entries.map((entry) => entry.name));
      return [...current.filter((entry) => !names.has(entry.name)), ...entries];
    });

    const successfulAssets = parsed.filter((asset) => asset.drawables.length > 0 || asset.textures.length > 0);
    const failedCount = entries.filter((entry) => entry.kind !== "zip" && entry.state === "error").length;
    const zipMessage = archiveRows.length > 0
      ? `${archiveRows.filter((entry) => entry.state === "ready").length} ZIP(s) aberto(s), ${successfulAssets.length} asset(s) reconhecido(s).`
      : "";
    const failedMessage = failedCount > 0 ? ` ${failedCount} arquivo(s) interno(s) não puderam ser lidos.` : "";
    setNotice([zipMessage + failedMessage, ...zipWarnings].filter(Boolean).join(" "));

    if (initialTab === "design" && parsed.some((asset) => asset.drawables.length > 0)) setStageTab("design");
    else if (initialTab === "texture" && parsed.some((asset) => asset.textures.length > 0)) setStageTab("texture");
    else if (parsed.some((asset) => asset.kind === "ydd" && asset.drawables.length > 0)) setStageTab("uv");
    else if (parsed.some((asset) => asset.drawables.length > 0)) setStageTab("model");
    else if (parsed.some((asset) => asset.textures.length > 0)) setStageTab("texture");
    setProcessing(false);
  }, []);

  useEffect(() => {
    if (recoveryAttemptedRef.current) return;
    recoveryAttemptedRef.current = true;
    void loadWorkspaceFiles("asset-studio").then((restored) => {
      if (!restored.length) return;
      setNotice("Restaurando o asset aberto antes do F5…");
      return addFiles(restored);
    }).catch(() => undefined);
  }, [addFiles]);

  const clearWorkspace = () => {
    setAssets([]);
    setFiles([]);
    setSelectedDrawable("");
    setSelectedTexture("");
    setUvFilter("__auto__");
    setNotice("");
    void clearWorkspaceFiles("asset-studio").catch(() => undefined);
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.reload();
  };

  const removeFile = (name: string) => {
    setAssets((current) => current.filter((asset) => asset.fileName !== name));
    setFiles((current) => current.filter((file) => file.name !== name));
  };

  const downloadUv = async () => {
    if (!drawable || uvMeshes.length === 0) return;
    const canvas = document.createElement("canvas");
    drawUvMap(canvas, uvMeshes, { size: uvSize, lineColor, background: uvBackground, grid: false });
    const blob = await canvasToBlob(canvas);
    const suffix = activeUvTarget ? `_${activeUvTarget.id}` : "_completo";
    await downloadBlob(blob, `${drawable.name}${suffix}_uv_${uvSize}.png`);
  };

  const downloadObj = async () => {
    if (!drawable || meshes.length === 0) return;
    await downloadBlob(textBlob(buildObj(meshes, drawable.name)), `${drawable.name}_lod${selectedLod}.obj`);
  };

  const downloadSelectedTexture = async () => {
    if (!texture) return;
    let blob: Blob;
    let name: string;
    try {
      blob = await texturePng(texture);
      name = `${texture.name}.png`;
    } catch {
      blob = new Blob([createDds(texture)], { type: "application/octet-stream" });
      name = `${texture.name}.dds`;
    }
    await downloadBlob(blob, name);
  };

  const downloadPackage = async () => {
    if (!drawable && textures.length === 0) return;
    setExporting(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const baseName = drawable?.name || assets[0]?.fileName.replace(/\.[^.]+$/, "") || "atlas_export";
      if (drawable && meshes.length > 0) {
        zip.file(`${baseName}.obj`, buildObj(meshes, baseName));
        zip.file(`${baseName}.mtl`, buildMtl(meshes));
        const canvas = document.createElement("canvas");
        drawUvMap(canvas, uvMeshes, { size: uvSize, lineColor, background: uvBackground, grid: false });
        const uvSuffix = activeUvTarget ? `_${activeUvTarget.id}` : "_completo";
        zip.file(`uv/${baseName}${uvSuffix}_uv_${uvSize}.png`, await canvasToBlob(canvas));
      }
      for (const item of textures) {
        zip.file(`textures/${item.name}.dds`, createDds(item));
        try {
          zip.file(`textures/${item.name}.png`, await texturePng(item));
        } catch {
          // DDS remains available when a rare D3D pixel format cannot be previewed.
        }
      }
      zip.file(
        "LEIA-ME.txt",
        [
          "RageCore — exportação de asset FiveM",
          "",
          `Modelo: ${drawable?.name || "apenas texturas"}`,
          `LOD exportado: ${drawable ? `${selectedLod} (${LOD_LABELS[selectedLod]})` : "—"}`,
          `Resolução do UV: ${drawable ? `${uvSize}x${uvSize}` : "—"}`,
          "",
          "O OBJ preserva as coordenadas UV e pode ser aberto no Blender, 3ds Max ou outro editor 3D.",
          "As texturas foram incluídas em PNG quando o formato pôde ser decodificado e sempre em DDS original.",
          "Use apenas assets que você tem autorização para editar.",
        ].join("\r\n"),
      );
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      await downloadBlob(blob, `${baseName}_atlas.zip`);
    } finally {
      setExporting(false);
    }
  };

  const hasContent = assets.length > 0;

  return (
    <main>
      <header className="site-header">
        <BrandMark />
        <nav className="desktop-nav" aria-label="Navegação principal">
          <a href="#studio">{t("tool")}</a>
          <a href="#formats">{t("formats")}</a>
          <a href="#privacy">{t("privacy")}</a>
        </nav>
        <div className="header-account">
          <LanguageSwitcher compact />
          <span><UserRound size={14} /> {accessUser.username} · {accessUser.durationLabel}</span>
          <button onClick={logout} aria-label={t("logout")}><LogOut size={15} /> {t("logout")}</button>
        </div>
      </header>

      <section className="hero">
        <div className="eyebrow"><span /> RageCore FIVEM TOOLS · ACESSO POR KEY</div>
        <h1>Do arquivo do FiveM<br />para o <em>Photoshop.</em></h1>
        <p>Abra modelos RAGE, visualize o UV real e extraia tudo pronto para editar. Nenhum arquivo sai do seu computador.</p>
        <div className="hero-actions">
          <button className="primary-cta" onClick={() => inputRef.current?.click()}><FolderOpen size={18} /> Selecionar arquivos</button>
          <a href="#formats" className="secondary-cta"><CircleHelp size={17} /> Como funciona</a>
        </div>
        <div className="trust-row">
          <span><ShieldCheck size={15} /> Processamento local</span>
          <span><Zap size={15} /> Sem fila</span>
          <span><PackageOpen size={15} /> OBJ + PNG + DDS</span>
        </div>
      </section>

      <section className="studio-shell" id="studio">
        <div className="studio-topbar">
          <div className="studio-title"><span className="status-dot" /> Extrator de assets <b>RSC7</b></div>
          <div className="studio-top-actions">
            <span className="welcome-user"><UserRound size={14} /> Bem-vindo, <strong>{accessUser.username}</strong></span>
            <span><LockKeyhole size={14} /> Key •••••-{accessUser.keyHint} · {accessUser.expiresAt ? `expira ${new Date(accessUser.expiresAt).toLocaleDateString("pt-BR")}` : "vitalícia"}</span>
            {hasContent && <button onClick={clearWorkspace}><Trash2 size={14} /> Limpar</button>}
          </div>
        </div>

        <div className="studio-grid">
          <aside className="file-panel">
            <div className="panel-heading">
              <span>01 / ARQUIVOS</span>
              <button onClick={() => inputRef.current?.click()} aria-label="Adicionar arquivos">+</button>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept=".zip,.ydd,.yft,.ydr,.ytd"
              multiple
              hidden
              onChange={(event) => {
                if (event.target.files) void addFiles(event.target.files);
                event.currentTarget.value = "";
              }}
            />
            <button
              className={`drop-zone ${dragging ? "is-dragging" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                addFiles(event.dataTransfer.files);
              }}
            >
              {processing ? <ThoughtLine working label="Lendo asset…" steps={["Identificando YDD/YFT/YDR", "Lendo texturas YTD", "Montando UV e preview"]} fontSize={12} showTimer/> : <><UploadCloud size={25} /><strong>Solte os arquivos aqui</strong><small>.ZIP · .YDD · .YFT · .YDR · .YTD</small></>}
            </button>
            {notice && <div className="inline-notice"><CircleHelp size={14} /> {notice}</div>}
            <div className="file-list">
              {files.map((file) => (
                <div className={`file-row ${file.state}`} key={file.name} title={file.error}>
                  <span className="file-icon">{file.kind === "zip" ? <FileArchive size={16} /> : file.kind === "ytd" ? <FileImage size={16} /> : <Box size={16} />}</span>
                  <span className="file-meta"><strong>{file.name}</strong><small>{readableBytes(file.size)} · {file.kind.toUpperCase()}</small></span>
                  {file.state === "ready" ? <Check className="file-ok" size={15} /> : <CircleHelp className="file-error" size={15} />}
                  <button onClick={() => removeFile(file.name)} aria-label={`Remover ${file.name}`}><X size={14} /></button>
                </div>
              ))}
            </div>
            {!hasContent && (
              <div className="file-tip">
                <Sparkles size={15} />
                <p><strong>Dica</strong>Envie o modelo e o YTD juntos para ver a textura aplicada na prévia.</p>
              </div>
            )}
            {drawables.length > 0 && (
              <div className="select-stack">
                <label>Drawable</label>
                <div className="select-wrap">
                  <select value={drawable?.name || ""} onChange={(event) => setSelectedDrawable(event.target.value)}>
                    {drawables.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
                  </select>
                  <ChevronDown size={14} />
                </div>
                <label>Nível de detalhe</label>
                <div className="lod-grid">
                  {availableLods.map((lod) => (
                    <button className={lod === selectedLod ? "active" : ""} onClick={() => setSelectedLod(lod)} key={lod}>
                      <b>{lod}</b><span>{LOD_LABELS[lod]}</span>
                    </button>
                  ))}
                </div>

                {clothingUvAllowed ? <>
                  <label>Parte / textura do UV da roupa</label>
                  <div className="select-wrap">
                    <select value={uvFilter} onChange={(event) => setUvFilter(event.target.value)}>
                      <option value="__auto__">{autoUvTarget ? `UV automático · ${autoUvTarget.label}` : "UV automático"}</option>
                      {uvTargets.map((target) => (
                        <option value={target.id} key={target.id}>{target.label} · {target.meshes.length} malha{target.meshes.length !== 1 ? "s" : ""}</option>
                      ))}
                      <option value="__all__">Todas as malhas da roupa</option>
                    </select>
                    <ChevronDown size={14} />
                  </div>
                  <small className="uv-filter-note">{uvFilter === "__all__" ? "Mostrando todos os UVs da roupa." : `${uvMeshes.length} malha${uvMeshes.length !== 1 ? "s" : ""} de roupa selecionada${uvMeshes.length !== 1 ? "s" : ""}.`}</small>
                </> : <small className="uv-filter-note">UV de veículo fica no <b>Vehicle Editor → UV Organizado</b>. O Asset Extractor reserva a extração de UV para roupas YDD.</small>}
              </div>
            )}
          </aside>

          <section className="stage-panel">
            <div className="stage-tabs">
              <button disabled={!clothingUvAllowed} className={stageTab === "uv" ? "active" : ""} onClick={() => setStageTab("uv")} title={clothingUvAllowed ? "UV de roupa" : "UV de veículos fica no Vehicle Workshop"}><Grid3X3 size={15} /> {t("uv")}</button>
              <button disabled={drawables.length === 0} className={stageTab === "model" ? "active" : ""} onClick={() => setStageTab("model")}><Rotate3D size={15} /> {t("model3d")}</button>
              <button disabled={drawables.length === 0} className={stageTab === "design" ? "active" : ""} onClick={() => setStageTab("design")}><Palette size={15} /> {t("designer")}</button>
              <button disabled={textures.length === 0} className={stageTab === "texture" ? "active" : ""} onClick={() => setStageTab("texture")}><FileImage size={15} /> {t("texture")}</button>
            </div>
            <div className="stage-toolbar">
              <span>{drawable ? `${drawable.name} / ${LOD_LABELS[selectedLod]}` : texture?.name || "Nenhum asset carregado"}</span>
              <span className="stage-hint"><MousePointer2 size={13} /> {stageTab === "model" ? "Arraste para rotacionar" : "Visualização 1:1"}</span>
            </div>
            <div className={`stage ${hasContent ? "has-content" : ""}`}>
              {!hasContent && (
                <div className="empty-stage">
                  <div className="empty-art"><span /><span /><span /></div>
                  <strong>Seu UV aparece aqui</strong>
                  <p>Carregue um modelo para inspecionar as ilhas, LODs e materiais antes de exportar.</p>
                </div>
              )}
              {hasContent && stageTab === "uv" && uvMeshes.length > 0 && <canvas className="uv-canvas" ref={uvCanvasRef} />}
              {hasContent && stageTab === "model" && meshes.length > 0 && <ModelPreview meshes={meshes} textures={textures} />}
              {hasContent && stageTab === "design" && meshes.length > 0 && <DesignStudio meshes={uvMeshes} baseTexture={designerTexture} assetName={drawable?.name || "atlas"} />}
              {hasContent && stageTab === "texture" && texture && (
                <div className="texture-stage"><TexturePreview texture={texture} /></div>
              )}
              {hasContent && stageTab !== "texture" && (stageTab === "uv" ? uvMeshes.length === 0 : meshes.length === 0) && (
                <div className="empty-stage compact"><CircleHelp size={28} /><strong>{stageTab === "uv" ? (clothingUvAllowed ? "UV não encontrado" : "UV de veículo no Vehicle Workshop") : "LOD sem geometria"}</strong><p>{stageTab === "uv" ? (clothingUvAllowed ? "A roupa existe, mas este LOD não possui um canal UV utilizável. Tente outro LOD ou drawable." : "Abra o Vehicle Workshop para extrair o UV original ou gerar o Smart UV organizado do carro.") : "Selecione outro drawable ou nível de detalhe."}</p></div>
              )}
              {hasContent && stageTab === "texture" && textures.length === 0 && (
                <div className="empty-stage compact"><FileImage size={28} /><strong>Nenhum YTD carregado</strong><p>Adicione um arquivo de textura para visualizar.</p></div>
              )}
            </div>
            {hasContent && (
              <div className="stage-statusbar">
                <span><i /> PRONTO</span>
                <span>{stats.vertices.toLocaleString("pt-BR")} VÉRTICES</span>
                <span>{stats.triangles.toLocaleString("pt-BR")} TRIÂNGULOS</span>
                <span>{stageTab === "uv" ? uvMeshes.length : meshes.length} MALHAS</span>
                {stageTab === "uv" && activeUvTarget && <span>UV · {activeUvTarget.label.toUpperCase()}</span>}
              </div>
            )}
          </section>

          <aside className="export-panel">
            <div className="panel-heading"><span>02 / EXPORTAR</span></div>
            <div className="format-cards">
              <button className="format-card" disabled={uvMeshes.length === 0} onClick={downloadUv}>
                <span><FileImage size={18} /></span><p><strong>UV em PNG</strong><small>Pronto para Photoshop</small></p><Download size={15} />
              </button>
              <button className="format-card" disabled={meshes.length === 0} onClick={downloadObj}>
                <span><FileType2 size={18} /></span><p><strong>Modelo OBJ</strong><small>Com coordenadas UV</small></p><Download size={15} />
              </button>
              <button className="format-card" disabled={!texture} onClick={downloadSelectedTexture}>
                <span><Layers3 size={18} /></span><p><strong>Textura PNG</strong><small>Do YTD selecionado</small></p><Download size={15} />
              </button>
            </div>

            <div className="settings-block">
              <label>Resolução do UV</label>
              <div className="select-wrap wide">
                <select value={uvSize} onChange={(event) => setUvSize(Number(event.target.value))}>
                  <option value={1024}>1024 × 1024</option>
                  <option value={2048}>2048 × 2048</option>
                  <option value={4096}>4096 × 4096</option>
                </select><ChevronDown size={14} />
              </div>
              <label>Fundo</label>
              <div className="segmented">
                {(["transparent", "dark", "light"] as const).map((value) => (
                  <button className={uvBackground === value ? "active" : ""} onClick={() => setUvBackground(value)} key={value} title={value} aria-label={`Usar fundo ${value}`}>
                    <span className={`swatch ${value}`} />
                  </button>
                ))}
              </div>
              <label>Linhas do UV</label>
              <div className="color-row">
                {["#f2f0ea", "#ffffff", "#111315", "#bfc2c9"].map((color) => (
                  <button className={lineColor === color ? "active" : ""} style={{ "--swatch": color } as React.CSSProperties} onClick={() => setLineColor(color)} key={color} aria-label={`Usar cor ${color} nas linhas`} />
                ))}
              </div>
            </div>

            {textures.length > 0 && (
              <div className="texture-list-block">
                <label>Texturas encontradas <b>{textures.length}</b></label>
                <div className="select-wrap wide">
                  <select value={texture?.name || ""} onChange={(event) => { setSelectedTexture(event.target.value); setStageTab("texture"); }}>
                    {textures.map((item) => <option value={item.name} key={`${item.name}-${item.width}`}>{item.name} · {item.width}²</option>)}
                  </select><ChevronDown size={14} />
                </div>
                {texture && <small>{texture.formatName} · {texture.mipLevels} mip{texture.mipLevels > 1 ? "s" : ""}</small>}
              </div>
            )}

            <button className="package-button" disabled={!hasContent || exporting} onClick={downloadPackage}>
              {exporting ? <LoaderCircle className="spin" size={18} /> : <FileArchive size={18} />}
              <span><strong>{exporting ? "Montando pacote…" : "Baixar pacote completo"}</strong><small>OBJ, MTL, UV, PNG e DDS</small></span>
            </button>
            <p className="local-note"><LockKeyhole size={13} /> Tudo é processado no seu navegador.</p>
          </aside>
        </div>
      </section>

      <section className="how-section" id="formats">
        <div className="section-kicker">FLUXO DE TRABALHO</div>
        <h2>Três passos. Nenhuma instalação.</h2>
        <div className="how-grid">
          <article><span>01</span><UploadCloud size={22} /><h3>Carregue o asset</h3><p>Use YDD para roupas, YFT para veículos e armas, e YTD para as texturas.</p></article>
          <article><span>02</span><Eye size={22} /><h3>Confira o UV real</h3><p>Alterne entre LODs, drawables, malhas e a prévia 3D antes de baixar.</p></article>
          <article><span>03</span><Download size={22} /><h3>Edite onde quiser</h3><p>Baixe o mapa em PNG ou abra o OBJ com UV preservado no seu editor 3D.</p></article>
        </div>
      </section>

      <section className="privacy-section" id="privacy">
        <div><LockKeyhole size={30} /><span>ARQUIVOS LOCAIS</span></div>
        <h2>Seu asset não é enviado para nenhum servidor.</h2>
        <p>A leitura, a prévia e a exportação acontecem no próprio navegador. Isso mantém o sistema rápido, privado e sem limite artificial de conversões.</p>
      </section>

      <footer>
        <BrandMark />
        <p>Ferramenta independente para criadores FiveM. GTA V, FiveM e marcas relacionadas pertencem aos seus respectivos proprietários.</p>
        <span>RSC7 · LEGACY</span>
      </footer>
    </main>
  );
}
