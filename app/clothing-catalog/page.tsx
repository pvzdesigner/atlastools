import { permanentRedirect } from "next/navigation";

export default function LegacyClothingCatalogPage() {
  permanentRedirect("/clothing-studio?module=catalog");
}
