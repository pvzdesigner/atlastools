import { permanentRedirect } from "next/navigation";

export default function LegacyTextureEditorPage() {
  permanentRedirect("/texture-replacer");
}
