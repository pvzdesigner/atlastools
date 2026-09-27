# Revisão de interface, UV e edição — 27/09/2026

Esta revisão responde aos problemas reproduzidos após a entrega anterior. O projeto foi editado diretamente. A validação anterior de componentes isolados não cobria os conflitos de CSS nem o fluxo real do veículo; esta revisão adiciona um ambiente de integração com os componentes reais, os estilos completos e os workers de parsing.

## Correções desta revisão

- Workspace com altura limitada à janela, canvas ajustado ao espaço disponível e rolagem independente dos controles. Eliminadas as larguras mínimas que cortavam o UV e empurravam o editor para baixo.
- Layout compacto mantém preview e UV dentro da mesma janela. Controles laterais podem ser abertos por botão em telas pequenas. Corrigida também a altura do editor embutido no Clothing Studio.
- Barra de documentos separada da barra de ferramentas; ferramentas auxiliares (Patch 3D, Photoshop e atalhos) recolhíveis. Cores explícitas para os botões e campos laterais.
- Retirados os efeitos de vidro e blur do ToolShell de edição, reduzindo trabalho visual desnecessário.
- Veículos abrem em modo texturizado e o botão de edição reativa esse modo. A seleção não tinge a pintura enquanto o editor está aberto.
- Seleção inicial reconciliada com as malhas realmente exibidas do YFT de alta definição; antes, apontava para IDs do YFT base ausentes no preview.
- Corrigido o erro de importação que acessava event.currentTarget depois de uma operação assíncrona.
- Fechar e reabrir o painel UV preserva as camadas da sessão. O editor oculto não intercepta atalhos nem colagens.
- Seletor de textura YTD e opção Pintar no 3D expostos no modo YTD.
- UV Peça do veículo organiza ilhas originais, evitando sobrepor frente/verso com uma única projeção ortográfica. Modos Peça/Auto sem rótulos usam empacotamento proporcional: grandes painéis recebem mais espaço que pequenas costuras.
- Guias transparentes deixam a arte visível. As coordenadas UV originais permanecem intactas; a composição volta para elas no bake.
- Preview UV do veículo processado em Web Worker com OffscreenCanvas, fila limitada à atualização mais recente e descarte de bitmaps/worker ao trocar o contexto. A exportação usa as mesmas funções de bake.
- Canvas de edição não redefine desnecessariamente sua resolução em cada atualização.
- Câmera compensa o estreitamento do viewport ao abrir o editor, preservando zoom/orbit. Roupas YDD usam a orientação Z-up adequada; OBJ mantém orientação própria.

- Corrigida a escolha de material do Camaro: `12camarozl1_sign_1` (livery de 16×16) tem prioridade sobre `paint_flake` (mapa SpecSampler). Referências comprovadas como normal/specular/detail são excluídas dos candidatos de cor de veículos. Nomes `nrml`, `specmap`, `glos`, `lcao` e `flake` recebem penalização apropriada.
- Placeholders pequenos de livery são editados em 1024 pixels, mantendo proporção. A reconstrução YTD usa as dimensões do documento editado, evitando reduzi-lo novamente a 16×16.
- Adicionado seletor dos canais UV existentes no arquivo. No Camaro, UV 1 mostra as laterais, teto e painéis já organizados. O seletor muda a leitura usada no preview/bake; não reescreve os canais do modelo. O canal correto depende do shader e deve ser conferido no asset.

## Verificação executada

- npm run lint: passou (o script do projeto executa TypeScript).
- npm test: passou; 686 checks do núcleo, 73 YDD e 23 OBJ validados; autenticação, varredura de segredos e Handling Lab também passaram.
- npm run build: passou na revisão final.
- Testes de navegador do TextureWorkbench: 24 checks passaram, incluindo máscaras, flip, crop, undo/redo, salvar/reabrir e igualdade pixel a pixel entre bake do worker e bake de exportação em fixture controlada.
- Integração real: Camaro 12camarozl1.yft + 12camarozl1_hi.yft + 12camarozl1.ytd, pacote de 23,4 MB. Importação, seleção inicial, abertura do UV, camada de cor visível no carro e preservação ao fechar/reabrir verificadas. Sem erros no console da execução final. A última verificação selecionou a livery correta, confirmou edição em 1024×1024, troca para UV 1 e ativação de Pintar no 3D.
- Integração real de roupa: ydd-020-mp-f-freemode-01-mp-f-arsenoui-thickbody-jbib-007-u-1.ydd do catálogo local. Orientação, modos Auto/Peça e forma visível no preview verificadas. Sem erros no console.
- Em 1280×720, documento medido em 1280×720, com canvas e painéis contidos na tela. Layout do veículo também observado em 1000×720 durante a revisão. Não se afirma homologação de todos os tamanhos/dispositivos.
- scripts/serve-editor-ui.mjs permite repetir a integração local na porta 3019 (/?clothing para roupas); não cria rota de bypass na aplicação. scripts/serve-texture-tests.mjs serve os testes na porta 3018.

## Referências e limites

Referências consultadas: [Sollumz — shaders de veículos](https://docs.sollumz.org/2.4/documentation/fragments.yft/vehicle-shaders), [Zoov](https://zoov.dev/) e [FiveForge — livery templates](https://five-forge.com/guides/fivem-livery-template). A organização do fluxo de seleção, edição e preview foi usada como referência. Não foi copiado código nem validado o editor autenticado desses serviços.

Esta entrega não equivale a afirmar que toda a aplicação ou todo asset FiveM está livre de defeitos. As verificações visuais focaram os editores de roupa/veículo e o shell compartilhado. Exportação dentro do jogo, Photoshop instalado, rotas autenticadas e demais módulos precisam de homologação no ambiente do usuário. O teste do bake compara a matemática/pixels em fixture; não substitui carregar cada resource exportado no FiveM.

UVs originais que compartilham os mesmos texels continuam compartilhadas na exportação; organizar visualmente não cria espaço exclusivo na textura original. Remover essa limitação exige outro canal UV/material e alteração do modelo. A revisão preserva a UV original, conforme solicitado. O modo Carroceria/Auto Smart do veículo ainda usa projeções por vista, que não eliminam todas as sobreposições geométricas. A preview pode ter latência de bake em modelos grandes; o processamento foi retirado da interface, mas não há promessa de 60 FPS em qualquer hardware. A troca de modos ainda consolida a arte na textura; use Salvar camadas para guardar o documento editável.

---

# ATLAS_IMPLEMENTATION_REPORT

Data: 2026-09-23
Projeto atualizado diretamente em `ATLAS-V17-COMPLETE`. Nenhum projeto substituto ou mockup foi criado.

## Resultado desta continuação

A implementação interrompida do Trae foi retomada. Os 10 erros TypeScript iniciais foram corrigidos; o editor compartilhado, a organização UV, a importação OBJ, a persistência de camadas e a exportação receberam correções funcionais. Build, lint e testes passaram. As limitações e os testes externos ainda necessários estão listados abaixo; este relatório não afirma homologação universal de assets GTA/FiveM.

## Editor compartilhado

- Roupas e veículos continuam usando `TextureWorkbench`.
- Retirada a limitação `layersOnly` de roupas: pincel, borracha, fill, conta-gotas, texto, formas, máscara, seleção, crop, transforms, alinhamento, guias, snap e histórico ficam disponíveis.
- Mantidos PNG/JPG/WebP e colagem Ctrl/Cmd+V.
- Corrigida a composição de máscaras: o canvas intermediário deslocava a imagem para fora da própria área.
- Corrigida a conversão de coordenadas para pintar/selecionar layers com escala negativa (flip).
- Seleção por clique respeita opacidade e máscara.
- Crop preserva camadas e transforms; o efeito de inicialização não apaga mais o documento depois do recorte.
- Undo/redo agora inclui base, dimensões e seleção, além das camadas.
- Arquivos de projeto de textura ZIP preservam base, pixels de cada layer, máscaras, texto, formas, transforms, blend, opacidade e snap.
- Reabertura valida versão, dimensões e presença dos arquivos antes de aplicar o documento.
- Botões **Salvar camadas** e **Abrir camadas** estão dentro do editor compartilhado.

## Roupas / UV

- Corrigido uso de `ParsedTexture.rgba`, campo inexistente; o decoder real é utilizado.
- Corrigido sombreamento de `document` que impedia criar os canvases na exportação.
- Smart UV separa ilhas por conectividade de arestas, posição e UV original, com cache por mesh.
- Ilhas são organizadas nas categorias frente, costas, mangas, gola e Não classificado; nomes, materiais, geometria e normals continuam sendo evidências heurísticas.
- Corrigida classificação de manga direita: a substring `le` em `sleeve` podia marcar a peça como esquerda.
- Peça organiza as ilhas da seleção; Completo distribui as ilhas em grade; Auto agrupa por categoria. A UV original não é reescrita.
- Corrigido tratamento de UVs nos limites 0/1 e fora do tile: a interpolação original não é substituída por wrap independente dos vértices.
- Preview e exportação de roupas mantêm a base original sob a arte convertida.
- Trocas de modo preservam a composição consolidada; troca de textura/drawable também salva a composição atual.
- Seleção no 3D abre a peça e procura a textura correspondente.
- PNG é exportado na UV original; YTD é reconstruída ou criada a partir do template existente e validada como RSC7 antes do download.
- ZIP opcional inclui o arquivo original do modelo e a YTD editada. Para YDD, o binário original é preservado e validado, não regenerado.
- OBJ foi integrado ao parser worker existente com OBJLoader: grupos/materials, normals e UVs existentes são preservados. Sem UV, gera projeção planar e registra aviso.

## Veículos

- Mantidos importação/pipeline existentes de YFT/YFT_HI/YTD/ZIP/metas e exportação binária.
- Modos Peça, Carroceria, YTD Real/Raw e Auto Smart integrados ao Workbench.
- Editor raw respeita a resolução retangular da textura selecionada.
- A composição raw de uma peça é limitada por máscara UV, preservando pixels de outras regiões.
- Paint on 3D restringe o callback à peça selecionada.
- Raycast rejeita superfície frontal incompatível em vez de procurar uma peça oculta atrás dela.
- Clique numa peça a partir de Carroceria/Auto Smart abre Peça.
- Classificação ampliada para pneus, teto, para-choques, faróis, placas, badges e extras, além das categorias existentes.
- Corrigida precedência de nomes do para-brisa traseiro, antes capturados pela regra genérica do dianteiro.
- Atalhos de histórico do veículo não interceptam teclado focado dentro do Workbench.
- Bake de preview e exportação usa todos os triângulos; a resolução visual do preview ainda pode ser reduzida.

## Photoshop Connector

- Removida indicação falsa de conexão simulada.
- **Conectar** usa seletor de arquivo compatível com File System Access para criar/conectar um PNG compartilhado.
- Abra esse PNG no Photoshop; **Enviar** grava a composição no mesmo arquivo.
- **Atualizar/Substituir base** importa o arquivo salvo; **Auto Sync** verifica alterações salvas a cada 1,5 s e atualiza o editor.
- Auto Sync é de entrada. O envio é explícito para não sobrescrever edições externas em andamento.
- Status indica conexão com o arquivo compartilhado, não descoberta do processo Photoshop.
- Sem suporte ao seletor, permanecem exportação e importação manual de PNG.
- Não havia extensão CEP/UXP/ATLAS Link no código encontrado. Nenhuma extensão nativa foi instalada. O editor funciona independentemente do Photoshop.

## Performance

- Parsing RAGE/OBJ permanece nos Web Workers existentes; decode/islands workers existentes foram preservados.
- Cache fraco de ilhas e cache limitado de layouts por conjunto de meshes evitam recomputar a organização em cada atualização.
- Throttle de composição, requestAnimationFrame, cache de texturas Three.js, dispose e controles de qualidade/FPS existentes foram mantidos.
- O bake Canvas 2D ainda roda na thread principal. Não foi feita medição de 30/60 FPS em assets grandes, e esses valores não são garantidos por estes testes.

## Testes executados

| Verificação | Resultado |
| --- | --- |
| `npm ci --no-audit --no-fund` | PASS — 74 pacotes instalados |
| `npm run lint` | PASS — o script do projeto executa `tsc --noEmit`, não ESLint |
| `npm run build` | PASS — webpack, TypeScript e 15 páginas estáticas; fontes Geist exigiram acesso à rede |
| `npm test` | PASS — security scan, auth, core, developer |
| Core | 684 verificações; catálogo com 73 YDD, 23 OBJ e 2.369.902 triângulos validados pela suíte existente |
| Auth | 500 chaves únicas, HMAC e assinatura Discord |
| Developer | Handling Lab PASS |
| Testes isolados de navegador | 22 verificações PASS; nenhum erro de console capturado |

Os testes de navegador usam o componente real e Canvas 2D real. Cobrem ilhas separadas, cache, manga direita, bake Peça/Auto/Completo em textura retangular, UV original intacta, bordas 0/1, máscara, base, save/reopen pixel a pixel, flip, crop e undo/redo. São uma suíte isolada, não um login alternativo.

Reexecutar: `npm run test:texture-browser`, abrir `http://127.0.0.1:3018` e conferir `RESULT: 22 checks passed`. O servidor de testes fica apenas em loopback e não faz parte das rotas publicadas.

Corrigidas duas expectativas obsoletas de teste: índice do para-brisa e busca por texto de interface removido. O índice foi conferido na fonte oficial: https://github.com/citizenfx/natives/blob/master/VEHICLE/IsVehicleWindowIntact.md (dianteiro 6, traseiro 7). Acrescentadas regressões de classificação e OBJ.

## Limitações / validação ainda necessária

1. O aplicativo completo mostrou **Login temporariamente indisponível** sem configuração Clerk local. Nenhuma autenticação foi removida; não foi possível testar o fluxo autenticado de crédito/download pela interface completa.
2. Round-trip com uma instalação real do Photoshop e teste in-game no FiveM não foram realizados. File System Access exige navegador compatível e autorização do usuário para o arquivo escolhido.
3. Organização visual não cria informação inexistente: ilhas que já compartilham os mesmos pixels na UV original continuam compartilhando esses pixels na exportação. Pinturas conflitantes nesses pixels não podem ser independentes sem alterar o modelo/UV original.
4. Classificação de roupas é heurística e pode precisar de revisão. UV planar gerada para OBJ sem UV pode ter sobreposições. OBJ não é convertido em YDD; ZIP com OBJ conserva o arquivo original, inclusive sua ausência original de UV, quando houver.
5. Trocar layout UV consolida a composição. Para manter as camadas individuais de um layout, use **Salvar camadas** antes da troca. O JSON de projeto geral do veículo continua separado do arquivo de camadas de textura; não foi criada uma migração que incorpore todos os layouts em um único projeto global.
6. O projeto de textura guarda orientação UV como metadado, mas a orientação aplicada ao abrir é controlada pelo editor hospedeiro. Não misture arquivos entre editores com convenções V diferentes.
7. Cache/throttle não substituem benchmark. Bake UV não foi migrado para OffscreenCanvas/worker nesta continuação.

## Arquivos principais alterados/criados

- `components/texture-workbench.tsx`
- `components/clothing-texture-studio.tsx`
- `components/vehicle-workshop.tsx`
- `components/model-preview.tsx`
- `lib/rage/uv.ts`
- `lib/rage/obj.ts` (novo)
- `lib/rage/client.ts`, `lib/rage/types.ts`
- `workers/rage-parser.worker.ts`
- `lib/vehicle/classifier.ts`, `lib/vehicle/editor-types.ts`
- `scripts/test-core.ts`
- `scripts/test-texture-workbench.tsx` (novo)
- `scripts/serve-texture-tests.mjs` (novo)
- `package.json` (script de testes de navegador)

O ZIP de entrega inclui o código e assets do projeto, sem `node_modules`, `.next`, caches, logs e arquivos locais de ambiente. Execute `npm ci` para reinstalar as dependências.
