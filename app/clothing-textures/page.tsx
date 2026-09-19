import { permanentRedirect } from "next/navigation";

export default function LegacyClothingTexturesPage() {
  permanentRedirect("/clothing-studio?module=texture");
}
