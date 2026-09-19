import { permanentRedirect } from "next/navigation";

export default function LegacyPedTexturesPage() {
  permanentRedirect("/clothing-studio?module=ped");
}
