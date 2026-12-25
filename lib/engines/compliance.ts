import type { Finding } from "./lua";
const BRANDS = "ferrari lamborghini porsche bugatti mclaren koenigsegg pagani maserati bentley rollsroyce rolls-royce astonmartin mercedes mercedesbenz bmw audi volkswagen toyota honda nissan mitsubishi subaru mazda lexus hyundai chevrolet camaro corvette mustang dodge tesla volvo landrover rangerover yamaha kawasaki ducati harley harleydavidson harley-davidson triumph hornet hilux ranger amarok jetta golf civic corolla skyline supra lancer impreza".split(" ");
const WEAR = "nike jordan adidas puma lacoste gucci louisvuitton louis-vuitton balenciaga supreme versace prada dior chanel burberry rolex oakley offwhite off-white moncler hermes fendi yeezy".split(" ");
const CORP = "mcdonalds mcdonald's burgerking burger-king starbucks cocacola coca-cola pepsi redbull red-bull monster ifood uber nubank itau bradesco santander petrobras ipiranga shell netflix youtube instagram whatsapp".split(" ");
const IP = "disney marvel naruto goku dragonball pokemon spiderman batman superman onepiece minecraft fortnite flamengo corinthians palmeiras".split(" ");
const AMBIG = new Set(["golf", "ranger", "shell", "monster", "supreme", "triumph", "jordan", "hornet", "civic", "uber", "lancer", "puma", "mustang"]);
const RULES: [RegExp, Finding["sev"], string, string, string][] = [
  [/\b(lootbox|loot[ _-]?box|gacha|caixa[s]?[ _-]?(misteriosa|premium|da sorte)|roleta[ _-]?(premium|vip)|sorteio[s]?|rifa[s]?)\b/i, "critical", "Mecânica de sorte paga", "O PLA proíbe loot boxes, gacha e sorteios ligados a compras.", "Venda o conteúdo diretamente, com descrição clara."],
  [/\b(cassino|casino|blackjack|slot[ _-]?machine|caça[ _-]?níquel|jogo do tigrinho|tigrinho)\b/i, "high", "Jogo de aposta", "É proibido quando envolve dinheiro real ou item comprado com dinheiro real.", "Garanta que só use dinheiro do jogo que não pode ser comprado."],
  [/\b(bitcoin|ethereum|crypto|criptomoeda|nft|web3|metamask)\b/i, "critical", "Cripto ou NFT", "O PLA proíbe integração com cripto e NFTs.", "Remova a integração. Se for só o nome de uma moeda fictícia, renomeie."],
  [/\b(chave[ _-]?pix|pix\s*(:|copia)|mercadopago|mercado[ _-]?pago|paypal|patreon|picpay|pagseguro)\b/i, "critical", "Pagamento fora da Tebex", "A Tebex é o único meio autorizado para vender benefícios.", "Migre a loja para a Tebex."],
  [/\b(saque|sacar|cash[ _-]?out)\s*(em)?\s*(real|reais|dinheiro real|r\$)/i, "critical", "Saque em dinheiro real", "Devolver dinheiro real ao jogador é proibido.", "Remova."],
  [/\b(rockstar\s*games|r\*\s*logo|gta[ _-]?(vi|6)|take[ _-]?two)\b/i, "high", "Marca da Rockstar", "Logos e nomes da Rockstar não podem compor sua marca.", "Remova e inclua o aviso de que o projeto não é afiliado."],
  [/\b(leak|leaked|leaks|vazado|cracked|nulled)\b/i, "high", "Indício de conteúdo vazado", "Redistribuir conteúdo do Marketplace é violação e fonte comum de backdoor.", "Use apenas a versão comprada na sua conta."],
  [/\b(patrocinado por|patrocinador|sponsored by)\b/i, "medium", "Patrocínio de terceiros", "Publicidade de terceiros dentro do conteúdo é restrita.", "Remova do jogo e mantenha no site, se permitido."],
];
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Analisa nomes de arquivo e textos. kind muda a confiança. */
export function scanCompliance(items: { path: string; text?: string }[]): Finding[] {
  const out: Finding[] = [], seen = new Set<string>();
  const push = (x: Finding) => { const k = x.rule + x.file + x.title; if (!seen.has(k)) { seen.add(k); out.push(x); } };
  const lists: [string[], string, string][] = [[BRANDS, "Marca de veículo", "Montadoras pedem remoção por direito de marca, principalmente em conteúdo vendido."], [WEAR, "Marca de roupa", "Logos de grife em roupas vendidas geram denúncias de DMCA."], [CORP, "Marca comercial", "Uso de marca real pode gerar remoção e sugerir patrocínio."], [IP, "Propriedade intelectual", "Personagens e clubes têm donos que pedem remoção."]];
  for (const it of items) {
    const base = norm(it.path.split(/[\\/]/).slice(-2).join("/")), words = new Set(base.split(/[^a-z0-9']+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).filter(Boolean)), lines = (it.text || "").split("\n");
    for (const [l, title, why] of lists) for (const b of l) {
      const p = words.has(b) || (b.length > 5 && !AMBIG.has(b) && base.replace(/[^a-z0-9]/g, "").includes(b.replace(/[^a-z0-9]/g, "")));
      let ln = 0; if (!p && lines.length > 0 && it.text) { const re = new RegExp("(^|[^a-z0-9])" + b.replace(/[-']/g, "[-' ]?") + "([^a-z0-9]|$)"); ln = lines.findIndex((x) => x.length < 3000 && re.test(norm(x))) + 1; }
      if (p || ln) push({ sev: AMBIG.has(b) ? "low" : "medium", rule: "MARCA", title: title + ": " + b, detail: (AMBIG.has(b) ? "Palavra também tem uso comum; confira o contexto. " : "") + why, fix: "Troque por um nome fictício no estilo da lore (ex.: Pegassi, Benefactor, Grotti) e remova o logo da textura.", line: ln, file: it.path, code: ln ? lines[ln - 1].trim().slice(0, 160) : it.path });
    }
    for (const [re, sev, title, why, fix] of RULES) { const p = re.test(it.path.replace(/[_-]/g, " ")) || re.test(it.path); const ln = p || !it.text ? 0 : lines.findIndex((x) => x.length < 3000 && re.test(x)) + 1; if (p || ln) push({ sev, rule: "PLA", title, detail: why, fix, line: ln, file: it.path, code: ln ? lines[ln - 1].trim().slice(0, 160) : it.path }); }
  }
  const o = ["critical", "high", "medium", "low", "info"]; return out.sort((a, b) => o.indexOf(a.sev) - o.indexOf(b.sev));
}
export const PLA_CHECK = ["A loja usa somente Tebex", "O site mostra e-mail de contato válido do responsável", "Há aviso de que o projeto não é aprovado nem patrocinado pela Rockstar", "Todo pacote descreve o benefício entregue", "Nenhuma moeda do jogo é vendida por dinheiro real", "Conteúdo comprado não é redistribuído"];
