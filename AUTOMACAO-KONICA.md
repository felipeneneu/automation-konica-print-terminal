# Mapa de Automação — Konica Minolta AccurioPrint C4065 (`PrintManager`)

Documentação técnica e operacional gerada a partir da engenharia reversa do painel web (`http://192.168.234.68:30083/printmanager.html`, SPA Angular `bundle.js`).

---

## 1. O que dá (e o que não dá) para criar/automatizar via API `.fcgi`

### Recursos que PODEM ser criados/gerenciados por código

| Recurso | Endpoints `.fcgi` | O que permite automatizar |
|---|---|---|
| **Tamanhos Customizados** | `customSizeList.fcgi`, `customSizeCreate.fcgi`, `customSizeDelete.fcgi` | Cadastrar e remover tamanhos personalizados (ex.: `320x465mm`, `330x480mm`, `310x450mm`) direto via script. |
| **Presets Favoritos** | `listFavoriteJobSettings.fcgi`, `loadFavoriteJobSettings.fcgi`, `saveFavoriteJobSettings.fcgi`, `removeFavoriteJobSettings.fcgi` | Criar e gerenciar receitas completas (bandeja, perfil, duplex, cor, face-up, layout) salvas dentro da própria Konica. |
| **Hot Folders da Konica** | `hotFolderList.fcgi`, `hotFolderCreate.fcgi`, `hotFolderDetails.fcgi`, `hotFolderLock.fcgi`, `setHotFolderDetailsAndUnlock.fcgi`, `hotFolderDelete.fcgi` | Criar até **100** pastas quentes internas no servidor da impressora. |
| **Envio e Configuração de Jobs** | `jobSubmit.fcgi`, `jobDetails.fcgi`, `jobLock.fcgi`, `setJobDetailsAndUnlock.fcgi` | Enviar PDF direto para `Hold` (ou imprimir com `print=true`) já definindo `InputSlot`, `MainPaperProfileIndex`, `Duplex`, `Binding`, `FaceUp`, `Layout`, `Orientation`, `NumCopies` e `ColorMode`. |
| **Edição em Lote (Multi-Edit)** | `jobLock.fcgi` + `setJobDetailsAndUnlock.fcgi` (múltiplos `jobId`s) | Aplicar uma mesma configuração para vários jobs já presentes na fila `Hold` de uma vez. |
| **Impressão em Grupo (Batch)** | `acquireJobGroupPrintInfo.fcgi`, `jobGroupPrintAndUnlock.fcgi`, `jobPrintAndUnlock.fcgi` | Disparar a impressão sequencial de um lote de jobs agrupados (ex.: todos os jobs do mesmo papel/bandeja). |
| **Mesclagem e Fila** | `jobMergeAndUnlock.fcgi`, `jobCopy.fcgi`, `jobMove.fcgi`, `jobRename.fcgi`, `jobPause.fcgi`, `jobResume.fcgi`, `jobSetPriority.fcgi`, `jobDelete.fcgi` | Unir vários PDFs em um único job, renomear, pausar, retomar e alterar prioridade na fila. |

### Recursos SOMENTE LEITURA no PrintManager

| Recurso | Endpoint `.fcgi` | Limitação observada |
|---|---|---|
| **Perfis de Papel** | `paperProfileList.fcgi` | **Não existe endpoint de criação** (`paperProfileCreate`) no PrintManager — novos perfis são cadastrados no painel físico da máquina / Web Connection. Porém, cada job pode sobrescrever `MainPaperProfileIndex`, `MediaTypeAuto`, `MediaWeightAuto` e `CustomTargetPaperSizeWidth/Height` via `setJobDetailsAndUnlock.fcgi`. |
| **Bandejas e Toner** | `deviceInfo.fcgi` | Retorna em tempo real o papel carregado em cada bandeja (`MBT`, `Tray1`, `Tray2`, `Tray3`), % restante de papel e nível % dos 4 toners (CMYK). |

---

## 2. Detalhes Técnicos Críticos da API (Validados na Máquina)

1. **Autenticação sem senha:**
   - `GET /register.fcgi?sessionId=-1&viewId=-1` → retorna `{ sessionId, viewId }`.
   - `POST /sessionLogin.fcgi` com `application/x-www-form-urlencoded` enviando `notauthuser`, `sessionId` e `viewId` no **body** (não na query string).
2. **Lista de Jobs (`jobList.fcgi`):**
   - Containers principais: `268435440` (`Active`), `268435441` (`Hold`), `268435444` (`History`).
   - A resposta vem em `jobLists[0].jobs`.
3. **Ciclo de ID após `jobSubmit.fcgi`:**
   - O upload retorna `{ result: { type: "ok" } }` e cria um `jobId` temporário no formato `10000xxxx` (Pre-RIP). Após salvar/RIPar, o controlador converte para `xxxx` (`jobId - 100000000`).
4. **Trava obrigatória antes de salvar (`jobLock.fcgi`):**
   - Exige `action=lock`, `containerId` e `jobId` antes de chamar `setJobDetailsAndUnlock.fcgi`.
5. **Campos reais de configuração em `printFeatures`:**
   - **Bandeja:** `InputSlot` (`"MBT"`, `"Tray1"`, `"Tray2"`, `"Tray3"`)
   - **Perfil de Papel:** `MainPaperProfileIndex` (número) + `mainPaperProfileName` (string) + `PaperProfileIndex<Bandeja>`
   - **Frente e Verso:** `Duplex` (`"True"` / `"False"`) + `Binding` (`"Left"` borda longa / `"Top"` borda curta)
   - **Finishing Face Up:** `FaceUp` (`"True"` / `"False"`)
   - **Layout e Orientação:** `Layout` (`"None"`, `"Booklet"`, `"NUp"`) + `Orientation` (`"Port"`, `"Land"`)
   - **Cópias e Cor:** `NumCopies` (inteiro) + `ColorMode` (`"Auto"`, `"Color"`, `"Grayscale"`)

---

## 3. Como usar esta pasta (`automation-konica-print-terminal`)

| Arquivo / Pasta | Função |
|---|---|
| `konica-print.bat` | Abre o terminal interativo (arraste 1 PDF, vários PDFs ou uma pasta inteira). |
| `iniciar-hotfolder.bat` | Inicia o monitoramento contínuo da pasta `hotfolder\` (`--watch`), enviando cada novo PDF automaticamente pelo nome. |
| `hotfolder\` | Pasta local vigiada pelo `iniciar-hotfolder.bat` (salve seus PDFs aqui direto do Corel/Illustrator). |
| `receita-exemplo.json` | Modelo de configuração para uso com `--script receita-exemplo.json`. |
| `DIRETRIZES-NOMES.md` | Regras de nomenclatura dos PDFs para reconhecimento automático 100% sem cliques. |
| `README.md` | Guia rápido de instalação, comandos, flags e variáveis de ambiente. |

---

## 4. Ideias de Próximas Evoluções (se quiser expandir depois)

1. **Provisionador de Tamanhos & Favoritos:** Script que lê os tamanhos/papéis da gráfica e cria automaticamente `customSizeCreate.fcgi` e `saveFavoriteJobSettings.fcgi` na Konica.
2. **Agrupamento por Bandeja ("Batch por Mídia"):** Ler todos os jobs da fila `Hold`, agrupar os que usam o mesmo papel/bandeja (ex.: todos os `Coucher 250G` da `MBT`) e disparar em lote via `jobGroupPrintAndUnlock.fcgi`.
3. **Alerta de Bandeja / Toner no Terminal:** Avisar antes de imprimir se o toner estiver abaixo de 15% ou se a bandeja selecionada estiver com papel diferente do pedido no nome do arquivo.
