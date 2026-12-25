"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Boxes, Download, FileArchive, Image, Palette, Shirt } from "lucide-react";
import { normalizeClothingStudioModule, type ClothingStudioModule } from "@/lib/clothing-studio";
import type { ClothingCatalogItem } from "@/lib/clothing-catalog-data";
import { BrandMark } from "./brand-mark";
import { ToolShell } from "./tool-shell";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

function ModuleLoading() {
  return <div className="clothing-studio-loading atlas-thought-loading" role="status"><ThoughtLine working label="Carregando roupas…" steps={["Abrindo catálogo", "Preparando OBJ/YDD", "Montando preview"]} fontSize={12} showTimer/></div>;
}

const ClothingCatalog = dynamic(() => import("./clothing-catalog").then((module) => module.ClothingCatalog), { ssr: false, loading: ModuleLoading });
const ClothingPackBuilder = dynamic(() => import("./clothing-pack-builder").then((module) => module.ClothingPackBuilder), { ssr: false, loading: ModuleLoading });
const ClothingTextureStudio = dynamic(() => import("./clothing-texture-studio").then((module) => module.ClothingTextureStudio), { ssr: false, loading: ModuleLoading });

const MODULES: Array<{ id: ClothingStudioModule; label: string; icon: typeof Shirt }> = [
  { id: "catalog", label: "Catálogo", icon: Shirt },
  { id: "pack", label: "Pack Builder", icon: Boxes },
  { id: "paint", label: "Pintar roupa", icon: Palette },
  { id: "export", label: "Export", icon: Download },
];

function ExportOverview({ onBack, onNavigate }: { onBack: () => void; onNavigate: (module: ClothingStudioModule) => void }) {
  return <ToolShell title="RageCore CLOTHING STUDIO" badge="EXPORT" onBack={onBack}>
    <div className="clothing-studio-export">
      <header><Download size={27}/><span><b>Exports mais simples</b><small>Pinte a peça no Clothing Studio ou substitua um slot existente no Texture Studio.</small></span></header>
      <div>
        <button onClick={() => onNavigate("paint")}><Image size={18}/><span><b>Pintar roupa</b><small>Abra o YDD, coloque o PNG sobre o UV e gere o YTD da peça.</small></span></button>
        <button onClick={() => onNavigate("pack")}><FileArchive size={18}/><span><b>Resource de roupas</b><small>YDD/YTD organizados, fxmanifest e relatório do pack em um ZIP FiveM.</small></span></button>
        <button onClick={() => onNavigate("catalog")}><Shirt size={18}/><span><b>YDD ou OBJ do catálogo</b><small>Visualize e baixe os assets disponibilizados no catálogo.</small></span></button>
      </div>
      <p>Pintar roupa abre o YDD, aplica o PNG sobre o UV e gera o YTD.</p>
    </div>
  </ToolShell>;
}

export function ClothingStudio({ initialModule = "catalog", onBack }: { initialModule?: ClothingStudioModule | string; onBack: () => void }) {
  const initial = normalizeClothingStudioModule(initialModule);
  const [activeModule, setActiveModule] = useState<ClothingStudioModule>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("atlas:clothing-module:v1");
      if (saved) {
        const restored = normalizeClothingStudioModule(saved);
        if (restored === "texture") return "paint";
        if (restored !== "files" && restored !== "ped") return restored;
      }
    }
    if (initial === "texture") return "paint";
    return initial === "files" || initial === "ped" ? "catalog" : initial;
  });

  useEffect(() => {
    window.localStorage.setItem("atlas:clothing-module:v1", activeModule);
  }, [activeModule]);

  const [paintItem, setPaintItem] = useState<ClothingCatalogItem | null>(null);

  const navigate = (module: ClothingStudioModule) => {
    const safeModule = module === "texture" ? "paint" : module === "files" || module === "ped" ? "catalog" : module;
    setActiveModule(safeModule);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.pathname === "/clothing-studio") {
        url.searchParams.set("module", safeModule);
        window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      }
    }
  };

  return <main className="clothing-studio">
    <header className="clothing-studio-header">
      <button className="tool-back" onClick={onBack}><ArrowLeft size={15}/> hub</button>
      <BrandMark/>
      <div className="clothing-studio-title"><strong>RageCore CLOTHING STUDIO</strong><span>Catálogo, packs e pintura de roupa</span></div>
      <nav aria-label="Módulos do Clothing Studio">
        {MODULES.map(({ id, label, icon: Icon }) => <button key={id} className={activeModule === id ? "active" : ""} onClick={() => navigate(id)}><Icon size={13}/>{label}</button>)}
      </nav>
    </header>
    <section className="clothing-studio-module">
      {activeModule === "catalog" ? <ClothingCatalog onBack={onBack} onTexturize={(item) => { setPaintItem(item); navigate("paint"); }}/> : null}
      {activeModule === "pack" ? <ClothingPackBuilder onBack={onBack}/> : null}
      {activeModule === "paint" || activeModule === "texture" ? <ClothingTextureStudio key={paintItem?.id || "novo"} onBack={onBack} initialCatalogItem={paintItem}/> : null}
      {activeModule === "export" ? <ExportOverview onBack={onBack} onNavigate={navigate}/> : null}
    </section>
  </main>;
}
