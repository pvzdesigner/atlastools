export type AssetKind = "ytd" | "ydd" | "yft" | "ydr";

export type ParsedTextureSlot = "diffuse" | "livery" | "normal" | "specular" | "emissive" | "detail" | "other";

export type ParsedTextureReference = {
  name: string;
  samplerType?: number;
  parameterIndex?: number;
  /** Raw Jenkins/MetaName hash stored beside the shader parameter. */
  parameterHash?: number;
  /** Resolved shader parameter name when RageCore can prove it from the hash. */
  parameterName?: string;
  slot?: ParsedTextureSlot;
  /** UV channel hard-wired by the shader for this sampler when RageCore can prove it. 0 = ZModeler UV#1, 1 = UV#2. */
  uvChannel?: number;
  /** CPU offset of the native RAGE texture object referenced by this shader parameter. */
  textureObjectOffset?: number;
};

export type ParsedMaterial = {
  name: string;
  textureName?: string;
  textureNames?: string[];
  textureReferences?: ParsedTextureReference[];
  /** Shader preset/name MetaHash (ShaderFX.Name). */
  shaderHash?: number;
  /** Shader .sps file MetaHash when present. */
  shaderFileHash?: number;
  renderBucket?: number;
};

export type ParsedVertexAttribute = {
  semantic: number;
  type: number;
  offset: number;
  size: number;
  role: "position" | "blendWeight" | "blendIndex" | "normal" | "color0" | "color1" | "uv" | "tangent" | "unknown";
  uvChannel?: number;
  /** CPU offset of the native RAGE texture object referenced by this shader parameter. */
  textureObjectOffset?: number;
};

export type ParsedUvSet = {
  channel: number;
  semantic: number;
  offset: number;
  type: number;
  uvs: Float32Array;
};

export type ParsedSkeletonBone = {
  index: number;
  id: number;
  name: string;
  parentIndex: number;
  rotation: [number, number, number, number];
  translation: [number, number, number];
  scale: [number, number, number];
  sourceOffset: number;
};

export type ParsedSkeleton = {
  id: string;
  sourceOffset: number;
  bones: ParsedSkeletonBone[];
  /** Parent array stored by the Skeleton block. 0xFFFF means root. */
  parentIndices: Uint16Array;
};

export type ParsedMesh = {
  id: string;
  name: string;
  drawableName: string;
  lod: number;
  materialIndex: number;
  materialName: string;
  material?: ParsedMaterial;
  textureName?: string;
  textureNames?: string[];
  textureReferences?: ParsedTextureReference[];
  /** Primary UV channel used by the current material (UV0 by default). */
  uvChannel?: number;
  /** All UV channels proved by the vertex declaration. */
  uvSets?: ParsedUvSet[];
  positions: Float32Array;
  normals?: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /** Four normalized skin weights per vertex when the vertex declaration provides BLENDWEIGHT. */
  blendWeights?: Float32Array;
  /** Four skeleton indices per vertex after the geometry-local bone palette has been resolved. */
  blendIndices?: Uint16Array;
  /** Geometry-local bone palette from DrawableGeometry.BoneIds. */
  bonePalette?: Uint16Array;
  skeleton?: ParsedSkeleton;
  skeletonBinding?: number;
  modelBoneIndex?: number;
  skinned?: boolean;
  renderMaskFlags?: number;
  vertexLayout?: {
    flags: number;
    stride: number;
    calculatedStride: number;
    attributes: ParsedVertexAttribute[];
  };
  primitive?: {
    topology: "triangle-list" | "unknown";
    verticesPerPrimitive: number;
    indexSize: 2;
  };
  /** Geometry synthesized only to complete the browser preview. */
  previewOnly?: boolean;
  source?: {
    indexDataOffset: number;
    indexCount: number;
    vertexDataOffset?: number;
    vertexCount?: number;
    vertexStride?: number;
    uvOffset?: number;
    uvType?: number;
    /** UV channel represented by uvOffset/uvType. */
    uvChannel?: number;
    /** Native offsets/types for every UV channel present in the vertex declaration. */
    uvSets?: Array<{ channel: number; offset: number; type: number }>;
    triangleMap?: Uint32Array;
    fileName?: string;
    /** Native Legacy RSC7 addresses used by binary-safe YFT layer creation. */
    drawableAddress?: number;
    modelAddress?: number;
    geometryAddress?: number;
    shaderGroupAddress?: number;
    /** Preview-only geometry synthesized from another native mesh. Never patch this source on export. */
    synthetic?: boolean;
  };
};

export type ParsedDrawable = {
  name: string;
  hash?: number;
  meshes: ParsedMesh[];
  materials: ParsedMaterial[];
  skeleton?: ParsedSkeleton;
  warnings?: string[];
};

export type ParsedTexture = {
  name: string;
  width: number;
  height: number;
  stride: number;
  format: number;
  formatName: string;
  mipLevels: number;
  data: Uint8Array;
  sourceFileName?: string;
};

export type ParsedAsset = {
  fileName: string;
  kind: AssetKind;
  resourceVersion: number;
  cpuBytes: number;
  gpuBytes: number;
  drawables: ParsedDrawable[];
  textures: ParsedTexture[];
  warnings: string[];
};

export type AssetWorkspace = {
  assets: ParsedAsset[];
  drawables: ParsedDrawable[];
  textures: ParsedTexture[];
};

export const LOD_LABELS = ["High", "Medium", "Low", "Very Low"] as const;
