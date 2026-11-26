# Konica Print Terminal (`automation-konica-print-terminal`)

Terminal interativo e automação em **TypeScript / Node.js** para enviar PDFs direto para a **KONICA MINOLTA AccurioPrint C4065** (`PrintManager .fcgi`), já configurando bandeja, perfil de papel, frente e verso (`4x0` / `4x4`), *Finishing Face Up*, layout, orientação e cópias.

---

## Pré-requisitos

- **Node.js 20+** (testado no Node 24)
- Acesso de rede à Konica (`http://192.168.234.68:30083`)
- Instalar dependências (apenas na primeira vez):
  ```powershell
  npm install
  ```

---

## Formas de uso

### 1. Dois cliques no `konica-print.bat` (Modo Interativo / Drag & Drop)
1. Dê **dois cliques** em `konica-print.bat` (ou arraste PDFs / uma pasta direto em cima do ícone `.bat`).
2. O terminal conecta na Konica e mostra as **bandejas carregadas em tempo real** (`MBT`, `Tray1`, `Tray2`, `Tray3`).
3. Arraste **1 PDF**, **vários PDFs de uma vez** ou **uma pasta inteira** para dentro do terminal e aperte `Enter`:
   - Ele lê o nome do arquivo (ex.: `31679 - Couche 250g - 4x4.pdf`) e sugere **bandeja, perfil de papel e lados**.
   - Responda **`S` / `Enter`** para aceitar ou **`n`** para escolher manualmente:
     - Bandeja (`1..4`)
     - Perfil de papel (`Coucher 250G`, `Coucher 300G`, `Adesivo`, etc.)
     - Frente e verso (`4x4`) e lado de giro (`borda longa` ou `borda curta/topo`)
     - Colorido vs Preto e Branco
     - Finishing **Face Up** (`[S/n]`)
     - **Layout** (`Normal`, `Booklet`, `N-Up`) e **Orientação** (`Retrato`, `Paisagem`)
     - Quantidade de cópias e se deseja **Imprimir agora** (`s`) ou deixar no **Hold** (`N`)

### 2. Monitoramento Contínuo de Pasta (`--watch` e `iniciar-hotfolder.bat`)
Já existe uma pasta `hotfolder\` pronta dentro deste projeto. Basta dar **dois cliques** em `iniciar-hotfolder.bat` e qualquer PDF salvo dentro de `hotfolder\` será enviado e configurado automaticamente segundo as regras de [DIRETRIZES-NOMES.md](DIRETRIZES-NOMES.md).

Ou inicie manualmente para qualquer outra pasta:
```powershell
# Monitora a pasta e configura cada novo PDF automaticamente pelo nome:
npx tsx src/index.ts "C:\caminho\pasta" --watch

# Monitora a pasta aplicando uma receita fixa (--script):
npx tsx src/index.ts "C:\caminho\pasta" --watch --script receita-exemplo.json
```
- Verifica novos PDFs a cada **2 segundos** e aguarda o arquivo terminar de ser gravado antes de enviar.
- Pressione `Ctrl+C` para encerrar.

### 3. Modo Script / Flags (`--script`, `--auto`)
```powershell
# Usando arquivo de receita JSON
npx tsx src/index.ts "C:\arte.pdf" --script receita-exemplo.json

# Inferência automática pelo nome do arquivo e impressão imediata
npx tsx src/index.ts "C:\31679 - Couche 250g - 4x4.pdf" --auto --print
```

#### Campos do JSON (`--script`)
| Campo | Valores | Descrição |
|---|---|---|
| `user` | `"GraficaOS"` | Nome de usuário no PrintManager |
| `tray` | `"MBT"`, `"Tray1"`, `"Tray2"`, `"Tray3"` | Bandeja de entrada |
| `paperProfile` | `"Coucher 250G"` ou índice numérico | Perfil de papel cadastrado na Konica |
| `duplex` | `"4x0"` ou `"4x4"` | Só frente ou frente e verso |
| `binding` | `"Left"` ou `"Top"` | Borda longa (`Left`) ou borda curta (`Top`) |
| `copies` | `1` | Quantidade de cópias |
| `colorMode` | `"Auto"`, `"Color"`, `"Grayscale"` | Modo de cor |
| `faceUp` | `true` / `false` | Finishing Face Up |
| `layout` | `"None"`, `"Booklet"`, `"NUp"` | Layout de imposição |
| `orientation` | `"Port"` / `"Land"` | Retrato / Paisagem |
| `print` | `true` / `false` | `true` imprime na hora; `false` envia para `Hold` |

---

## Variáveis de ambiente (opcional)
Copie `.env.example` para `.env` se quiser mudar o IP ou usuário padrão:
- `KONICA_URL` (padrão: `http://192.168.234.68:30083`)
- `KONICA_USER` (padrão: `GraficaOS`)
- `KONICA_TIMEOUT_MS` (padrão: `15000`)

## Testes
```powershell
npm run typecheck
npm test
```
