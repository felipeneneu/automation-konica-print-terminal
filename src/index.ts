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
import {
  askYesNo,
  buildChoiceInteractively,
  formatTrayLabel,
  parseDroppedPaths,
  resolvePdfFiles,
} from './interactive.js';
import { parseJobFileName } from './name-parser.js';

export { parseDroppedPaths };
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
