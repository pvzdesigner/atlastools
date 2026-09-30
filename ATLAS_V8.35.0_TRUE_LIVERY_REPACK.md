# ATLAS v8.35.0 — True Livery Repack

Novo fluxo do Texture Studio para reorganização REAL de UV de livery de veículos.

## O que mudou

- O UV organizado agora pode ser aplicado ao arquivo do carro, não apenas renderizado como template.
- O workflow trabalha em par: **YFT/YDD TEXCOORD + YTD livery**. O ATLAS recusa exportar apenas a imagem quando o drawable não puder ser alterado com segurança.
- O layout parte das ilhas UV nativas. Não usa projeção por XYZ, box projection ou six-view projection.
- Transformações permitidas por ilha: translação, rotação de 90° e uma única escala uniforme global. Nenhum stretch por eixo.
- Mantém todas as ilhas no espaço 0–1, com padding equivalente a 8 px e borda equivalente a 4 px em 2048.
- Lado esquerdo e lado direito usam regiões lado a lado e a mesma política de orientação para facilitar espelhamento no Photoshop.
- Vidro, roda/pneu, interior, farol/luz, placa, motor, freio e outros meshes técnicos são excluídos do repack.
- Classificações baseadas apenas em geometria são marcadas como ambíguas. O usuário precisa confirmar a região antes de exportar.
- LODs/YFTs adicionais recebem o mesmo layout somente quando a correspondência de ilhas é comprovada. Se a proporção divergir ou o match for incerto, a exportação é bloqueada em vez de deformar a UV.
- A pintura existente é reprojetada do UV original para o novo layout antes de reconstruir o YTD.
- O slot preserva o mesmo nome. O True Repack usa DXT5/BC3 quando há alfa e DXT1/BC1 quando não há, com cadeia de mipmaps.
- O exportador reabre YFT/YDD e YTD e valida numericamente o canal UV, resolução, formato e mipmaps.

## Template Photoshop

O pacote inclui:

- `01_CONTORNO_UV.png`
- `02_PECAS_COLORIDAS.png`
- `03_LIVERY_VAZIA.png`
- `grupos/LEFT.png`, `RIGHT.png`, `TOP.png`, `FRONT.png`, `REAR.png`, `MISC.png`
- `pecas/*.png` — uma camada PNG individual por ilha/peça
- `UV_LAYOUT.json` com posição, tamanho, rotação, região e confiança de cada ilha

## Backup

Todos os arquivos modificados também são colocados em `backup-original/` dentro do ZIP exportado. Os arquivos de geometria originais não são sobrescritos fora do pacote gerado.

## Limitação de validação

O ambiente ATLAS consegue reimportar e validar a estrutura RSC7 e os valores UV/YTD, mas não executa CodeWalker/OpenIV dentro do navegador. A validação visual final no CodeWalker/FiveM continua recomendada antes de publicar o veículo.
