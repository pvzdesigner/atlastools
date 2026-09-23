# ATLAS V13 — Photoshop Editor Live

## O que mudou

A V13 remove a dependência do `ATLAS-Studio.exe`. O fluxo agora é Site ATLAS ↔ Backend ATLAS ↔ painel CEP dentro do Photoshop.

## Fluxo do usuário

1. Abra **Photoshop Editor Live** no ATLAS.
2. Solte um `.obj` ou `.ydd`.
3. Se for `.ydd`, o parser RAGE existente converte a geometria para OBJ em memória e preserva a UV da peça. O usuário também pode baixar o OBJ convertido.
4. Um `.ytd` ou PNG/JPG/WebP pode ser enviado junto. Sem textura, o editor cria uma base transparente 2048×2048.
5. Abra **ATLAS Photoshop Live** dentro do Photoshop e conecte o código mostrado pelo painel ao site.
6. Clique **Enviar para Photoshop**.
7. O backend transmite a textura e o guia UV em chunks; o painel cria o documento com as layers `PINTURA` e `UV MAP — GUIA`.
8. O painel consulta mudanças no histórico aproximadamente a cada 400 ms. Quando algo muda, cria um preview leve, oculta a layer de UV somente na cópia e envia ao ATLAS.
9. O site consulta apenas revisões novas e atualiza o `CanvasTexture` do preview 3D.

## Compatibilidade

A integração desta versão usa **CEP + ExtendScript**, não UXP, porque UXP exige Photoshop 22.0+ e não cobre Photoshop CC 2019. O `manifest.xml` do painel aceita Photoshop a partir da versão 20.0 (CC 2019).

A meta é Photoshop 2019–2026 em instalações que mantenham o runtime CEP. Uma instalação modificada que tenha removido CEP/CSXS não pode carregar um painel CEP e precisa ter esse componente restaurado.

## Limitação do navegador

Sem um aplicativo/helper nativo, o navegador não consegue iniciar um Photoshop que esteja fechado. O botão **Enviar para Photoshop** abre o documento automaticamente quando o Photoshop já está aberto e o painel ATLAS está conectado. Se o painel estiver aberto e o usuário enviar enquanto o Photoshop está em segundo plano, o comando fica disponível para o painel pela fila do backend.

## Banco de dados

`lib/atlas-link/database.ts` cria automaticamente:

- `atlas_link_pairs`
- `atlas_link_state`
- `atlas_link_commands`
- `atlas_link_documents`
- `atlas_link_document_parts`

Documentos/chunks antigos do Photoshop Live são descartados depois de uma janela de 6 horas quando novos documentos são iniciados para evitar crescimento permanente do banco.

## Produção do plugin

O diretório `ATLAS-Photoshop-Live` é o projeto CEP. Para testes locais no Windows, copie-o para `%APPDATA%\\Adobe\\CEP\\extensions\\` e habilite `PlayerDebugMode` para o runtime CSXS correspondente.

Para clientes finais, gere um **ZXP assinado de verdade** com o `ZXPSignCmd` da Adobe. Não renomeie ZIP para ZXP/CCX.
