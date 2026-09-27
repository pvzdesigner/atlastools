import { permanentRedirect } from "next/navigation";

export default function LegacyClothingPackBuilderPage() {
  permanentRedirect("/clothing-studio?module=pack");
}
