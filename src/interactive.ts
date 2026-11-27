import fs from 'node:fs/promises';
import path from 'node:path';
import type readline from 'node:readline/promises';
import type { InputTrayInfo, PaperProfileInfo } from './fcgi-client.js';
import { parseJobFileName } from './name-parser.js';
import type { JobConfigChoice } from './presets.js';

/**
 * Separa múltiplos caminhos arrastados para o terminal (com ou sem aspas, inclusive PowerShell `& '...'`).
 */
export function parseDroppedPaths(rawLine: string): string[] {
  const cleaned = rawLine.trim().replace(/^&\s+/, '');
  if (!cleaned) return [];

  const paths: string[] = [];
  const regex = /"([^"]+)"|'([^']+)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const p = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (p) paths.push(p);
  }
  return paths;
}

/**
 * Expande arquivos e pastas para uma lista ordenada de caminhos `.pdf` existentes.
 */
export async function resolvePdfFiles(rawPaths: string[]): Promise<string[]> {
  const pdfs: string[] = [];
  for (const p of rawPaths) {
    try {
      const stat = await fs.stat(p);
      if (stat.isDirectory()) {
        const entries = await fs.readdir(p, { withFileTypes: true });
        const dirPdfs = entries
          .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
          .map((e) => path.join(p, e.name))
          .sort((a, b) => a.localeCompare(b));
        pdfs.push(...dirPdfs);
      } else if (stat.isFile() && p.toLowerCase().endsWith('.pdf')) {
        pdfs.push(p);
      } else {
        console.log(`  [ignorado] Não é PDF: ${p}`);
      }
    } catch {
      console.log(`  [erro] Caminho não encontrado: ${p}`);
    }
  }
  return [...new Set(pdfs)];
}

export function formatTrayLabel(t: InputTrayInfo): string {
  const size =
    t.TargetPaperSize === 'Custom'
      ? `${Math.round(t.CustomTargetPaperSizeWidth / 1000)}x${Math.round(t.CustomTargetPaperSizeHeight / 1000)}mm`
      : t.TargetPaperSize;
  const profile = t.MainPaperProfileName || `${t.MediaTypeAuto} ${t.MediaWeightAuto}`;
  return `${t.trayId.padEnd(6)} | ${profile.padEnd(20)} | ${size.padEnd(11)} | ${t.paperAmount}%`;
}

export async function askYesNo(
  rl: readline.Interface,
  question: string,
  defaultYes: boolean,
): Promise<boolean> {
  const hint = defaultYes ? '[S/n]' : '[s/N]';
  const ans = (await rl.question(`${question} ${hint}: `)).trim().toLowerCase();
  if (!ans) return defaultYes;
  return ans === 's' || ans === 'sim' || ans === 'y' || ans === 'yes';
}

export async function askTrayChoice(
  rl: readline.Interface,
  trays: InputTrayInfo[],
  suggested: InputTrayInfo | null,
): Promise<InputTrayInfo | null> {
  console.log('\nEscolha a bandeja:');
  trays.forEach((t, idx) => {
    const mark = suggested?.trayId === t.trayId ? ' (sugerida)' : '';
    console.log(`  [${idx + 1}] ${formatTrayLabel(t)}${mark}`);
  });
  const defaultIdx = suggested ? trays.findIndex((t) => t.trayId === suggested.trayId) + 1 : 1;
  const ans = (await rl.question(`Número da bandeja [${defaultIdx}]: `)).trim();
  const chosen = ans ? Number(ans) : defaultIdx;
  if (Number.isInteger(chosen) && chosen >= 1 && chosen <= trays.length) {
    return trays[chosen - 1];
  }
  return suggested ?? trays[0] ?? null;
}

export async function askProfileChoice(
  rl: readline.Interface,
  profiles: PaperProfileInfo[],
  suggested: PaperProfileInfo | null,
): Promise<PaperProfileInfo | null> {
  console.log('\nEscolha o perfil de papel:');
  profiles.forEach((p, idx) => {
    const mark = suggested?.MainPaperProfileIndex === p.MainPaperProfileIndex ? ' (sugerido)' : '';
    console.log(`  [${idx + 1}] ${p.MainPaperProfileName}${mark}`);
  });
  const defaultIdx = suggested
    ? profiles.findIndex((p) => p.MainPaperProfileIndex === suggested.MainPaperProfileIndex) + 1
    : 1;
  const ans = (await rl.question(`Número do perfil [${defaultIdx}]: `)).trim();
  const chosen = ans ? Number(ans) : defaultIdx;
  if (Number.isInteger(chosen) && chosen >= 1 && chosen <= profiles.length) {
    return profiles[chosen - 1];
  }
  return suggested ?? profiles[0] ?? null;
}

export async function buildChoiceInteractively(
  rl: readline.Interface,
  filePath: string,
  trays: InputTrayInfo[],
  profiles: PaperProfileInfo[],
): Promise<JobConfigChoice> {
  const hints = parseJobFileName(filePath, profiles, trays);
  const mbtTray = trays.find((t) => t.trayId === 'MBT') ?? trays[0] ?? null;
  const defaultTray = hints.matchedTray ?? mbtTray;
  const defaultProfile =
    hints.matchedProfile ??
    profiles.find((p) => p.MainPaperProfileIndex === defaultTray?.MainPaperProfileIndex) ??
    profiles[0] ??
    null;
  const defaultDuplex = hints.duplex ?? '4x0';
  const defaultBinding: 'Left' | 'Right' | 'Top' =
    hints.binding ?? (defaultDuplex === '4x4' ? 'Right' : 'Top');

  console.log(`\nArquivo: ${hints.fileName}`);
  console.log(
    `Sugestão: Bandeja=${defaultTray?.trayId ?? '?'} | Papel="${defaultProfile?.MainPaperProfileName ?? '?'}" | Lados=${defaultDuplex} (${defaultBinding})`,
  );

  if (hints.matchedProfile && !hints.matchedTray) {
    console.log(
      `[AVISO] Papel "${hints.matchedProfile.MainPaperProfileName}" não está carregado em nenhuma bandeja agora.`,
    );
  }

  const acceptSuggested = hints.matchedProfile
    ? await askYesNo(rl, 'Aceitar bandeja, papel e lados sugeridos?', true)
    : false;

  let tray: InputTrayInfo | null = defaultTray;
  let profile: PaperProfileInfo | null = defaultProfile;
  let duplex: '4x4' | '4x0' = defaultDuplex;
  let binding: 'Left' | 'Right' | 'Top' = defaultBinding;
  let colorMode: 'Auto' | 'Color' | 'Grayscale' = hints.colorMode ?? 'Auto';
  let faceUp = hints.faceUp ?? true;
  let layout: 'None' | 'Booklet' | 'NUp' = hints.layout ?? 'None';
  let orientation: 'Port' | 'Land' = hints.orientation ?? 'Port';

  if (!acceptSuggested) {
    tray = await askTrayChoice(rl, trays, defaultTray);
    const trayProf =
      profiles.find((p) => p.MainPaperProfileIndex === tray?.MainPaperProfileIndex) ?? defaultProfile;
    profile = await askProfileChoice(rl, profiles, trayProf);
    const isDuplex = await askYesNo(rl, 'Imprimir frente e verso (4x4)?', defaultDuplex === '4x4');
    duplex = isDuplex ? '4x4' : '4x0';
    if (isDuplex) {
      const rightBind = await askYesNo(rl, 'Virar pela borda direita (Right Bind)? (Não = Top)', true);
      binding = rightBind ? 'Right' : 'Top';
    } else {
      binding = 'Top';
    }
    const isColor = await askYesNo(rl, 'Impressão colorida?', colorMode !== 'Grayscale');
    colorMode = isColor ? 'Auto' : 'Grayscale';

    faceUp = await askYesNo(rl, 'Finishing Face Up (face para cima)?', faceUp);

    const layoutAns = (
      await rl.question('Layout ([1] Normal / [2] Booklet / [3] N-Up) [1]: ')
    ).trim();
    if (layoutAns === '2') layout = 'Booklet';
    else if (layoutAns === '3') layout = 'NUp';

    const orientAns = (
      await rl.question('Orientação ([1] Retrato / [2] Paisagem) [1]: ')
    ).trim();
    if (orientAns === '2') orientation = 'Land';
  } else {
    faceUp = await askYesNo(rl, 'Finishing Face Up (face para cima)?', faceUp);
  }

  const defaultCopies = hints.copies ?? 1;
  const copiesRaw = (await rl.question(`Quantidade de cópias [${defaultCopies}]: `)).trim();
  const copies = copiesRaw ? Math.max(1, Number(copiesRaw) || 1) : defaultCopies;
  const printNow = await askYesNo(
    rl,
    'Imprimir AGORA (não = deixar configurado no Hold)?',
    hints.printOverride ?? false,
  );

  return { tray, profile, duplex, binding, copies, colorMode, faceUp, layout, orientation, printNow };
}
