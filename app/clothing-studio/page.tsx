import type { Metadata } from "next";
import { AtlasApp } from "@/components/atlas-app";
import { normalizeClothingStudioModule } from "@/lib/clothing-studio";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RageCore Clothing Studio | Catálogo, texturas, Peds e packs",
  description: "Catálogo de roupas, Texture Workspace, preview de Ped e Clothing Pack Builder em um único fluxo.",
  alternates: { canonical: "/clothing-studio" },
};

export default async function ClothingStudioPage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  const { module } = await searchParams;
  return <AtlasApp initialTool="clothingstudio" initialClothingModule={normalizeClothingStudioModule(module)}/>;
}
