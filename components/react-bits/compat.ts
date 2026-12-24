import type { ComponentType } from "react";
import AcidSquaresImpl from "./AcidSquares/AcidSquares";
import WarpTextImpl from "./WarpText/WarpText";
import TargetCursorImpl from "./TargetCursor/TargetCursor";
import GradualBlurImpl from "./GradualBlur/GradualBlur";
import ShapeBlurImpl from "./ShapeBlur/ShapeBlur";
import MagicBentoImpl from "./MagicBento/MagicBento";
import TiltedCardImpl from "./TiltedCard/TiltedCard";
import GlassSurfaceImpl from "./GlassSurface/GlassSurface";
import GooeyNavImpl from "./GooeyNav/GooeyNav";
import PixelCardImpl from "./PixelCard/PixelCard";
import SpotlightCardImpl from "./SpotlightCard/SpotlightCard";
import BorderGlowImpl from "./BorderGlow/BorderGlow";
import LightRaysImpl from "./LightRays/LightRays";
import CircularGalleryImpl from "./CircularGallery/CircularGallery";

// React Bits JS-CSS registry components are plain JavaScript. In an RageCore build
// with `allowJs: true` + `strict: true`, TypeScript can infer overly narrow
// prop contracts from JS default values (for example `overlayContent = null`)
// or mark destructured props without defaults as required. The runtime APIs are
// intentionally wider than those inferred signatures, so normalize the public
// boundary once instead of sprinkling casts through the landing page.
type ReactBitsComponent = ComponentType<any>;

export const AcidSquares = AcidSquaresImpl as ReactBitsComponent;
export const WarpText = WarpTextImpl as ReactBitsComponent;
export const TargetCursor = TargetCursorImpl as ReactBitsComponent;
export const GradualBlur = GradualBlurImpl as ReactBitsComponent;
export const ShapeBlur = ShapeBlurImpl as ReactBitsComponent;
export const MagicBento = MagicBentoImpl as ReactBitsComponent;
export const TiltedCard = TiltedCardImpl as ReactBitsComponent;
export const GlassSurface = GlassSurfaceImpl as ReactBitsComponent;
export const GooeyNav = GooeyNavImpl as ReactBitsComponent;
export const PixelCard = PixelCardImpl as ReactBitsComponent;
export const SpotlightCard = SpotlightCardImpl as ReactBitsComponent;
export const BorderGlow = BorderGlowImpl as ReactBitsComponent;
export const LightRays = LightRaysImpl as ReactBitsComponent;
export const CircularGallery = CircularGalleryImpl as ReactBitsComponent;
