# ATLAS FiveM Tools v8.34.0 — Livery UV Bridge

## Correção principal

A livery podia aparecer no preview/UVMap e sair deslocada no GTA/CodeWalker por três motivos: placeholder `blank` reutilizado em vários samplers, orientação V invertida no canvas e UV#2 de livery sem o mesmo mapeamento limpo da UV base.

### 1. Binding de shader exato
- `DiffuseSampler2`/slot `livery` tem prioridade sobre qualquer outra referência com o mesmo nome de textura.
- Um `blank` usado em normal/detail/diffuse não entra mais no UVMap de livery só porque compartilha o mesmo nome.

### 2. Convenção RAGE/DirectX
- Liveries de veículo agora usam **Canvas Y = V**.
- O editor, o UVMap baixado e o preview 3D usam a mesma orientação do arquivo exportado.
- Foi removido o `1 - V` artificial para livery de veículo.

### 3. UV Bridge automático
Para placeholders pequenos de livery (`blank`, `dummy`, etc.) ligados ao `DiffuseSampler2`:
- se o modelo provar UV#1 + UV#2 em pelo menos 85% dos meshes de livery;
- o ATLAS mostra a UV#1 limpa no editor;
- na exportação copia UV#1 -> UV#2 somente nos meshes realmente ligados à livery;
- não gera projeção de seis vistas, não empacota ilhas e não inventa UV.

Esse é o equivalente do fluxo de **Copy UV** normalmente feito em ZModeler/Blender, implementado diretamente no motor do ATLAS para funcionar no navegador. Os executáveis proprietários/desktop não são embutidos no site.

### 4. Exportação segura
- YTD é reconstruído normalmente.
- Quando o UV Bridge é necessário, apenas o atributo do canal UV de livery nos YFT/YDD correspondentes é alterado.
- Geometria, índices, skeleton e materiais não são reconstruídos.
- Cada YFT/YDD patchado é reaberto pelo parser e a UV gravada é comparada com a origem antes do download.
- O ZIP inclui `ATLAS_UV_BRIDGE.txt` com os arquivos/canais alterados.
