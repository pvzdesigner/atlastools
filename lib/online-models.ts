export type CuratedModel = {
  id: string;
  title: string;
  category: "Props" | "Electronics" | "Vehicles" | "Decor" | "Tools" | "Wearables";
  description: string;
  license: string;
  author: string;
  sourceUrl: string;
  downloadUrl: string;
  thumbnail?: string;
  defaultHeight?: number;
};

const KH = "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models";
const repo = (name: string) => `https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/${name}`;
const glb = (name: string, file = name) => `${KH}/${name}/glTF-Binary/${file}.glb`;
const shot = (name: string) => `${KH}/${name}/screenshot/screenshot.jpg`;

// Curadoria de assets públicos do Khronos glTF Sample Assets. Cada cartão mostra
// o screenshot oficial do próprio repositório e o backend do RageCore continua
// proxyando o GLB para não depender de CORS durante o carregamento do viewport.
export const CURATED_MODELS: CuratedModel[] = [
  { id:"water-bottle", title:"Water Bottle", category:"Props", description:"Garrafa PBR simples para material, escala e colisão.", license:"CC0", author:"Microsoft / Khronos", sourceUrl:repo("WaterBottle"), downloadUrl:glb("WaterBottle"), thumbnail:shot("WaterBottle"), defaultHeight:.28 },
  { id:"lantern", title:"Lantern", category:"Decor", description:"Lanterna decorativa com emissive, metal e roughness.", license:"CC0", author:"Khronos glTF Sample Assets", sourceUrl:repo("Lantern"), downloadUrl:glb("Lantern"), thumbnail:shot("Lantern"), defaultHeight:.55 },
  { id:"damaged-helmet", title:"Damaged Helmet", category:"Wearables", description:"Capacete PBR detalhado para normal, metallic e roughness.", license:"CC BY 4.0", author:"Leonardo Carrion / Khronos", sourceUrl:repo("DamagedHelmet"), downloadUrl:glb("DamagedHelmet"), thumbnail:`${KH}/DamagedHelmet/screenshot/screenshot.png`, defaultHeight:.34 },
  { id:"toy-car", title:"Toy Car", category:"Vehicles", description:"Carro de brinquedo com múltiplos materiais e peças.", license:"CC BY 4.0", author:"Khronos glTF Sample Assets", sourceUrl:repo("ToyCar"), downloadUrl:glb("ToyCar"), thumbnail:shot("ToyCar"), defaultHeight:.35 },
  { id:"avocado", title:"Avocado", category:"Props", description:"Prop orgânico leve para testar albedo e normal.", license:"CC0", author:"Khronos glTF Sample Assets", sourceUrl:repo("Avocado"), downloadUrl:glb("Avocado"), thumbnail:shot("Avocado"), defaultHeight:.16 },
  { id:"antique-camera", title:"Antique Camera", category:"Electronics", description:"Câmera antiga com peças pequenas e materiais variados.", license:"CC0 / sample asset", author:"Khronos glTF Sample Assets", sourceUrl:repo("AntiqueCamera"), downloadUrl:glb("AntiqueCamera"), thumbnail:shot("AntiqueCamera"), defaultHeight:.22 },
  { id:"boom-box", title:"Boom Box", category:"Electronics", description:"Rádio portátil com detalhes metálicos e mapas PBR.", license:"CC0", author:"Khronos glTF Sample Assets", sourceUrl:repo("BoomBox"), downloadUrl:glb("BoomBox"), thumbnail:shot("BoomBox"), defaultHeight:.34 },
  { id:"duck", title:"Rubber Duck", category:"Props", description:"Pato de borracha leve para testar props rapidamente.", license:"CC0", author:"Khronos glTF Sample Assets", sourceUrl:repo("Duck"), downloadUrl:glb("Duck"), thumbnail:`${KH}/Duck/screenshot/screenshot.png`, defaultHeight:.18 },
  { id:"barramundi", title:"Barramundi Fish", category:"Props", description:"Peixe PBR com normal e occlusion para cenas e decoração.", license:"CC0", author:"Khronos glTF Sample Assets", sourceUrl:repo("BarramundiFish"), downloadUrl:glb("BarramundiFish"), thumbnail:shot("BarramundiFish"), defaultHeight:.26 },
  { id:"milk-truck", title:"Milk Truck", category:"Vehicles", description:"Veículo pequeno para testar escala, materiais e hierarquia.", license:"CC BY 4.0", author:"Cesium / Khronos", sourceUrl:repo("CesiumMilkTruck"), downloadUrl:glb("CesiumMilkTruck"), thumbnail:"https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/main/2.0/CesiumMilkTruck/screenshot/screenshot.gif", defaultHeight:1.9 },
  { id:"corset", title:"Corset", category:"Wearables", description:"Asset texturizado com detalhes finos e múltiplos mapas.", license:"CC BY 4.0", author:"Khronos glTF Sample Assets", sourceUrl:repo("Corset"), downloadUrl:glb("Corset"), thumbnail:shot("Corset"), defaultHeight:.58 },
  { id:"cesium-man", title:"Cesium Man", category:"Props", description:"Modelo rigged para validar escala, orientação e transforms.", license:"CC BY 4.0", author:"Cesium / Khronos", sourceUrl:repo("CesiumMan"), downloadUrl:glb("CesiumMan"), thumbnail:"https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Models/main/2.0/CesiumMan/screenshot/screenshot.gif", defaultHeight:1.78 },
  { id:"chair-damask", title:"Damask Chair", category:"Decor", description:"Cadeira estofada para testar materiais, escala e colisão.", license:"CC BY 4.0", author:"Wayfair / Khronos", sourceUrl:repo("ChairDamaskPurplegold"), downloadUrl:glb("ChairDamaskPurplegold"), thumbnail:shot("ChairDamaskPurplegold"), defaultHeight:1.05 },
  { id:"chronograph-watch", title:"Chronograph Watch", category:"Wearables", description:"Relógio detalhado com múltiplos materiais e pequenas peças.", license:"CC BY 4.0", author:"DGG / Khronos", sourceUrl:repo("ChronographWatch"), downloadUrl:glb("ChronographWatch"), thumbnail:shot("ChronographWatch"), defaultHeight:.12 },
  { id:"glam-velvet-sofa", title:"Glam Velvet Sofa", category:"Decor", description:"Sofá para cenários, MLOs e testes de materiais grandes.", license:"CC BY 4.0", author:"Wayfair / Khronos", sourceUrl:repo("GlamVelvetSofa"), downloadUrl:glb("GlamVelvetSofa"), thumbnail:shot("GlamVelvetSofa"), defaultHeight:.95 },
  { id:"glass-window", title:"Broken Glass Window", category:"Decor", description:"Janela com transparência para validar alpha e materiais de vidro.", license:"CC BY 4.0", author:"Wayfair / Khronos", sourceUrl:repo("GlassBrokenWindow"), downloadUrl:glb("GlassBrokenWindow"), thumbnail:shot("GlassBrokenWindow"), defaultHeight:1.25 },
  { id:"hurricane-candle", title:"Hurricane Candle Holder", category:"Decor", description:"Decoração de vidro e metal para interiors e MLOs.", license:"CC BY 4.0", author:"Wayfair / Khronos", sourceUrl:repo("GlassHurricaneCandleHolder"), downloadUrl:glb("GlassHurricaneCandleHolder"), thumbnail:shot("GlassHurricaneCandleHolder"), defaultHeight:.42 },
  { id:"transmission-plant", title:"Transmission Plant", category:"Decor", description:"Planta decorativa com materiais translúcidos para interiores.", license:"CC BY 4.0", author:"DGG / Khronos", sourceUrl:repo("DiffuseTransmissionPlant"), downloadUrl:glb("DiffuseTransmissionPlant"), thumbnail:shot("DiffuseTransmissionPlant"), defaultHeight:.75 },
  { id:"transmission-teacup", title:"Transmission Teacup", category:"Props", description:"Xícara translúcida para testar materiais e escala de pequenos props.", license:"CC0", author:"Poly Haven / DGG", sourceUrl:repo("DiffuseTransmissionTeacup"), downloadUrl:glb("DiffuseTransmissionTeacup"), thumbnail:shot("DiffuseTransmissionTeacup"), defaultHeight:.12 },
  { id:"iridescence-lamp", title:"Iridescence Lamp", category:"Decor", description:"Luminária decorativa com materiais complexos para interiores.", license:"CC BY 4.0", author:"Wayfair / Khronos", sourceUrl:repo("IridescenceLamp"), downloadUrl:glb("IridescenceLamp"), thumbnail:shot("IridescenceLamp"), defaultHeight:.68 },
  { id:"sunglasses", title:"Sunglasses", category:"Wearables", description:"Óculos com lentes e armação para validar transparência e reflexão.", license:"CC BY 4.0", author:"DGG / Khronos", sourceUrl:repo("SunglassesKhronos"), downloadUrl:glb("SunglassesKhronos"), thumbnail:shot("SunglassesKhronos"), defaultHeight:.07 },
];

export function curatedModelById(id: string) {
  return CURATED_MODELS.find((model) => model.id === id);
}
