# Konica Agent `.exe` Implementation Plan

> **For Antigravity:** REQUIRED WORKFLOW: Use `.agent/workflows/execute-plan.md` to execute this plan in single-flow mode.

**Goal:** Transformar `automation-konica-print-terminal` em um executável único (`konica-agent.exe`) que inicia o monitoramento multi-hotfolder imediatamente ao abrir, cria pastas/presets/guia automaticamente, usa o usuário `automation pro` e suporta `Hold` e impressão direta focada na bandeja `MBT` (Bypass).

**Architecture:** Manter `KonicaFcgiClient` (`src/fcgi-client.ts`) intacto; expandir `src/name-parser.ts` para todas as variações de nome; criar `src/workspace.ts` para auto-provisionamento de `presets.json`, `GUIA-VARIACOES.md` e subpastas `hotfolder/`; criar `src/agent.ts` para o loop multi-hotfolder com lock atômico `.processing` e painel vivo no terminal; e empacotar tudo com `esbuild` + Node 24 Single Executable Application (`konica-agent.exe`).

**Tech Stack:** TypeScript, Node.js 24 (SEA), `esbuild`, `vitest`.

---

### Task 1: Expandir `name-parser.ts` com cópias, ação, giro, cor, acabamento e layout

**Files:**
- Modify: `src/name-parser.ts`
- Test: `tests/name-parser.test.ts`

**Step 1: Write the failing tests**
Adicionar testes em `tests/name-parser.test.ts` cobrindo:
- Cópias: `10x`, `x10`, `50copias`, `25cp` → `copies` correto; `100un` → `copies: null` (não confundir unidades na folha com cópias).
- Ação: `[PRINT]`, `[IMPRIMIR]`, `--print` → `printOverride: true`; `[HOLD]` → `printOverride: false`.
- Giro: `borda curta`, `top` → `binding: 'Top'`.
- Cor: `pb`, `p&b`, `grayscale`, `mono` → `colorMode: 'Grayscale'`.
- Acabamento/Layout/Orientação: `facedown` → `faceUp: false`; `booklet` / `livreto` → `layout: 'Booklet'`; `paisagem` / `land` → `orientation: 'Land'`.

**Step 2: Run test to verify it fails**
Run: `npm test`
Expected: FAIL (novos campos ainda não existem em `ParsedJobHints`).

**Step 3: Implement minimal changes in `src/name-parser.ts`**
Adicionar a `ParsedJobHints`:
- `copies: number | null`
- `printOverride: boolean | null`
- `binding: 'Left' | 'Top' | null`
- `colorMode: 'Auto' | 'Color' | 'Grayscale' | null`
- `faceUp: boolean | null`
- `layout: 'None' | 'Booklet' | 'NUp' | null`
- `orientation: 'Port' | 'Land' | null`

**Step 4: Run test to verify it passes**
Run: `npm test && npm run typecheck`
Expected: PASS com 0 erros de tipo.

**Step 5: Commit**
```powershell
git add src/name-parser.ts tests/name-parser.test.ts
git commit -m "feat: expand name-parser with copies, print override, binding, color, layout"
```

---

### Task 2: Auto-provisionamento de Workspace (`src/workspace.ts`)

**Files:**
- Create: `src/workspace.ts`
- Test: `tests/workspace.test.ts`

**Step 1: Write the failing test**
Testar `bootstrapWorkspace(baseDir)` em diretório temporário verificando:
- Criação de `presets.json`, `GUIA-VARIACOES.md`, `hotfolder/_enviados`, `hotfolder/_erro`, e das 6 subpastas padrão (`00-MBT-Auto-Hold`, `00-MBT-Auto-Imprimir`, `01-MBT-Couche250-4x4-Hold`, `02-MBT-Couche250-4x0-Hold`, `03-MBT-Couche300-4x0-Hold`, `04-MBT-Adesivo-4x0-Hold`).
- Não sobrescrever `presets.json` se já existir (preserva customizações do operador).
- Resolver `resolveJobChoiceForFolder()` combinando preset da pasta + overrides explícitos do nome do arquivo.

**Step 2: Run test to verify it fails**
Run: `npm test`
Expected: FAIL (`src/workspace.ts` not found).

**Step 3: Implement `src/workspace.ts`**
Implementar:
- `FolderPreset` e `PresetsFile` interfaces (`user`, `folders[]`).
- `DEFAULT_PRESETS` com `user: 'automation pro'` e as 6 pastas `MBT`.
- `GUIA_VARIACOES_CONTENT` em PT-BR com exemplos prontos.
- `bootstrapWorkspace(baseDir: string)` e `resolveFolderJobChoice(...)`.

**Step 4: Run test to verify it passes**
Run: `npm test && npm run typecheck`
Expected: PASS.

**Step 5: Commit**
```powershell
git add src/workspace.ts tests/workspace.test.ts
git commit -m "feat: add workspace bootstrapper with auto folders, presets.json and variations guide"
```

---

### Task 3: Agente Multi-Hotfolder + Painel Vivo + Usuário `automation pro` (`src/agent.ts` e `src/index.ts`)

**Files:**
- Create: `src/agent.ts`
- Modify: `src/index.ts`

**Step 1: Implementar `src/agent.ts`**
- `runAgentMode(baseDir: string)`:
  - Chama `bootstrapWorkspace(baseDir)`.
  - Conecta em `KonicaFcgiClient` com `user = presets.user || process.env.KONICA_USER || 'automation pro'`.
  - Inicia `fs.watch` em cada pasta monitorada + varredura periódica a cada `1000ms`.
  - Verifica estabilidade de tamanho (2 `stat()` iguais com `400ms` de intervalo).
  - Faz lock atômico renomeando `arquivo.pdf` → `arquivo.pdf.processing` (seguro para 2 PCs).
  - Resolve `JobConfigChoice` pela pasta + overrides do nome; se o papel da `MBT` divergir, exibe aviso informativo **sem bloquear** o envio.
  - Envia via `submitAndConfigureJob`; move para `hotfolder/_enviados/YYYY-MM-DD/` em sucesso ou `hotfolder/_erro/` (+ `.erro.txt`) em falha.
  - Renderiza painel vivo no terminal com status da `MBT`, toners CMYK, pastas ativas, últimas 10 linhas de log e atalhos `[P]` (imprimir lote em `Hold` de `automation pro`), `[R]` (atualizar), `[Q]` (sair).

**Step 2: Atualizar `src/index.ts`**
- Alterar usuário padrão de `'GraficaOS'` para `'automation pro'`.
- Quando executado sem argumentos (duplo clique no `.exe`) ou com `--agent`, chamar `runAgentMode(getAppBaseDir())`.
- Manter flags CLI (`--script`, `--auto`, `--watch`, `--print`) funcionando normalmente.

**Step 3: Verificar typecheck e testes**
Run: `npm run typecheck && npm test`
Expected: PASS.

**Step 4: Commit**
```powershell
git add src/agent.ts src/index.ts
git commit -m "feat: add multi-hotfolder agent mode with live dashboard and automation pro user"
```

---

### Task 4: Build do `.exe` Único (`esbuild` + Node 24 SEA)

**Files:**
- Modify: `package.json`
- Create: `scripts/build-exe.mjs`

**Step 1: Instalar `esbuild` e `postject` como devDependencies**
Run: `npm install -D esbuild postject`

**Step 2: Criar `scripts/build-exe.mjs`**
- Bundlar `src/index.ts` para `dist/bundle.cjs` (`platform: 'node'`, `format: 'cjs'`).
- Gerar `dist/sea-config.json` e `dist/sea-prep.blob` via `node --experimental-sea-config`.
- Copiar `process.execPath` para `dist/konica-agent.exe`, remover assinatura se houver (`signtool` opcional/ignorado se ausente) e injetar blob com `postject` (`NODE_SEA_BLOB`, sentinel `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`).

**Step 3: Testar o `.exe` gerado**
Run: `npm run build:exe`
Verificar que `dist/konica-agent.exe` é gerado e ao rodar em pasta isolada cria `presets.json`, `GUIA-VARIACOES.md` e `hotfolder/`.

**Step 4: Commit**
```powershell
git add package.json package-lock.json scripts/build-exe.mjs
git commit -m "build: add Node SEA script to compile konica-agent.exe"
```
