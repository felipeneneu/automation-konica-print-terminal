import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { runAgentMode } from './agent.js';
import {
  KonicaFcgiClient,
  type InputTrayInfo,
  type PaperProfileInfo,
} from './fcgi-client.js';
import { parseJobFileName } from './name-parser.js';
import {
  buildConfiguredJobData,
  loadScriptConfig,
  type JobConfigChoice,
  type ScriptConfig,
} from './presets.js';

interface CliArgs {
  inputs: string[];
  scriptPath?: string;
  auto: boolean;
  watch: boolean;
  agent: boolean;
  interactive: boolean;
  tray?: string;
  duplex?: '4x4' | '4x0';
  copies?: number;
  print?: boolean;
  user: string;
  userExplicit?: string;
}

function getAppBaseDir(): string {
  const execName = path.basename(process.execPath).toLowerCase();
  if (execName !== 'node.exe' && execName !== 'node' && execName !== 'tsx.exe') {
    return path.dirname(process.execPath);
  }
  return process.cwd();
}

function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = {
    inputs: [],
    auto: false,
    watch: false,
    agent: false,
    interactive: false,
    user: process.env.KONICA_USER || 'automation pro',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--script' && argv[i + 1]) {
      result.scriptPath = argv[++i];
    } else if (arg === '--auto') {
      result.auto = true;
    } else if (arg === '--watch') {
      result.watch = true;
    } else if (arg === '--agent') {
      result.agent = true;
    } else if (arg === '--interactive') {
      result.interactive = true;
    } else if (arg === '--print') {
      result.print = true;
    } else if (arg === '--tray' && argv[i + 1]) {
      result.tray = argv[++i];
    } else if (arg === '--duplex' && argv[i + 1]) {
      const val = argv[++i];
      if (val === '4x4' || val === '4x0') result.duplex = val;
    } else if (arg === '--copies' && argv[i + 1]) {
      result.copies = Number(argv[++i]) || 1;
    } else if (arg === '--user' && argv[i + 1]) {
      const val = argv[++i];
      result.user = val;
      result.userExplicit = val;
    } else if (!arg.startsWith('--')) {
      result.inputs.push(arg);
    }
  }
  return result;
}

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
async function resolvePdfFiles(rawPaths: string[]): Promise<string[]> {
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

function formatTrayLabel(t: InputTrayInfo): string {
  const size =
    t.TargetPaperSize === 'Custom'
      ? `${Math.round(t.CustomTargetPaperSizeWidth / 1000)}x${Math.round(t.CustomTargetPaperSizeHeight / 1000)}mm`
      : t.TargetPaperSize;
  const profile = t.MainPaperProfileName || `${t.MediaTypeAuto} ${t.MediaWeightAuto}`;
  return `${t.trayId.padEnd(6)} | ${profile.padEnd(20)} | ${size.padEnd(11)} | ${t.paperAmount}%`;
}

async function askYesNo(
  rl: readline.Interface,
  question: string,
  defaultYes: boolean,
): Promise<boolean> {
  const hint = defaultYes ? '[S/n]' : '[s/N]';
  const ans = (await rl.question(`${question} ${hint}: `)).trim().toLowerCase();
  if (!ans) return defaultYes;
  return ans === 's' || ans === 'sim' || ans === 'y' || ans === 'yes';
}

async function askTrayChoice(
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

async function askProfileChoice(
  rl: readline.Interface,
  profiles: PaperProfileInfo[],
  suggested: PaperProfileInfo | null,
): Promise<PaperProfileInfo | null> {
  const localProfiles = profiles.filter((p) => p.MainPaperProfileIndex < 100);
  const list = localProfiles.length > 0 ? localProfiles : profiles.slice(0, 12);

  console.log('\nEscolha o perfil de papel:');
  console.log('  [0] Usar o perfil já configurado na bandeja');
  list.forEach((p, idx) => {
    const mark = suggested?.MainPaperProfileIndex === p.MainPaperProfileIndex ? ' (sugerido)' : '';
    console.log(`  [${idx + 1}] ${p.MainPaperProfileName} (${p.MediaTypeAuto})${mark}`);
  });

  const defaultIdx = suggested
    ? Math.max(0, list.findIndex((p) => p.MainPaperProfileIndex === suggested.MainPaperProfileIndex) + 1)
    : 0;
  const ans = (await rl.question(`Número do perfil [${defaultIdx}]: `)).trim();
  const chosen = ans === '' ? defaultIdx : Number(ans);
  if (chosen === 0) return null;
  if (Number.isInteger(chosen) && chosen >= 1 && chosen <= list.length) {
    return list[chosen - 1];
  }
  return suggested;
}

async function buildChoiceInteractively(
  rl: readline.Interface,
  sampleFile: string,
  trays: InputTrayInfo[],
  profiles: PaperProfileInfo[],
): Promise<JobConfigChoice> {
  const hints = parseJobFileName(sampleFile, profiles, trays);
  const defaultTray = hints.matchedTray ?? trays[0] ?? null;
  const defaultProfile =
    hints.matchedProfile ??
    profiles.find((p) => p.MainPaperProfileIndex === defaultTray?.MainPaperProfileIndex) ??
    null;
  const defaultDuplex: '4x4' | '4x0' = hints.duplex ?? '4x0';

  console.log('\n-------------------------------------------------------');
  console.log(`Arquivo: ${path.basename(sampleFile)}`);
  console.log(
    `Sugestão: Bandeja=${defaultTray?.trayId ?? '?'} | Papel=${defaultProfile?.MainPaperProfileName ?? 'da bandeja'} | Lados=${defaultDuplex}`,
  );

  if (hints.matchedProfile && !hints.matchedTray) {
    console.log(
      `[AVISO] Papel "${hints.matchedProfile.MainPaperProfileName}" não está carregado em nenhuma bandeja agora.`,
    );
  }

  const acceptSuggested = await askYesNo(rl, 'Aceitar bandeja, papel e lados sugeridos?', true);

  let tray: InputTrayInfo | null = defaultTray;
  let profile: PaperProfileInfo | null = defaultProfile;
  let duplex: '4x4' | '4x0' = defaultDuplex;
  let binding: 'Left' | 'Right' | 'Top' = duplex === '4x4' ? 'Right' : 'Top';
  let colorMode: 'Auto' | 'Color' | 'Grayscale' = 'Auto';
  let faceUp = true;
  let layout: 'None' | 'Booklet' | 'NUp' = 'None';
  let orientation: 'Port' | 'Land' = 'Port';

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
    const isColor = await askYesNo(rl, 'Impressão colorida?', true);
    colorMode = isColor ? 'Auto' : 'Grayscale';

    faceUp = await askYesNo(rl, 'Finishing Face Up (face para cima)?', true);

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
    faceUp = await askYesNo(rl, 'Finishing Face Up (face para cima)?', true);
  }

  const copiesRaw = (await rl.question('Quantidade de cópias [1]: ')).trim();
  const copies = copiesRaw ? Math.max(1, Number(copiesRaw) || 1) : 1;
  const printNow = await askYesNo(rl, 'Imprimir AGORA (não = deixar configurado no Hold)?', false);

  return { tray, profile, duplex, binding, copies, colorMode, faceUp, layout, orientation, printNow };
}

function buildChoiceFromScript(
  filePath: string,
  script: ScriptConfig,
  args: CliArgs,
  trays: InputTrayInfo[],
  profiles: PaperProfileInfo[],
): JobConfigChoice {
  const hints = parseJobFileName(filePath, profiles, trays);

  const trayName = args.tray ?? script.tray;
  const tray = trayName
    ? trays.find((t) => t.trayId.toLowerCase() === trayName.toLowerCase()) ?? hints.matchedTray ?? trays[0] ?? null
    : hints.matchedTray ?? trays[0] ?? null;

  let profile: PaperProfileInfo | null = hints.matchedProfile;
  if (script.paperProfile !== undefined) {
    if (typeof script.paperProfile === 'number') {
      profile = profiles.find((p) => p.MainPaperProfileIndex === script.paperProfile) ?? profile;
    } else {
      const needle = script.paperProfile.toLowerCase();
      profile = profiles.find((p) => p.MainPaperProfileName.toLowerCase().includes(needle)) ?? profile;
    }
  } else if (!profile && tray?.MainPaperProfileIndex) {
    profile = profiles.find((p) => p.MainPaperProfileIndex === tray.MainPaperProfileIndex) ?? null;
  }

  const resolvedDuplex = args.duplex ?? script.duplex ?? hints.duplex ?? '4x0';
  return {
    tray,
    profile,
    duplex: resolvedDuplex,
    binding: script.binding ?? (resolvedDuplex === '4x4' ? 'Right' : 'Top'),
    copies: args.copies ?? script.copies ?? 1,
    colorMode: script.colorMode ?? 'Auto',
    faceUp: script.faceUp ?? true,
    layout: script.layout ?? 'None',
    orientation: script.orientation ?? 'Port',
    printNow: args.print ?? script.print ?? false,
  };
}

async function processSingleFile(
  client: KonicaFcgiClient,
  filePath: string,
  choice: JobConfigChoice,
): Promise<void> {
  const name = path.basename(filePath);
  process.stdout.write(`  -> Enviando "${name}"... `);
  const jobId = await client.submitPdf(filePath);
  const details = await client.getJobDetails(jobId);
  await client.lockJobs([jobId]);
  const updated = buildConfiguredJobData(details, choice);
  await client.setJobDetailsAndUnlock([jobId], updated, { print: choice.printNow });
  console.log(
    `OK (jobId=${jobId}, ${choice.tray?.trayId ?? '-'}, ${choice.duplex}, ${choice.copies}x, ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'})`,
  );
}

/**
 * Aguarda o arquivo parar de crescer (ex.: exportação do Corel/Illustrator em andamento).
 */
async function waitForStableFile(filePath: string): Promise<boolean> {
  let prevSize = -1;
  for (let i = 0; i < 20; i++) {
    try {
      const st = await fs.stat(filePath);
      if (st.size > 0 && st.size === prevSize) {
        return true;
      }
      prevSize = st.size;
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return prevSize > 0;
}

async function listDirPdfs(dirPath: string): Promise<string[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
    .map((e) => path.join(dirPath, e.name))
    .sort((a, b) => a.localeCompare(b));
}

async function watchDirectoryLoop(
  client: KonicaFcgiClient,
  dirPath: string,
  trays: InputTrayInfo[],
  profiles: PaperProfileInfo[],
  processed: Set<string>,
  options: {
    fixedChoice: JobConfigChoice | null;
    autoByName: boolean;
    scriptCfg: ScriptConfig;
    args: CliArgs;
    rl?: readline.Interface;
  },
): Promise<void> {
  console.log(`\n[Monitorando pasta] ${dirPath}`);
  console.log('Qualquer novo PDF salvo aqui será detectado automaticamente. Pressione Ctrl+C para encerrar.\n');

  let busy = false;
  await new Promise<void>((resolve) => {
    const onSigint = () => {
      clearInterval(timer);
      process.off('SIGINT', onSigint);
      console.log('\nMonitoramento encerrado.');
      resolve();
    };
    process.on('SIGINT', onSigint);

    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const current = await listDirPdfs(dirPath);
        for (const file of current) {
          if (processed.has(file)) continue;
          const stable = await waitForStableFile(file);
          if (!stable) continue;

          processed.add(file);
          console.log(`\n[Novo PDF detectado] ${path.basename(file)}`);
          try {
            let choice: JobConfigChoice;
            if (options.fixedChoice) {
              choice = options.fixedChoice;
            } else if (options.autoByName || !options.rl) {
              choice = buildChoiceFromScript(file, options.scriptCfg, options.args, trays, profiles);
            } else {
              choice = await buildChoiceInteractively(options.rl, file, trays, profiles);
            }
            await processSingleFile(client, file, choice);
          } catch (err) {
            console.error(`  [ERRO ao processar ${path.basename(file)}]`, err instanceof Error ? err.message : err);
          }
        }
      } catch (err) {
        console.error('[ERRO ao ler pasta monitorada]', err instanceof Error ? err.message : err);
      } finally {
        busy = false;
      }
    }, 2000);
  });
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  // Modo padrão ao abrir o .exe (sem argumentos) ou com --agent: sobe o hotfolder imediatamente
  if (args.agent || (args.inputs.length === 0 && !args.interactive && !args.scriptPath)) {
    await runAgentMode(getAppBaseDir(), args.userExplicit);
    return;
  }

  const client = new KonicaFcgiClient();

  console.log('=======================================================');
  console.log(`  Konica C4065 Print CLI  |  ${client.baseUrl}`);
  console.log('=======================================================');

  await client.login(args.user);
  const [{ deviceName, trays }, profiles] = await Promise.all([
    client.getDeviceTrays(),
    client.getPaperProfiles(),
  ]);

  console.log(`Conectado: ${deviceName} (usuário: ${args.user})`);
  console.log('\nBandejas carregadas agora:');
  for (const t of trays) {
    console.log(`  ${formatTrayLabel(t)}`);
  }

  // Modo não-interativo: --script, --auto ou --watch com arquivos/pasta na linha de comando
  if (args.inputs.length > 0 && (args.scriptPath || args.auto || args.watch)) {
    const files = await resolvePdfFiles(args.inputs);
    const scriptCfg = args.scriptPath ? await loadScriptConfig(args.scriptPath) : {};
    const processed = new Set<string>();

    for (const file of files) {
      const choice = buildChoiceFromScript(file, scriptCfg, args, trays, profiles);
      await processSingleFile(client, file, choice);
      processed.add(file);
    }

    if (args.watch) {
      const firstStat = await fs.stat(args.inputs[0]).catch(() => null);
      if (firstStat?.isDirectory()) {
        await watchDirectoryLoop(client, args.inputs[0], trays, profiles, processed, {
          fixedChoice: null,
          autoByName: true,
          scriptCfg,
          args,
        });
      }
    }
    return;
  }

  const rl = readline.createInterface({ input, output });
  try {
    let pendingArgs = args.inputs;

    while (true) {
      let rawPaths = pendingArgs;
      pendingArgs = [];

      if (rawPaths.length === 0) {
        const line = await rl.question(
          '\nArraste 1+ PDF(s) ou uma PASTA aqui e aperte Enter (ou "q" para sair):\n> ',
        );
        if (line.trim().toLowerCase() === 'q') break;
        rawPaths = parseDroppedPaths(line);
      }

      const firstStat = rawPaths.length === 1 ? await fs.stat(rawPaths[0]).catch(() => null) : null;
      const singleDir = firstStat?.isDirectory() ? rawPaths[0] : null;

      const files = await resolvePdfFiles(rawPaths);
      if (files.length === 0 && !singleDir) {
        console.log('Nenhum PDF encontrado. Tente novamente.');
        continue;
      }

      const processed = new Set<string>();
      let batchChoice: JobConfigChoice | null = null;

      if (files.length > 0) {
        console.log(`\n${files.length} arquivo(s) PDF pronto(s).`);

        if (files.length > 1) {
          const sameForAll = await askYesNo(
            rl,
            `Configurar TODOS os ${files.length} arquivos com as mesmas opções?`,
            true,
          );
          if (sameForAll) {
            batchChoice = await buildChoiceInteractively(rl, files[0], trays, profiles);
          }
        }

        for (const file of files) {
          const choice =
            batchChoice ?? (await buildChoiceInteractively(rl, file, trays, profiles));
          await processSingleFile(client, file, choice);
          processed.add(file);
        }
      } else if (singleDir) {
        console.log(`\nPasta selecionada: ${singleDir} (nenhum PDF ainda).`);
      }

      if (singleDir) {
        const keepWatching = await askYesNo(
          rl,
          'Manter analisando esta pasta enquanto o terminal estiver aberto?',
          true,
        );
        if (keepWatching) {
          let autoByName = false;
          if (!batchChoice) {
            autoByName = await askYesNo(
              rl,
              'Configurar novos PDFs automaticamente pelo nome (Não = perguntar a cada arquivo)?',
              true,
            );
          }
          await watchDirectoryLoop(client, singleDir, trays, profiles, processed, {
            fixedChoice: batchChoice,
            autoByName,
            scriptCfg: {},
            args,
            rl,
          });
          break;
        }
      }

      if (args.inputs.length > 0) {
        const more = await askYesNo(rl, '\nDeseja enviar mais arquivos?', false);
        if (!more) break;
      }
    }
  } finally {
    rl.close();
  }
}

if (!process.env.VITEST) {
  main().catch((err) => {
    console.error('\n[ERRO]', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
