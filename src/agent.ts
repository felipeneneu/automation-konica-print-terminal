import fs from 'node:fs/promises';
import { watch as fsWatch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import {
  KonicaFcgiClient,
  type InputTrayInfo,
  type PaperProfileInfo,
} from './fcgi-client.js';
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

async function moveFileSafe(src: string, destDir: string, fileName: string): Promise<string> {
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
  await fs.rename(src, target);
  return target;
}

function renderDashboard(ws: BootstrappedWorkspace, state: AgentState): void {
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
  console.log('  Atalhos: [P] Imprimir todos em Hold   [R] Atualizar   [Q] Sair');
  console.log('----------------------------------------------------------------------');
  console.log('  Últimos eventos:');
  if (state.logs.length === 0) {
    console.log('   (aguardando PDFs em qualquer subpasta...)');
  } else {
    for (const line of state.logs) {
      console.log(`   ${line}`);
    }
  }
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
  };

  await refreshMachineState(client, state);
  pushLog(state, 'Agente iniciado e monitorando todas as pastas.');
  renderDashboard(ws, state);

  let busy = false;
  let stopped = false;
  const watchers: FSWatcher[] = [];

  const scanAllFolders = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      for (const preset of ws.presets.folders) {
        if (stopped) break;
        const dirPath = path.join(ws.hotfolderDir, preset.folder);
        const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
        const pdfs = entries
          .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
          .map((e) => path.join(dirPath, e.name))
          .sort((a, b) => a.localeCompare(b));

        for (const pdf of pdfs) {
          if (stopped) break;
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

  await new Promise<void>((resolve) => {
    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(pollTimer);
      clearInterval(statusTimer);
      for (const w of watchers) w.close();
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      }
      process.off('SIGINT', cleanup);
      console.log('\nKonica Agent encerrado.');
      resolve();
    };

    process.on('SIGINT', cleanup);

    const pollTimer = setInterval(() => {
      void scanAllFolders();
    }, 1000);

    const statusTimer = setInterval(async () => {
      if (busy || stopped) return;
      await refreshMachineState(client, state).catch(() => {});
      renderDashboard(ws, state);
    }, 10_000);

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.on('data', async (chunk: Buffer) => {
        const key = chunk.toString('utf8').toLowerCase();
        if (key === 'q' || key === '\u0003') {
          cleanup();
          return;
        }
        if (key === 'r') {
          await refreshMachineState(client, state).catch(() => {});
          pushLog(state, 'Status atualizado.');
          renderDashboard(ws, state);
          return;
        }
        if (key === 'p') {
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
        }
      });
    }
  });
}
