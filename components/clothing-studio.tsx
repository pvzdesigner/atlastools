"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Boxes, Download, FileArchive, FolderOpen, Image, LoaderCircle, Shirt, UserRound } from "lucide-react";
import type { ClothingCatalogItem } from "@/lib/clothing-catalog-data";
import { normalizeClothingStudioModule, type ClothingStudioModule } from "@/lib/clothing-studio";
import { BrandMark } from "./brand-mark";
import { ToolShell } from "./tool-shell";

function ModuleLoading() {
  return <div className="clothing-studio-loading" role="status"><LoaderCircle className="spin" size={24}/><span>Carregando módulo…</span></div>;
}

const ClothingCatalog = dynamic(() => import("./clothing-catalog").then((module) => module.ClothingCatalog), { ssr: false, loading: ModuleLoading });
const ClothingTextureStudio = dynamic(() => import("./clothing-texture-studio").then((module) => module.ClothingTextureStudio), { ssr: false, loading: ModuleLoading });
const PedStudio = dynamic(() => import("./ped-studio").then((module) => module.PedStudio), { ssr: false, loading: ModuleLoading });
const ClothingPackBuilder = dynamic(() => import("./clothing-pack-builder").then((module) => module.ClothingPackBuilder), { ssr: false, loading: ModuleLoading });

const MODULES: Array<{ id: ClothingStudioModule; label: string; icon: typeof Shirt }> = [
  { id: "catalog", label: "Catálogo", icon: Shirt },
  { id: "texture", label: "Texturizar", icon: Image },
  { id: "files", label: "Meus arquivos", icon: FolderOpen },
  { id: "ped", label: "Ped / Preview", icon: UserRound },
  { id: "pack", label: "Pack Builder", icon: Boxes },
  { id: "export", label: "Export", icon: Download },
];

function ExportOverview({ onBack, onNavigate }: { onBack: () => void; onNavigate: (module: ClothingStudioModule) => void }) {
  return <ToolShell title="ATLAS CLOTHING STUDIO" badge="EXPORT" onBack={onBack}>
    <div className="clothing-studio-export">
      <header><Download size={27}/><span><b>Exports no contexto certo</b><small>O Studio só libera o arquivo na ação efetiva de cada módulo. Abrir e navegar não consome créditos.</small></span></header>
      <div>
        <button onClick={() => onNavigate("texture")}><Image size={18}/><span><b>YTD de roupa</b><small>Composição de camadas, compressão RSC7 e nome de texture dictionary derivado do YDD.</small></span></button>
        <button onClick={() => onNavigate("ped")}><UserRound size={18}/><span><b>YTD de Ped</b><small>Mesmo Texture Workspace, com validação por reimportação antes do download.</small></span></button>
        <button onClick={() => onNavigate("pack")}><FileArchive size={18}/><span><b>Resource de roupas</b><small>YDD/YTD organizados, fxmanifest e relatório do pack em um ZIP FiveM.</small></span></button>
        <button onClick={() => onNavigate("catalog")}><Shirt size={18}/><span><b>YDD ou OBJ do catálogo</b><small>O catálogo continua gratuito para visualizar e baixar os assets disponibilizados.</small></span></button>
      </div>
      <p>Não existe export genérico ou placeholder nesta tela: cada formato é criado pelo módulo que possui dados suficientes para validá-lo.</p>
    </div>
  </ToolShell>;
}

export function ClothingStudio({ initialModule = "catalog", onBack }: { initialModule?: ClothingStudioModule | string; onBack: () => void }) {
  const [activeModule, setActiveModule] = useState<ClothingStudioModule>(() => normalizeClothingStudioModule(initialModule));
  const [catalogItem, setCatalogItem] = useState<ClothingCatalogItem | null>(null);

  const navigate = (module: ClothingStudioModule) => {
    setActiveModule(module);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.pathname === "/clothing-studio") {
        url.searchParams.set("module", module);
        window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      }
    }
  };

  const texturizeCatalogItem = (item: ClothingCatalogItem) => {
    if (item.kind !== "YDD") return;
    setCatalogItem(item);
    navigate("texture");
  };

  return <main className="clothing-studio">
    <header className="clothing-studio-header">
      <button className="tool-back" onClick={onBack}><ArrowLeft size={15}/> hub</button>
      <BrandMark/>
      <div className="clothing-studio-title"><strong>ATLAS CLOTHING STUDIO</strong><span>Catálogo, textura, Ped e packs</span></div>
      <nav aria-label="Módulos do Clothing Studio">
        {MODULES.map(({ id, label, icon: Icon }) => <button key={id} className={activeModule === id ? "active" : ""} onClick={() => navigate(id)}><Icon size={13}/>{label}</button>)}
      </nav>
    </header>
    <section className="clothing-studio-module">
      {activeModule === "catalog" ? <ClothingCatalog onBack={onBack} onTexturize={texturizeCatalogItem}/> : null}
      {activeModule === "texture" ? <ClothingTextureStudio key={catalogItem?.id || "texture"} onBack={onBack} initialCatalogItem={catalogItem}/> : null}
      {activeModule === "files" ? <ClothingTextureStudio key="own-files" onBack={onBack}/> : null}
      {activeModule === "ped" ? <PedStudio onBack={onBack}/> : null}
      {activeModule === "pack" ? <ClothingPackBuilder onBack={onBack}/> : null}
      {activeModule === "export" ? <ExportOverview onBack={onBack} onNavigate={navigate}/> : null}
    </section>
  </main>;
}
