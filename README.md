# Vistoria de Imóvel

App web para fazer a vistoria de recebimento de um imóvel pelo celular. Para cada item você marca Aprovado, Reprovado ou N/A, escreve uma anotação e tira fotos. No fim, gera o relatório em PDF ou Word.

**Abrir:** https://dmciano.github.io/vistoria-imovel/

## No iPhone
1. Abra o link no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início**.
3. Use sempre pelo ícone. Assim o app abre em tela cheia, funciona sem internet e o Safari não apaga as vistorias por inatividade.

## O que ele faz
- Várias vistorias salvas no aparelho, com lista para abrir e excluir (com opção de desfazer).
- Checklist padrão com 10 ambientes, que você pode renomear, duplicar ou excluir, e onde pode adicionar itens.
- Fotos com **data, hora, coordenadas GPS, imóvel e item** gravados num canto da imagem.
- Botão "Próximo pendente". Ambientes concluídos são recolhidos automaticamente.
- Assinatura com o dedo, do vistoriador e do representante da construtora.
- Relatório em PDF ou DOCX com resumo, tabela de itens reprovados, checklist numerado, fotos e assinaturas.
- Backup e restauração em arquivo `.json`, com fotos e assinaturas.
- Tema claro (padrão) e tema escuro.

## Privacidade
Tudo fica no armazenamento do navegador (IndexedDB) deste aparelho. Nenhum dado é enviado para servidor. Para levar uma vistoria a outro aparelho, use **Exportar backup** e depois **Importar backup**.

## Estrutura
- `index.html`, `styles.css`, `app.js`: o app
- `lib/`: jsPDF 2.5.1 e html-docx-js (geração dos relatórios, licença MIT)
- `sw.js`, `manifest.webmanifest`, `icon-*.png`: instalação e funcionamento offline
