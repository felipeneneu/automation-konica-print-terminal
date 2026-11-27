import fs from 'node:fs/promises';
import path from 'node:path';
import type { InputTrayInfo, PaperProfileInfo } from './fcgi-client.js';
import { parseJobFileName } from './name-parser.js';
import type { JobConfigChoice } from './presets.js';

export interface FolderPreset {
  folder: string;
  mode: 'auto' | 'fixed';
  tray: string;
  paperProfile?: string | number;
  duplex: '4x4' | '4x0';
  binding?: 'Left' | 'Right' | 'Top';
  copies: number;
  colorMode: 'Auto' | 'Color' | 'Grayscale';
  faceUp: boolean;
  layout: 'None' | 'Booklet' | 'NUp';
  orientation: 'Port' | 'Land';
  print: boolean;
}

export interface PresetsFile {
  user: string;
  folders: FolderPreset[];
}

export interface BootstrappedWorkspace {
  baseDir: string;
  hotfolderDir: string;
  sentDir: string;
  errorDir: string;
  presetsPath: string;
  guidePath: string;
  presets: PresetsFile;
}

export interface ResolvedFolderChoice {
  choice: JobConfigChoice;
  trayMismatchWarning: string | null;
}

export const DEFAULT_PRESETS: PresetsFile = {
  user: 'automation pro',
  folders: [
    {
      folder: '00-MBT-Auto-Hold',
      mode: 'auto',
      tray: 'MBT',
      duplex: '4x0',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    },
    {
      folder: '00-MBT-Auto-Imprimir',
      mode: 'auto',
      tray: 'MBT',
      duplex: '4x0',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: true,
    },
    {
      folder: '01-MBT-Couche250-4x4-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Coucher 250G',
      duplex: '4x4',
      binding: 'Right',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    },
    {
      folder: '02-MBT-Couche250-4x0-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Coucher 250G',
      duplex: '4x0',
      binding: 'Top',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    },
    {
      folder: '03-MBT-Couche300-4x0-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Coucher 300G',
      duplex: '4x0',
      binding: 'Top',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    },
    {
      folder: '04-MBT-Adesivo-4x0-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Adesivo',
      duplex: '4x0',
      binding: 'Top',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    },
  ],
};

export const GUIA_VARIACOES_CONTENT = `# Guia de Variações no Nome do Arquivo — Konica Agent (\`automation pro\`)

Este arquivo é gerado automaticamente pelo \`konica-agent.exe\`.

## 1. Como funciona
- **Pastas fixas** (\`01-MBT-...\`, \`02-MBT-...\`, etc.): já aplicam bandeja (\`MBT\` / Bypass), perfil de papel, \`4x4\`/\`4x0\` e Face Up automaticamente, **sem depender do nome**.
- **Pastas Auto** (\`00-MBT-Auto-Hold\` e \`00-MBT-Auto-Imprimir\`): leem todas as configurações diretamente do nome do PDF.
- **Mesmo em pastas fixas**, você pode usar tags no nome para sobrescrever **cópias**, **imprimir direto (\`[PRINT]\`)**, **giro**, **cor**, **layout** ou **orientação**.

---

## 2. Tags aceitas no nome do arquivo

| O que configura | Tags aceitas (maiúscula/minúscula tanto faz) | Exemplo |
|---|---|---|
| **Cópias** | \`10x\`, \`x10\`, \`50copias\`, \`25cp\` *(ignora \`100un\` e \`10x15\`)* | \`31679 - Cartao - 25x.pdf\` |
| **Imprimir direto** | \`[PRINT]\`, \`[IMPRIMIR]\`, \`--print\` | \`31679 - Flyer - [PRINT].pdf\` |
| **Segurar em Hold** | \`[HOLD]\`, \`--hold\` | \`31679 - Flyer - [HOLD].pdf\` |
| **Frente e Verso** | \`4x4\`, \`duplex\`, \`frente e verso\`, \`f/v\` | \`31679 - Couche 250g - 4x4.pdf\` |
| **Só Frente** | \`4x0\`, \`1x0\`, \`simplex\`, \`so frente\` | \`31679 - Flyer - 4x0.pdf\` |
| **Giro (Binding)** | \`borda curta\`, \`top\` (padrão \`4x0\`) \| \`borda direita\`, \`right\` (padrão \`4x4\`) \| \`borda longa\`, \`left\` | \`31679 - 4x4 - borda curta.pdf\` |
| **Cor** | \`pb\`, \`p&b\`, \`mono\`, \`grayscale\` \| \`cor\`, \`color\` | \`31679 - Contrato - pb.pdf\` |
| **Face Up / Down** | \`faceup\` \| \`facedown\` | \`31679 - Cartaz - facedown.pdf\` |
| **Layout** | \`booklet\`, \`livreto\` \| \`nup\` | \`31679 - Revista - booklet.pdf\` |
| **Orientação** | \`paisagem\`, \`land\` \| \`retrato\`, \`port\` | \`31679 - Banner - paisagem.pdf\` |
| **Papel / Gramatura** | \`couche 250g\`, \`300g\`, \`adesivo\`, \`vinil\`, \`pvc\`, \`sulfite 90g\` | \`31801 - Etiqueta - Adesivo.pdf\` |

---

## 3. Aviso sobre papel na Bypass (\`MBT\`)
Se a \`MBT\` estiver vazia ou com outro papel carregado, o agente **não bloqueia** o envio: ele mostra um aviso no terminal e envia mesmo assim, para a Konica pedir o papel na tela quando você for rodar.
`;

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function findProfileByPreset(
  paperProfile: string | number | undefined,
  profiles: PaperProfileInfo[],
): PaperProfileInfo | null {
  if (paperProfile === undefined) return null;
  if (typeof paperProfile === 'number') {
    return profiles.find((p) => p.MainPaperProfileIndex === paperProfile) ?? null;
  }
  const target = normalizeText(paperProfile);
  return (
    profiles.find((p) => normalizeText(p.MainPaperProfileName) === target) ??
    profiles.find((p) => normalizeText(p.MainPaperProfileName).includes(target)) ??
    null
  );
}

/**
 * Garante que presets.json, GUIA-VARIACOES.md e toda a estrutura de hotfolder existam.
 */
export async function bootstrapWorkspace(baseDir: string): Promise<BootstrappedWorkspace> {
  const hotfolderDir = path.join(baseDir, 'hotfolder');
  const sentDir = path.join(hotfolderDir, '_enviados');
  const errorDir = path.join(hotfolderDir, '_erro');
  const presetsPath = path.join(baseDir, 'presets.json');
  const guidePath = path.join(baseDir, 'GUIA-VARIACOES.md');

  await fs.mkdir(sentDir, { recursive: true });
  await fs.mkdir(errorDir, { recursive: true });

  let presets: PresetsFile;
  try {
    const raw = await fs.readFile(presetsPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PresetsFile>;
    presets = {
      user: parsed.user || DEFAULT_PRESETS.user,
      folders: Array.isArray(parsed.folders) && parsed.folders.length > 0
        ? parsed.folders
        : DEFAULT_PRESETS.folders,
    };
  } catch {
    presets = structuredClone(DEFAULT_PRESETS);
    await fs.writeFile(presetsPath, JSON.stringify(presets, null, 2), 'utf8');
  }

  for (const folder of presets.folders) {
    await fs.mkdir(path.join(hotfolderDir, folder.folder), { recursive: true });
  }

  await fs.writeFile(guidePath, GUIA_VARIACOES_CONTENT, 'utf8');

  return {
    baseDir,
    hotfolderDir,
    sentDir,
    errorDir,
    presetsPath,
    guidePath,
    presets,
  };
}

/**
 * Resolve a configuração final do job combinando o preset da pasta com tags explícitas no nome.
 */
export function resolveFolderJobChoice(
  filePathOrName: string,
  preset: FolderPreset,
  trays: InputTrayInfo[],
  profiles: PaperProfileInfo[],
): ResolvedFolderChoice {
  const hints = parseJobFileName(filePathOrName, profiles, trays);

  const tray =
    trays.find((t) => t.trayId.toLowerCase() === preset.tray.toLowerCase()) ??
    (preset.mode === 'auto' ? hints.matchedTray : null) ??
    trays.find((t) => t.trayId === 'MBT') ??
    trays[0] ??
    null;

  const profile =
    preset.mode === 'fixed'
      ? (findProfileByPreset(preset.paperProfile, profiles) ?? hints.matchedProfile)
      : (hints.matchedProfile ?? findProfileByPreset(preset.paperProfile, profiles));

  const duplex =
    preset.mode === 'auto' ? (hints.duplex ?? preset.duplex) : preset.duplex;

  const defaultBinding: 'Left' | 'Right' | 'Top' = duplex === '4x4' ? 'Right' : 'Top';

  const choice: JobConfigChoice = {
    tray,
    profile,
    duplex,
    binding:
      hints.binding ??
      (preset.mode === 'auto' ? defaultBinding : (preset.binding ?? defaultBinding)),
    copies: hints.copies ?? preset.copies ?? 1,
    colorMode: hints.colorMode ?? preset.colorMode,
    faceUp: hints.faceUp ?? preset.faceUp,
    layout: hints.layout ?? preset.layout,
    orientation: hints.orientation ?? preset.orientation,
    printNow: hints.printOverride ?? preset.print,
  };

  let trayMismatchWarning: string | null = null;
  if (tray && profile && tray.MainPaperProfileIndex !== profile.MainPaperProfileIndex) {
    const loadedName = tray.MainPaperProfileName || `${tray.MediaTypeAuto} ${tray.MediaWeightAuto}`;
    trayMismatchWarning = `${tray.trayId} está com "${loadedName}", job pede "${profile.MainPaperProfileName}" (enviando mesmo assim)`;
  }

  return { choice, trayMismatchWarning };
}
