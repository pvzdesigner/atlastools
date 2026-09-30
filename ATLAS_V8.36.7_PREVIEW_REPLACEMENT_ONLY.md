# ATLAS v8.36.7 — Preview Replacement Only

## Correção
Quando o YTD original já possui uma pintura, o Texture Studio não usa mais essa pintura como camada visual por baixo da nova imagem no preview.

### Preview
- 3D preview usa somente a textura enviada pelo usuário.
- Canvas `Textura + UV` mostra somente a textura nova por padrão.
- `Comparar original` continua disponível para mostrar o original apenas quando solicitado.
- Posição e escala continuam funcionando.

### Exportação
A lógica de exportação não foi alterada. O YTD continua sendo reconstruído com a substituição correta, preservando o comportamento que já funciona no FiveM/jogo.
