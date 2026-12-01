import fs from 'node:fs/promises';
import { watch as fsWatch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import {
  KonicaFcgiClient,
  type InputTrayInfo,
  type PaperProfileInfo,
} from './fcgi-client.js';
import {
  buildChoiceInteractively,
  parseDroppedPaths,
  resolvePdfFiles,
} from './interactive.js';
import { parseJobFileName } from './name-parser.js';
import { sendConfiguredJobWithLoader } from './job-sender.js';
import { formatDurationShort } from './progress-loader.js';
import {
  bootstrapWorkspace,
  clearHotfolderArea,
  resolveFolderJobChoice,
  syncProfileFolders,
  type BootstrappedWorkspace,
  type FolderPreset,
} from './workspace.js';
import {
  badge,
  boxBottom,
  boxDivider,
  boxRow,
  boxTop,
  getTerminalWidth,
  isColorEnabled,
  renderPaperBar,
  style,
  truncateVisual,
} from './ui/ansi.js';

interface AgentState {
  deviceName: string;
  user: string;
  trays: InputTrayInfo[];
  profiles: PaperProfileInfo[];
  activeFolders: FolderPreset[];
  holdCount: number;
  sentCount: number;
  errorCount: number;
  logs: string[];
  showFolders: boolean;
  interactiveActive: boolean;
  activeTransfer: boolean;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function setWindowTitle(title: string): void {
  process.title = title;
  if (process.stdout.isTTY) {
    process.stdout.write(`\x1b]0;${title}\x07`);
  }
}

function formatTime(): string {
  const now = new Date();
  return now.toTimeString().slice(0, 8);
}

function getDateFolderName(): string {
  return new Date().toISOString().slice(0, 10);
}

function pushLog(state: AgentState, message: string): void {
  state.logs.push(`[${formatTime()}] ${message}`);
  if (state.logs.length > 12) {
    state.logs.shift();
  }
}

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
    await new Promise((r) => setTimeout(r, 400));
  }
  return prevSize > 0;
}

async function uniqueTargetPath(destDir: string, fileName: string): Promise<string> {
  await fs.mkdir(destDir, { recursive: true });
  let target = path.join(destDir, fileName);
  try {
    await fs.stat(target);
    const ext = path.extname(fileName);
    const base = path.basename(fileName, ext);
    target = path.join(destDir, `${base}_${Date.now()}${ext}`);
  } catch {
    // destino ainda não existe
  }
  return target;
}

async function moveFileSafe(src: string, destDir: string, fileName: string): Promise<string> {
  const target = await uniqueTargetPath(destDir, fileName);
  await fs.rename(src, target);
  return target;
}

async function copyFileSafe(src: string, destDir: string, fileName: string): Promise<string> {
  const target = await uniqueTargetPath(destDir, fileName);
  await fs.copyFile(src, target);
  return target;
}

function formatLogLine(line: string, color: boolean): string {
  const match = line.match(/^(\[\d{2}:\d{2}:\d{2}\])\s*(.*)$/);
  if (!match) return line;
  const [, ts, body] = match;
  const tsStyled = style.gray(ts, color);

  if (body.startsWith('✔')) return `${tsStyled} ${style.brightGreen(body, color)}`;
  if (body.startsWith('✖')) return `${tsStyled} ${style.brightRed(body, color)}`;
  if (body.startsWith('⚠')) return `${tsStyled} ${style.brightYellow(body, color)}`;
  if (body.startsWith('📥') || body.startsWith('📁')) {
    return `${tsStyled} ${style.brightCyan(body, color)}`;
  }
  if (body.startsWith('🧹')) return `${tsStyled} ${style.magenta(body, color)}`;
  if (body.startsWith('Enviando')) return `${tsStyled} ${style.cyan(body, color)}`;
  return `${tsStyled} ${style.white(body, color)}`;
}

const AUTOMATION_PRO_BANNER = [
  '    ___         __                        __  _                ____           ',
  '   /   | __  __/ /_____  ____ ___  ____ _/ /_(_)___  ____     / __ \\_________ ',
  '  / /| |/ / / / __/ __ \\/ __ `__ \\/ __ `/ __/ / __ \\/ __ \\   / /_/ / ___/ __ \\',
  ' / ___ / /_/ / /_/ /_/ / / / / / / /_/ / /_/ / /_/ / / / /  / ____/ /  / /_/ /',
  '/_/  |_\\__,_/\\__/\\____/_/ /_/ /_/\\__,_/\\__/_/\\____/_/ /_/  /_/   /_/   \\____/ ',
];

const KONICA_BANNER = [
  '    __ __            _           ',
  '   / //_/___  ____  (_)________ _',
  '  / ,< / __ \\/ __ \\/ / ___/ __ `/',
  ' / /| / /_/ / / / / / /__/ /_/ / ',
  '/_/ |_\\____/_/ /_/_/\\___/\\__,_/  ',
];

function centerAsciiBlock(block: string[], targetWidth: number): string[] {
  const maxLen = Math.max(...block.map((l) => l.length));
  const pad = Math.max(0, Math.floor((targetWidth - maxLen) / 2));
  const prefix = ' '.repeat(pad);
  return block.map((line) => `${prefix}${line}`);
}

function renderDashboard(ws: BootstrappedWorkspace, state: AgentState): void {
  if (state.interactiveActive || state.activeTransfer) return;
  if (process.stdout.isTTY) {
    process.stdout.write('\x1Bc');
  }

  const color = isColorEnabled();
  const width = getTerminalWidth(80, 108);
  const mbt = state.trays.find((t) => t.trayId === 'MBT') ?? state.trays[0];
  const mbtProfile = mbt ? mbt.MainPaperProfileName || mbt.MediaTypeAuto : 'Nenhuma bandeja';
  const mbtPct = mbt ? Number(mbt.paperAmount ?? 0) : 0;
  const mbtBar = mbt ? renderPaperBar(mbtPct, 10, color) : style.gray('—', color);

  const lines: string[] = [];
  for (const bannerLine of [
    ...centerAsciiBlock(AUTOMATION_PRO_BANNER, width),
    ...centerAsciiBlock(KONICA_BANNER, width),
  ]) {
    lines.push(style.green(bannerLine, color));
  }
  lines.push(boxTop(width, color));

  const titleLeft = `${style.brightCyan('◆ AUTOMATION PRO KONICA', color)}  ${style.gray('·', color)}  ${style.white(`${getGreeting()}!`, color)}`;
  const statusRight = badge('ONLINE', 'green', color);
  lines.push(boxRow(`${titleLeft}   ${statusRight}`, width, color));

  const printerLine = `${style.gray('Impressora:', color)} ${style.bold(style.white(state.deviceName, color), color)}  ${style.gray('|', color)}  ${style.gray('Usuário:', color)} ${style.brightCyan(state.user, color)}`;
  lines.push(boxRow(printerLine, width, color));
  lines.push(boxDivider(width, color));

  const trayLine = `${style.gray('Bandeja MBT   :', color)} ${style.white(truncateVisual(mbtProfile, 30), color)}  ${mbtBar}`;
  const queueLine = `${style.gray('Perfis Konica :', color)} ${style.brightCyan(String(state.profiles.length), color)} ${style.gray('carregado(s)', color)}   ${style.gray('│', color)}   ${style.gray('Fila Hold:', color)} ${style.brightYellow(String(state.holdCount), color)} ${style.gray('job(s)', color)}`;
  const sentStyled =
    state.sentCount > 0
      ? style.brightGreen(`${state.sentCount} enviado(s)`, color)
      : style.gray('0 enviado(s)', color);
  const errStyled =
    state.errorCount > 0
      ? style.brightRed(`${state.errorCount} erro(s)`, color)
      : style.gray('0 erro(s)', color);
  const foldersToggleHint = state.showFolders
    ? style.brightCyan('[F] ocultar', color)
    : style.gray('[F] ver lista', color);
  const sessionLine = `${style.gray('Sessão atual  :', color)} ${sentStyled}  ${style.gray('|', color)}  ${errStyled}   ${style.gray('│', color)}   ${style.gray('Pastas:', color)} ${style.white(String(state.activeFolders.length), color)} ${foldersToggleHint}`;
  const hotfolderMax = Math.max(24, width - 22);
  const hotfolderLine = `${style.gray('Hotfolder     :', color)} ${style.dim(truncateVisual(ws.hotfolderDir, hotfolderMax), color)}`;

  lines.push(boxRow(trayLine, width, color));
  lines.push(boxRow(queueLine, width, color));
  lines.push(boxRow(sessionLine, width, color));
  lines.push(boxRow(hotfolderLine, width, color));

  if (state.showFolders) {
    lines.push(boxDivider(width, color));
    lines.push(
      boxRow(
        style.bold(style.brightCyan(`Pastas ativas (${state.activeFolders.length}):`, color), color),
        width,
        color,
      ),
    );
    const nameMax = Math.max(20, width - 48);
    for (const f of state.activeFolders) {
      const actionBadge = f.print ? badge('IMPRIMIR', 'green', color) : badge('HOLD', 'yellow', color);
      const duplexBadge =
        f.duplex === '4x4' ? style.magenta('4x4', color) : style.brightBlue('4x0', color);
      const folderName = truncateVisual(f.folder, nameMax).padEnd(nameMax);
      const profileName = f.mode === 'auto' ? 'Auto (nome)' : truncateVisual(String(f.paperProfile ?? '-'), 18);
      lines.push(
        boxRow(
          ` ${style.white(folderName, color)}  ${style.gray('→', color)} ${duplexBadge} ${actionBadge} ${style.gray(profileName, color)}`,
          width,
          color,
        ),
      );
    }
  }

  lines.push(boxDivider(width, color));
  const cmdBar = [
    `${style.brightCyan('[P]', color)} ${style.white('Imprimir Hold', color)}`,
    `${style.brightCyan('[R]', color)} ${style.white('Atualizar', color)}`,
    `${style.brightCyan('[L]', color)} ${style.white('Limpar', color)}`,
    `${style.brightCyan('[F]', color)} ${style.white(state.showFolders ? 'Ocultar pastas' : 'Pastas', color)}`,
    `${style.brightRed('[Q]', color)} ${style.white('Sair', color)}`,
  ].join(style.gray('  ·  ', color));
  lines.push(boxRow(cmdBar, width, color));
  lines.push(
    boxRow(
      style.dim('Arraste 1+ PDF(s) aqui e aperte Enter para enviar direto pelo terminal.', color),
      width,
      color,
    ),
  );
  lines.push(boxDivider(width, color));
  lines.push(boxRow(style.bold(style.white('Últimos eventos', color), color), width, color));

  if (state.logs.length === 0) {
    lines.push(
      boxRow(style.dim('  (aguardando PDFs nas pastas ou arrastados no terminal...)', color), width, color),
    );
  } else {
    for (const line of state.logs) {
      lines.push(boxRow(`  ${formatLogLine(line, color)}`, width, color));
    }
  }

  lines.push(boxBottom(width, color));
  console.log(lines.join('\n'));
  process.stdout.write(style.brightCyan('\n❯ ', color));
}

async function refreshMachineState(
  client: KonicaFcgiClient,
  ws: BootstrappedWorkspace,
  state: AgentState,
): Promise<void> {
  const [{ deviceName, trays }, profiles, holdJobs] = await Promise.all([
    client.getDeviceTrays(),
    client.getPaperProfiles(),
    client.getHoldJobs(),
  ]);
  state.deviceName = deviceName;
  state.trays = trays;
  state.profiles = profiles;
  state.activeFolders = await syncProfileFolders(ws, profiles, (folderName) => {
    pushLog(state, `📁 Nova pasta criada: ${folderName}`);
  });
  state.holdCount = holdJobs.filter(
    (j) => !j.userName || j.userName.toLowerCase() === state.user.toLowerCase(),
  ).length;
}

async function processFolderPdf(
  client: KonicaFcgiClient,
  ws: BootstrappedWorkspace,
  preset: FolderPreset,
  pdfPath: string,
  state: AgentState,
): Promise<void> {
  const fileName = path.basename(pdfPath);
  const processingPath = `${pdfPath}.processing`;

  // Lock atômico para evitar envio duplicado caso 2 PCs compartilhem a pasta
  try {
    await fs.rename(pdfPath, processingPath);
  } catch {
    return;
  }

  try {
    // Atualiza bandejas e perfis da Konica antes de resolver para pegar perfis recém-criados
    await refreshMachineState(client, ws, state).catch(() => {});

    const { choice, trayMismatchWarning } = resolveFolderJobChoice(
      fileName,
      preset,
      state.trays,
      state.profiles,
    );

    if (trayMismatchWarning) {
      pushLog(state, `⚠ ${fileName}: ${trayMismatchWarning}`);
    }

    pushLog(state, `Enviando "${fileName}" (${preset.folder})...`);
    renderDashboard(ws, state);

    state.activeTransfer = true;
    const { jobId, elapsedMs } = await sendConfiguredJobWithLoader(
      client,
      processingPath,
      fileName,
      choice,
    );

    await moveFileSafe(processingPath, path.join(ws.sentDir, getDateFolderName()), fileName);
    state.sentCount += 1;
    pushLog(
      state,
      `✔ OK #${jobId} "${fileName}" -> ${choice.tray?.trayId ?? 'MBT'} | ${choice.duplex} | ${choice.copies}x | ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'} (${formatDurationShort(elapsedMs)})`,
    );
  } catch (err) {
    state.errorCount += 1;
    const msg = err instanceof Error ? err.message : String(err);
    pushLog(state, `✖ ERRO "${fileName}": ${msg}`);
    try {
      const movedErr = await moveFileSafe(processingPath, ws.errorDir, fileName);
      await fs.writeFile(`${movedErr}.erro.txt`, `${new Date().toISOString()}\n${msg}\n`, 'utf8');
    } catch {
      // ignora falha secundária ao mover arquivo de erro
    }
  } finally {
    state.activeTransfer = false;
  }
}

async function handleTerminalDroppedFiles(
  rl: readline.Interface,
  client: KonicaFcgiClient,
  ws: BootstrappedWorkspace,
  state: AgentState,
  rawLine: string,
  triggerScan: () => Promise<void>,
): Promise<void> {
  const rawPaths = parseDroppedPaths(rawLine);
  const files = await resolvePdfFiles(rawPaths);
  if (files.length === 0) {
    pushLog(state, 'Nenhum PDF válido encontrado no caminho informado.');
    return;
  }

  // Atualiza perfis antes de analisar arquivos arrastados no terminal
  await refreshMachineState(client, ws, state).catch(() => {});

  let copiedToHotfolder = false;
  for (const file of files) {
    const fileName = path.basename(file);
    const hints = parseJobFileName(file, state.profiles, state.trays);

    // Se identificou papel pelo nome, copia para a pasta Auto correspondente e deixa o hotfolder processar
    if (hints.matchedProfile) {
      const targetFolder = hints.printOverride ? '00-MBT-Auto-Imprimir' : '00-MBT-Auto-Hold';
      await copyFileSafe(file, path.join(ws.hotfolderDir, targetFolder), fileName);
      pushLog(state, `📥 "${fileName}" copiado para ${targetFolder}.`);
      copiedToHotfolder = true;
      continue;
    }

    // Sem parâmetros obrigatórios (ex.: papel não identificado no nome): configura no terminal
    state.interactiveActive = true;
    try {
      console.log(`\n[Configuração manual] "${fileName}" não identificou o papel pelo nome.`);
      const choice = await buildChoiceInteractively(rl, file, state.trays, state.profiles);
      state.activeTransfer = true;
      const { jobId, elapsedMs } = await sendConfiguredJobWithLoader(client, file, fileName, choice);
      await copyFileSafe(file, path.join(ws.sentDir, getDateFolderName()), fileName);
      state.sentCount += 1;
      pushLog(
        state,
        `✔ OK #${jobId} "${fileName}" -> ${choice.tray?.trayId ?? 'MBT'} | ${choice.duplex} | ${choice.copies}x | ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'} (${formatDurationShort(elapsedMs)})`,
      );
    } catch (err) {
      state.errorCount += 1;
      const msg = err instanceof Error ? err.message : String(err);
      pushLog(state, `✖ ERRO "${fileName}": ${msg}`);
    } finally {
      state.activeTransfer = false;
      state.interactiveActive = false;
    }
  }

  if (copiedToHotfolder) {
    await triggerScan();
  }
}

export async function runAgentMode(baseDir: string, userOverride?: string): Promise<void> {
  setWindowTitle('Automation Pro Konica');
  const ws = await bootstrapWorkspace(baseDir);
  const user = userOverride || process.env.KONICA_USER || ws.presets.user || 'automation pro';

  const client = new KonicaFcgiClient();
  console.log(`${getGreeting()}! Conectando na Konica (${client.baseUrl}) como "${user}"...`);
  await client.login(user);

  const state: AgentState = {
    deviceName: 'Konica Minolta',
    user,
    trays: [],
    profiles: [],
    activeFolders: ws.presets.folders,
    holdCount: 0,
    sentCount: 0,
    errorCount: 0,
    logs: [],
    showFolders: false,
    interactiveActive: false,
    activeTransfer: false,
  };

  await refreshMachineState(client, ws, state);
  pushLog(state, `${getGreeting()}! Agente iniciado e monitorando ${state.activeFolders.length} pastas.`);
  renderDashboard(ws, state);

  let activeScanPromise: Promise<void> | null = null;
  let rescanRequested = false;
  let stopped = false;
  const watchers = new Map<string, FSWatcher>();

  const ensureWatchers = () => {
    for (const preset of state.activeFolders) {
      const dirPath = path.join(ws.hotfolderDir, preset.folder);
      if (watchers.has(dirPath)) continue;
      try {
        const watcher = fsWatch(dirPath, () => {
          void scanAllFolders();
        });
        watchers.set(dirPath, watcher);
      } catch {
        // fallback polling de 1s continua ativo
      }
    }
  };

  const runScanPass = async () => {
    ensureWatchers();
    for (const preset of state.activeFolders) {
      if (stopped || state.interactiveActive) break;
      const dirPath = path.join(ws.hotfolderDir, preset.folder);
      const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
      const pdfs = entries
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
        .map((e) => path.join(dirPath, e.name))
        .sort((a, b) => a.localeCompare(b));

      for (const pdf of pdfs) {
        if (stopped || state.interactiveActive) break;
        const stable = await waitForStableFile(pdf);
        if (!stable) continue;
        await processFolderPdf(client, ws, preset, pdf, state);
        await refreshMachineState(client, ws, state).catch(() => {});
        renderDashboard(ws, state);
      }
    }
  };

  const scanAllFolders = async (): Promise<void> => {
    if (stopped || state.interactiveActive) return;
    if (activeScanPromise) {
      rescanRequested = true;
      await activeScanPromise;
      return;
    }

    activeScanPromise = (async () => {
      do {
        rescanRequested = false;
        await runScanPass();
      } while (rescanRequested && !stopped && !state.interactiveActive);
    })().finally(() => {
      activeScanPromise = null;
    });

    await activeScanPromise;
  };

  ensureWatchers();
  await scanAllFolders();

  const rl = readline.createInterface({ input, output });

  const pollTimer = setInterval(() => {
    void scanAllFolders();
  }, 1000);

  const statusTimer = setInterval(async () => {
    if (activeScanPromise || stopped || state.interactiveActive || state.activeTransfer) return;
    await refreshMachineState(client, ws, state).catch(() => {});
    renderDashboard(ws, state);
  }, 10_000);

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(statusTimer);
    for (const w of watchers.values()) w.close();
    watchers.clear();
    rl.close();
    console.log('\nAutomation Pro Konica encerrado.');
  };

  process.on('SIGINT', cleanup);

  try {
    while (!stopped) {
      let line: string;
      try {
        line = await rl.question('');
      } catch {
        break;
      }
      if (stopped) break;

      const cmd = line.trim().toLowerCase();
      if (!cmd) {
        renderDashboard(ws, state);
        continue;
      }
      if (cmd === 'q') {
        cleanup();
        break;
      }
      if (cmd === 'f') {
        state.showFolders = !state.showFolders;
        renderDashboard(ws, state);
        continue;
      }
      if (cmd === 'r') {
        await refreshMachineState(client, ws, state).catch(() => {});
        ensureWatchers();
        pushLog(state, 'Status e perfis atualizados.');
        renderDashboard(ws, state);
        continue;
      }
      if (cmd === 'l') {
        state.interactiveActive = true;
        try {
          console.log('\nLimpar pastas:');
          console.log('  [1] Limpar _erro');
          console.log('  [2] Limpar _enviados');
          console.log('  [3] Limpar PDFs pendentes nas pastas do hotfolder');
          console.log('  [4] Limpar _erro + _enviados');
          console.log('  [0] Cancelar');
          const opt = (await rl.question('Escolha [0]: ')).trim();
          if (opt === '1') {
            const n = await clearHotfolderArea(ws, state.activeFolders, 'errors');
            pushLog(state, `🧹 _erro limpo (${n} item(ns) removido(s)).`);
          } else if (opt === '2') {
            const n = await clearHotfolderArea(ws, state.activeFolders, 'sent');
            pushLog(state, `🧹 _enviados limpo (${n} item(ns) removido(s)).`);
          } else if (opt === '3') {
            const n = await clearHotfolderArea(ws, state.activeFolders, 'pending');
            pushLog(state, `🧹 Hotfolder pendente limpo (${n} PDF(s) removido(s)).`);
          } else if (opt === '4') {
            const nErr = await clearHotfolderArea(ws, state.activeFolders, 'errors');
            const nSent = await clearHotfolderArea(ws, state.activeFolders, 'sent');
            pushLog(state, `🧹 _erro (${nErr}) e _enviados (${nSent}) limpos.`);
          }
        } finally {
          state.interactiveActive = false;
        }
        renderDashboard(ws, state);
        continue;
      }
      if (cmd === 'p') {
        try {
          const holdJobs = await client.getHoldJobs();
          const mine = holdJobs.filter(
            (j) => !j.userName || j.userName.toLowerCase() === state.user.toLowerCase(),
          );
          if (mine.length === 0) {
            pushLog(state, 'Nenhum job seu na fila Hold para imprimir.');
          } else {
            await client.printHoldJobs(mine.map((j) => j.jobId));
            pushLog(state, `✔ Disparada impressão em lote de ${mine.length} job(s) da fila Hold.`);
          }
          await refreshMachineState(client, ws, state).catch(() => {});
        } catch (err) {
          pushLog(state, `✖ Falha ao imprimir lote: ${err instanceof Error ? err.message : err}`);
        }
        renderDashboard(ws, state);
        continue;
      }

      await handleTerminalDroppedFiles(rl, client, ws, state, line, scanAllFolders);
      await refreshMachineState(client, ws, state).catch(() => {});
      renderDashboard(ws, state);
    }
  } finally {
    process.off('SIGINT', cleanup);
    cleanup();
  }
}
