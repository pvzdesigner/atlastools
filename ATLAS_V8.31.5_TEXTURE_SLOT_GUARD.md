# ATLAS v8.31.5 — Texture Slot Guard

- Bloqueia edição/export de slots técnicos minúsculos como `blank` 4x4.
- Auto-seleciona uma textura útil (livery/sign/body/diffuse) ao abrir o resource.
- UV real agora é vinculada usando o canal/material com maior evidência de uso.
- A UV usa todas as meshes nativas relevantes, sem depender somente do preview 3D.
- Slots técnicos entram automaticamente em modo UV e não ampliam a textura 4x4 no canvas.
- Download de UV é bloqueado quando não existe UV real vinculada, em vez de inventar um mapa.
- Export FiveM Safe permanece sem alterar YFT/YDD.
