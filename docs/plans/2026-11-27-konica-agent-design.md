# Design: Konica Agent `.exe` — Automação Multi-Hotfolder para Chão de Fábrica

**Data:** 2026-11-27  
**Projeto:** `automation-konica-print-terminal`  
**Status:** Aprovado pelo usuário

---

## 1. Objetivo e Problema Resolvido

Eliminar o gargalo operacional de configurar manualmente cada PDF (bandeja, perfil de papel, frente/verso, cópias, acabamento) tanto no `printmanager.html` quanto no terminal interativo atual.

O novo `konica-agent.exe` transforma o projeto em um **executável único portátil para Windows** que:
- Abre e fecha quando o operador quiser (sem depender de Node/npm instalado nos 2 PCs).
- **Inicia o monitoramento imediatamente** ao abrir.
- **Cria automaticamente** toda a estrutura de pastas, `presets.json` e `GUIA-VARIACOES.md`.
- Identifica todos os envios com o usuário **`automation pro`** na Konica Minolta AccurioPrint C4065.
- Foca no MVP na bandeja **Bypass (`MBT`)** com todas as configurações disponíveis, suportando envio para **`Hold`** e **impressão direta (`Print`)**.
- **Nunca bloqueia** o envio por divergência ou falta de papel na `MBT` (apenas exibe aviso informativo no terminal, pois a própria Konica solicita o papel na tela quando necessário).

---

## 2. Arquitetura e Empacotamento

- **Base:** TypeScript/Node em `automation-konica-print-terminal/src/`, reaproveitando `KonicaFcgiClient` (`src/fcgi-client.ts`), `buildConfiguredJobData` (`src/presets.ts`) e `parseJobFileName` (`src/name-parser.ts`).
- **Build `.exe`:** Bundle via `esbuild` (CJS/single-file) + empacotamento em executável Windows (`konica-agent.exe`) via `bun build --compile` ou Node SEA / `@yao-pkg/pkg` (a ser validado no ambiente no plano de implementação).
- **Diretório de trabalho:** Sempre relativo ao diretório do executável (`path.dirname(process.execPath)` quando empacotado, ou `process.cwd()` em modo dev).

---

## 3. Estrutura Auto-Gerada pelo `.exe`

Na inicialização, `bootstrapWorkspace()` garante a existência de:

```text
<app-dir>/
├── konica-agent.exe
├── presets.json              # Receitas editáveis de cada subpasta
├── GUIA-VARIACOES.md         # Guia rápido de tags aceitas no nome do PDF
└── hotfolder/
    ├── 00-MBT-Auto-Hold/             # Tudo inferido pelo nome → Hold
    ├── 00-MBT-Auto-Imprimir/         # Tudo inferido pelo nome → Imprimir direto
    ├── 01-MBT-Couche250-4x4-Hold/    # MBT + Couchê 250g + 4x4 + FaceUp → Hold
    ├── 02-MBT-Couche250-4x0-Hold/    # MBT + Couchê 250g + 4x0 + FaceUp → Hold
    ├── 03-MBT-Couche300-4x0-Hold/    # MBT + Couchê 300g + 4x0 + FaceUp → Hold
    ├── 04-MBT-Adesivo-4x0-Hold/      # MBT + Adesivo + 4x0 + FaceUp → Hold
    ├── _enviados/                    # PDFs processados com sucesso (YYYY-MM-DD/)
    └── _erro/                        # PDFs que falharam + <arquivo>.erro.txt
```

### Schema de `presets.json`
Cada entrada mapeia o nome da subpasta para uma receita `MBT` completa:
- `folder`: nome da subpasta dentro de `hotfolder/`
- `mode`: `'auto'` (lê perfil/duplex do nome) | `'fixed'` (aplica receita fixa, permitindo override de cópias/ação pelo nome)
- `tray`: `'MBT'` (padrão MVP)
- `paperProfile`: nome ou índice (ex.: `'Coucher 250G'`, `'Adesivo'`)
- `duplex`: `'4x4'` | `'4x0'`
- `binding`: `'Left'` | `'Top'`
- `copies`: `1`
- `colorMode`: `'Auto'` | `'Color'` | `'Grayscale'`
- `faceUp`: `true` | `false`
- `layout`: `'None'` | `'Booklet'` | `'NUp'`
- `orientation`: `'Port'` | `'Land'`
- `print`: `false` (`Hold`) | `true` (Imprimir direto)

---

## 4. Parser de Variações no Nome (`name-parser.ts`)

Extensão do parser atual para suportar todas as variações em `GUIA-VARIACOES.md`:
- **Cópias:** `\b(\d+)\s*(?:x|copias?|cp)\b` ou `\bx\s*(\d+)\b` (ignora `un`/`unid` para não confundir unidades na folha com cópias).
- **Ação imediata:** `[PRINT]`, `[IMPRIMIR]`, `--print` → `printNow = true`; `[HOLD]` → `printNow = false`.
- **Lados & Giro:** `4x4` / `duplex` / `f/v` → `4x4`; `4x0` / `simplex` → `4x0`; `top` / `borda curta` → `Binding = 'Top'`.
- **Cor:** `pb`, `p&b`, `mono`, `grayscale` → `Grayscale`; `cor`, `color` → `Color`.
- **Acabamento & Layout:** `faceup` / `facedown`; `booklet` / `livreto`; `nup`; `paisagem` / `land` / `retrato` / `port`.
- **Mídia & Gramatura:** mantém e expande matching contra `paperProfileList.fcgi`.

---

## 5. Fluxo de Execução, Concorrência (2 PCs) e Painel Vivo

1. **Usuário padrão:** `KONICA_USER || 'automation pro'`.
2. **Detecção segura:** `fs.watch` + polling fallback a cada `1000ms` + verificação de estabilidade de tamanho (2 leituras iguais com intervalo de `400ms`) para garantir que o Corel/Illustrator terminou de gravar o PDF.
3. **Lock atômico para 2 PCs:** Antes de enviar, renomeia `<arquivo>.pdf` para `<arquivo>.pdf.processing`. Se falhar por `ENOENT`, outro PC já pegou e ignora silenciosamente.
4. **Envio sem bloqueio:** Se o perfil da `MBT` não bater com o pedido, loga `⚠ Aviso: MBT está com X, job pede Y (enviando mesmo assim)` e envia normalmente.
5. **Pós-envio:**
   - Sucesso: move para `hotfolder/_enviados/YYYY-MM-DD/<arquivo>.pdf`.
   - Erro: move para `hotfolder/_erro/<arquivo>.pdf` e escreve `hotfolder/_erro/<arquivo>.erro.txt`.
6. **Painel Terminal Vivo:**
   - Cabeçalho com status da conexão, usuário (`automation pro`), papel/nível da `MBT` e toners CMYK.
   - Lista de pastas monitoradas e log em tempo real dos últimos envios.
   - Atalhos de teclado (`raw mode` quando TTY):
     - `[P]` Imprimir em lote todos os jobs do usuário `automation pro` parados em `Hold` (`jobGroupPrintAndUnlock.fcgi`).
     - `[R]` Atualizar status da Konica.
     - `[Q]` Encerrar com segurança.
