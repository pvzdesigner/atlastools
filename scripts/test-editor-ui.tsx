import React from "react";
import { createRoot } from "react-dom/client";
import { VehicleWorkshop } from "../components/vehicle-workshop";
import { ClothingTextureStudio } from "../components/clothing-texture-studio";
import { LanguageProvider } from "../components/language-provider";
const clothing = location.search.includes("clothing");
document.documentElement.dataset.atlasTool = clothing ? "clothing" : "vehicle";
createRoot(document.getElementById("root")!).render(<LanguageProvider>{clothing ? <ClothingTextureStudio onBack={() => location.reload()}/> : <VehicleWorkshop onBack={() => location.reload()}/>}</LanguageProvider>);
