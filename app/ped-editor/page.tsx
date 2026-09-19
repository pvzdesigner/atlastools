import { permanentRedirect } from "next/navigation";

export default function LegacyPedEditorPage() {
  permanentRedirect("/clothing-studio?module=ped");
}
