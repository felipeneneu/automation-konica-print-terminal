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
import { buildConfiguredJobData } from './presets.js';
import {
  bootstrapWorkspace,
  resolveFolderJobChoice,
  type BootstrappedWorkspace,
  type FolderPreset,
} from './workspace.js';

interface AgentState {
  deviceName: string;
  user: string;
  trays: InputTrayInfo[];
  profiles: PaperProfileInfo[];
  holdCount: number;
  sentCount: number;
  errorCount: number;
  logs: string[];
  interactiveActive: boolean;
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

function renderDashboard(ws: BootstrappedWorkspace, state: AgentState): void {
  if (state.interactiveActive) return;
  if (process.stdout.isTTY) {
    process.stdout.write('\x1Bc');
  }
  const mbt = state.trays.find((t) => t.trayId === 'MBT') ?? state.trays[0];
  const mbtLabel = mbt
    ? `${mbt.trayId}: ${mbt.MainPaperProfileName || mbt.MediaTypeAuto} (${mbt.paperAmount}%)`
    : 'Nenhuma bandeja lida';

  console.log('======================================================================');
  console.log(`  KONICA AGENT  |  ${state.deviceName}  |  Usuário: ${state.user}`);
  console.log('======================================================================');
  console.log(`  Bypass/Bandeja : ${mbtLabel}`);
  console.log(`  Perfis Konica  : ${state.profiles.length} perfil(is) carregado(s)`);
  console.log(`  Fila Hold      : ${state.holdCount} job(s) de "${state.user}"`);
  console.log(`  Sessão atual   : ${state.sentCount} enviado(s) | ${state.errorCount} erro(s)`);
  console.log(`  Hotfolder raiz : ${ws.hotfolderDir}`);
  console.log('----------------------------------------------------------------------');
  console.log('  Pastas ativas:');
  for (const f of ws.presets.folders) {
    const action = f.print ? 'IMPRIMIR DIRETO' : 'HOLD';
    const profile = f.mode === 'auto' ? 'Auto (nome)' : String(f.paperProfile ?? '-');
    console.log(`   - ${f.folder.padEnd(28)} -> ${f.tray} | ${profile} | ${f.duplex} | ${action}`);
  }
  console.log('----------------------------------------------------------------------');
  console.log('  Comandos: [P]+Enter Imprimir Hold | [R]+Enter Atualizar | [Q]+Enter Sair');
  console.log('  Ou arraste 1+ PDF(s) aqui e aperte Enter para enviar direto pelo terminal.');
  console.log('----------------------------------------------------------------------');
  console.log('  Últimos eventos:');
  if (state.logs.length === 0) {
    console.log('   (aguardando PDFs nas pastas ou arrastados no terminal...)');
  } else {
    for (const line of state.logs) {
      console.log(`   ${line}`);
    }
  }
  process.stdout.write('\n> ');
}

async function refreshMachineState(client: KonicaFcgiClient, state: AgentState): Promise<void> {
  const [{ deviceName, trays }, profiles, holdJobs] = await Promise.all([
    client.getDeviceTrays(),
    client.getPaperProfiles(),
    client.getHoldJobs(),
  ]);
  state.deviceName = deviceName;
  state.trays = trays;
  state.profiles = profiles;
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
    await refreshMachineState(client, state).catch(() => {});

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

    const jobId = await client.submitPdf(processingPath, undefined, false, fileName);
    const details = await client.getJobDetails(jobId);
    await client.lockJobs([jobId]);
    const updated = buildConfiguredJobData(details, choice);
    await client.setJobDetailsAndUnlock([jobId], updated, { print: choice.printNow });

    await moveFileSafe(processingPath, path.join(ws.sentDir, getDateFolderName()), fileName);
    state.sentCount += 1;
    pushLog(
      state,
      `✔ OK #${jobId} "${fileName}" -> ${choice.tray?.trayId ?? 'MBT'} | ${choice.duplex} | ${choice.copies}x | ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'}`,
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
  await refreshMachineState(client, state).catch(() => {});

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
      console.log(`Enviando "${fileName}"...`);
      const jobId = await client.submitPdf(file, undefined, false, fileName);
      const details = await client.getJobDetails(jobId);
      await client.lockJobs([jobId]);
      const updated = buildConfiguredJobData(details, choice);
      await client.setJobDetailsAndUnlock([jobId], updated, { print: choice.printNow });
      await copyFileSafe(file, path.join(ws.sentDir, getDateFolderName()), fileName);
      state.sentCount += 1;
      pushLog(
        state,
        `✔ OK #${jobId} "${fileName}" -> ${choice.tray?.trayId ?? 'MBT'} | ${choice.duplex} | ${choice.copies}x | ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'}`,
      );
    } catch (err) {
      state.errorCount += 1;
      const msg = err instanceof Error ? err.message : String(err);
      pushLog(state, `✖ ERRO "${fileName}": ${msg}`);
    } finally {
      state.interactiveActive = false;
    }
  }

  if (copiedToHotfolder) {
    await triggerScan();
  }
}

export async function runAgentMode(baseDir: string, userOverride?: string): Promise<void> {
  const ws = await bootstrapWorkspace(baseDir);
  const user = userOverride || process.env.KONICA_USER || ws.presets.user || 'automation pro';

  const client = new KonicaFcgiClient();
  console.log(`Conectando na Konica (${client.baseUrl}) como "${user}"...`);
  await client.login(user);

  const state: AgentState = {
    deviceName: 'Konica Minolta',
    user,
    trays: [],
    profiles: [],
    holdCount: 0,
    sentCount: 0,
    errorCount: 0,
    logs: [],
    interactiveActive: false,
  };

  await refreshMachineState(client, state);
  pushLog(state, 'Agente iniciado e monitorando todas as pastas.');
  renderDashboard(ws, state);

  let busy = false;
  let stopped = false;
  const watchers: FSWatcher[] = [];

  const scanAllFolders = async () => {
    if (busy || stopped || state.interactiveActive) return;
    busy = true;
    try {
      for (const preset of ws.presets.folders) {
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
          await refreshMachineState(client, state).catch(() => {});
          renderDashboard(ws, state);
        }
      }
    } finally {
      busy = false;
    }
  };

  for (const preset of ws.presets.folders) {
    const dirPath = path.join(ws.hotfolderDir, preset.folder);
    try {
      const watcher = fsWatch(dirPath, () => {
        void scanAllFolders();
      });
      watchers.push(watcher);
    } catch {
      // fallback polling de 1s continua ativo
    }
  }

  await scanAllFolders();

  const rl = readline.createInterface({ input, output });

  const pollTimer = setInterval(() => {
    void scanAllFolders();
  }, 1000);

  const statusTimer = setInterval(async () => {
    if (busy || stopped || state.interactiveActive) return;
    await refreshMachineState(client, state).catch(() => {});
    renderDashboard(ws, state);
  }, 10_000);

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(statusTimer);
    for (const w of watchers) w.close();
    rl.close();
    console.log('\nKonica Agent encerrado.');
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
      if (cmd === 'r') {
        await refreshMachineState(client, state).catch(() => {});
        pushLog(state, 'Status atualizado.');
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
          await refreshMachineState(client, state).catch(() => {});
        } catch (err) {
          pushLog(state, `✖ Falha ao imprimir lote: ${err instanceof Error ? err.message : err}`);
        }
        renderDashboard(ws, state);
        continue;
      }

      await handleTerminalDroppedFiles(rl, client, ws, state, line, scanAllFolders);
      await refreshMachineState(client, state).catch(() => {});
      renderDashboard(ws, state);
    }
  } finally {
    process.off('SIGINT', cleanup);
    cleanup();
  }
}
