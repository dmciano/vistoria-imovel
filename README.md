# Vistoria de Imóvel

App web para fazer a vistoria de recebimento de um imóvel pelo celular. Para cada item você marca Aprovado, Reprovado ou N/A, escreve uma anotação e tira fotos. No fim, gera o relatório em PDF ou Word.

**Abrir:** https://dmciano.github.io/vistoria-imovel/

## No iPhone
1. Abra o link no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início**.
3. Use sempre pelo ícone. Assim o app abre em tela cheia, funciona sem internet e o Safari não apaga as vistorias por inatividade.

## Módulos
A tela inicial tem dois módulos: **Vistoria** e **Câmera**.

### Vistoria
- Várias vistorias salvas no aparelho, com lista para abrir e excluir (com opção de desfazer).
- Checklist padrão com 10 ambientes, que você pode renomear, duplicar ou excluir, e onde pode adicionar itens.
- **Modelos de checklist:** salve o checklist editado como modelo e escolha-o ao criar uma nova vistoria.
- Fotos com carimbo no canto: **data, hora, coordenadas, endereço (rua, bairro e cidade), imóvel e ambiente**.
- Botão "Próximo pendente". Ambientes concluídos são recolhidos automaticamente.
- Assinatura com o dedo, do vistoriador e do representante da construtora.
- Relatório em PDF ou DOCX com resumo, tabela de itens reprovados, checklist numerado, fotos e assinaturas.
- Backup e restauração em arquivo `.json`, com fotos e assinaturas.
- Tema claro (padrão) e tema escuro.

### Câmera
- Tire várias fotos seguidas com a câmera do iPhone. Cada uma recebe o mesmo carimbo (data, hora, coordenadas, endereço e um rótulo opcional) e a data e o GPS também são gravados nos metadados (EXIF) do arquivo.
- As fotos ficam no app até você tocar em **Salvar**, que abre a folha de compartilhar do iPhone para enviá-las à galeria (em lotes de até 20). Um site não consegue gravar na galeria sozinho, por isso há esse toque extra.
- A mesma opção existe no menu de cada vistoria (**Salvar fotos na galeria**).

## Privacidade
Tudo fica no armazenamento do navegador (IndexedDB) deste aparelho. Nenhum dado de vistoria é enviado para servidor.

Uma exceção: para escrever o endereço no carimbo, o app envia **as coordenadas da foto** ao serviço de mapas Nominatim, do OpenStreetMap ([política de uso](https://operations.osmfoundation.org/policies/nominatim/)). Isso pode ser desligado no menu ⋯ (**Não escrever o endereço nas fotos**), e a foto continua com data, hora e coordenadas. Endereços: dados © colaboradores do OpenStreetMap. Para levar uma vistoria a outro aparelho, use **Exportar backup** e depois **Importar backup**.

## Estrutura
- `index.html`, `styles.css`, `app.js`: o app
- `lib/`: jsPDF 2.5.1 e html-docx-js (relatórios) e piexifjs 1.0.6 (EXIF das fotos), todas com licença MIT
- `sw.js`, `manifest.webmanifest`, `icon-*.png`: instalação e funcionamento offline
