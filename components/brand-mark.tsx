import Image from "next/image";

export function BrandMark() {
  return (
    <div className="brand v73-brand" aria-label="ATLAS">
      <span className="v73-brand-logo" aria-hidden="true">
        <Image src="/atlas-logo.png" alt="" width={96} height={96} priority />
      </span>
      <span className="brand-name">ATLAS</span>
      <span className="brand-tag">RAGE TOOLS</span>
    </div>
  );
}
