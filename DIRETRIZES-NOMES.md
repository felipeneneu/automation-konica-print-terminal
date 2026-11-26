# Diretrizes de Nomenclatura de Arquivos para Automação (Konica C4065)

Para que o terminal (`konica-print.bat` / `iniciar-hotfolder.bat`) reconheça **automaticamente** o papel, a bandeja e frente/verso sem precisar de configuração manual, siga o padrão abaixo ao exportar os PDFs.

---

## Formato Recomendado

```text
<OS> - <Cliente/Serviço> - <Mídia e Gramatura> - <Lados> - <Formato/Obs>.pdf
```

### Exemplos prontos (100% compatíveis)
- `31679 - Jaqueline - Couche 250g - 4x4 - 330x480mm.pdf`
- `31764 - Monike Luize - Flyer - 4x0 - couche 250g - 330x480.pdf`
- `31763 - Natalia - Cartaz - 300g - 4x0.pdf`
- `31801 - Loja Centro - Etiqueta - Adesivo - 4x0 - 330x480.pdf`
- `31805 - Contrato - Sulfite 90g - 4x4 - A4.pdf`

---

## O que o Parser Reconhece

### 1. Lados (Frente / Verso)
| Palavras aceitas no nome | Resultado na Konica |
|---|---|
| `4x4`, `duplex`, `frente e verso`, `f/v` | **Frente e Verso** (`Duplex = True`) |
| `4x0`, `1x0`, `simplex`, `so frente` | **Só Frente** (`Duplex = False`) |
| *(nenhum informado)* | Padrão seguro: `4x0` (Só Frente) |

### 2. Mídia e Gramatura (casamento com `paperProfileList`)
O parser procura a **gramatura** e o **tipo de mídia** (ignora acentos e maiúsculas/minúsculas):

- **Gramaturas reconhecidas:** `75g`, `90g`, `115g`, `120g`, `150g`, `170g`, `180g`, `210g`, `240g`, `250g`, `300g`, `350g` (aceita `250g`, `250 g`, `250gr`, `250gms` ou `couche 250`).
- **Tipos de mídia reconhecidos:**
  - `couche` / `coucher`
  - `adesivo`
  - `vinil`
  - `pvc`
  - `sulfite` / `offset`

> **Dica:** Sempre que possível, coloque **mídia + gramatura** juntos (ex.: `Couche 250g`, `Couche 150g`, `Adesivo`). Se colocar só `300g`, ele também casa com `Coucher 300G`, mas com a mídia explícita o acerto é garantido.

### 3. Formato de Folha (Fallback de Bandeja)
| Token no nome | Formato buscado nas bandejas |
|---|---|
| `330x480`, `33x48`, `sra3` | Bandeja carregada com `330x480mm` |
| `a3` | Bandeja carregada com `A3` |
| `a4` | Bandeja carregada com `A4` |

> Se o perfil de papel encontrado (ex.: `Coucher 250G`) já estiver carregado em uma bandeja (ex.: `MBT`), essa bandeja tem prioridade automática.

---

## Cuidados Importantes (O que evitar)

1. **Não misture duas gramaturas no mesmo nome** (ex.: `capa 300g miolo 150g`), pois o parser pega a primeira gramatura encontrada (`300g`). Para capa e miolo diferentes, exporte em **2 PDFs separados** (`...- Capa 300g - 4x0.pdf` e `...- Miolo 150g - 4x4.pdf`).
2. **Não use `4x4` se o arquivo for só frente** — mesmo em PDFs de 1 página, se estiver escrito `4x4` o parser marcará `Duplex = True`.
3. **`4un`, `10un`, `100un`** no nome **não** altera a quantidade de cópias (é tratado apenas como informação de unidades na folha imposta; cópias padrão = `1`).
4. **Mantenha um único padrão de separador** (` - ` com espaços) para facilitar a leitura visual na fila `Hold` da Konica.
