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
- Várias vistorias salvas no aparelho. Excluir pede confirmação e manda para a **Lixeira**, onde a vistoria fica 30 dias e pode ser restaurada.
- Checklist padrão com 10 ambientes, que você pode renomear, duplicar, excluir e **reordenar** (setas nos ambientes, arrastar pela alça ≡ nos itens), e onde pode adicionar itens.
- **Modelos de checklist:** salve o checklist editado como modelo e escolha-o ao criar uma nova vistoria.
- **Itens compactos** (padrão): uma linha por item com ✓ ✗ N/A; anotação e fotos aparecem ao tocar no item ou ao reprovar. Dá para voltar aos itens detalhados no menu ⋯.
- **Aprovar os restantes** de um ambiente com um toque (com desfazer).
- **Filtro** no topo: Todos, Pendentes ou Reprovados.
- Dados do imóvel: unidade, bloco/torre, endereço, comprador, nº do contrato, chaves entregues, vistoriador e representante.
- **Medidores** de água, energia e gás: leitura e foto do visor.
- Fotos com carimbo no canto: **data, hora, coordenadas, endereço (rua, bairro e cidade), imóvel e ambiente**. Enquanto a foto é processada, aparece uma miniatura com indicador no próprio item.
- **Marcar o defeito na foto** com círculo, seta ou traço. A foto original fica guardada e a marcação pode ser editada ou removida.
- Visualizador com **zoom de pinça, duplo toque e deslizar** entre as fotos do item.
- Botão "Próximo pendente". Ambientes concluídos são recolhidos automaticamente.
- Assinatura com o dedo, do vistoriador e do representante da construtora, com **data e hora**. Se a vistoria mudar depois, a assinatura fica marcada como desatualizada e não sai no relatório até ser refeita.
- Relatório em PDF ou DOCX, **completo** ou **só pendências**: dados, medidores, itens reprovados com **fotos grandes (uma por linha)**, checklist, observações e assinaturas. Antes de gerar, o app lista os reprovados sem descrição ou sem foto.
- **Re-vistoria:** no menu ⋯, "Nova vistoria das pendências" cria uma vistoria só com os itens reprovados, levando a descrição e as fotos de antes. Os itens são marcados como **Corrigido** ou **Não corrigido**, e o relatório mostra antes e agora.
- **Backup** em `.zip` (backup.json + fotos JPG), de uma vistoria ou de todas. A lista avisa quais vistorias têm alterações sem backup. Backups `.json` antigos continuam podendo ser importados.
- Tema claro (padrão) e tema escuro.

### Câmera
- Tire várias fotos seguidas com a câmera do iPhone. Cada uma recebe o mesmo carimbo (data, hora, coordenadas, endereço e um rótulo opcional) e a data e o GPS também são gravados nos metadados (EXIF) do arquivo.
- As fotos ficam no app até você tocar em **Salvar**, que abre a folha de compartilhar do iPhone para enviá-las à galeria (em lotes de até 20). Um site não consegue gravar na galeria sozinho, por isso há esse toque extra.
- A mesma opção existe no menu de cada vistoria (**Salvar fotos na galeria**).

## Privacidade
Tudo fica no armazenamento do navegador (IndexedDB) deste aparelho. Nenhum dado de vistoria é enviado para servidor.

Uma exceção: para escrever o endereço no carimbo, o app envia **as coordenadas da foto** ao serviço de mapas Nominatim, do OpenStreetMap ([política de uso](https://operations.osmfoundation.org/policies/nominatim/)). Isso pode ser desligado no menu ⋯ (**Não escrever o endereço nas fotos**), e a foto continua com data, hora e coordenadas. Endereços: dados © colaboradores do OpenStreetMap. Para levar uma vistoria a outro aparelho, use **Exportar backup** e depois **Importar backup**.

## Atualizações
O app abre sempre pela cópia guardada no aparelho (rápido mesmo com sinal fraco). Quando há versão nova publicada, aparece o aviso **Há uma versão nova do app → Atualizar**. Ao publicar, troque o número em `CACHE` no `sw.js`.

## Estrutura
- `index.html`, `styles.css`, `app.js`: o app
- `lib/`: jsPDF 2.5.1 e html-docx-js (relatórios) e piexifjs 1.0.6 (EXIF das fotos), todas com licença MIT
- `sw.js`, `manifest.webmanifest`, `icon-*.png`: instalação e funcionamento offline
