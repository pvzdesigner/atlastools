import Image from "next/image";

export function BrandMark() {
  return (
    <div className="brand v73-brand" aria-label="RageCore">
      <span className="v73-brand-logo" aria-hidden="true">
        <Image src="/ragecore-logo.png" alt="" width={96} height={96} priority />
      </span>
      <span className="brand-name">RageCore</span>
      <span className="brand-tag">FIVEM</span>
    </div>
  );
}
