import { isColorEnabled, style } from './ui/ansi.js';

export type JobTransferStage =
  | 'preparing'
  | 'uploading'
  | 'waiting_rip'
  | 'configuring'
  | 'printing'
  | 'done';

export interface JobTransferProgress {
  stage: JobTransferStage;
  fileName: string;
  uploadFileName: string;
  bytesSent: number;
  totalBytes: number;
  elapsedMs: number;
  attempt?: number;
  jobId?: number;
  printNow?: boolean;
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function computeOverallPercent(progress: JobTransferProgress): number {
  switch (progress.stage) {
    case 'preparing':
      return 0;
    case 'uploading': {
      if (progress.totalBytes <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, progress.bytesSent / progress.totalBytes));
      return Math.min(85, Math.round(ratio * 85));
    }
    case 'waiting_rip': {
      const attempt = Math.max(0, progress.attempt ?? 0);
      return Math.min(94, 86 + Math.floor(attempt / 2));
    }
    case 'configuring':
      return 96;
    case 'printing':
      return 98;
    case 'done':
      return 100;
  }
}

export function formatPercent3(percent: number): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return `${String(clamped).padStart(3, '0')}%`;
}

export function formatDurationClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatDurationShort(ms: number): string {
  const seconds = Math.max(0, ms / 1000);
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  return formatDurationClock(ms);
}

export function formatBytesMb(bytes: number): string {
  return (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);
}

export function renderProgressBar(
  percent: number,
  width: number = 20,
  color: boolean = false,
): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  const empty = Math.max(0, width - filled);
  const filledStr = '█'.repeat(filled);
  const emptyStr = '░'.repeat(empty);
  if (!color) {
    return `[${filledStr}${emptyStr}]`;
  }
  const barFilled =
    clamped >= 100 ? style.brightGreen(filledStr, true) : style.brightCyan(filledStr, true);
  const barEmpty = style.gray(emptyStr, true);
  return `${style.gray('[', true)}${barFilled}${barEmpty}${style.gray(']', true)}`;
}

export function describeStage(progress: JobTransferProgress): string {
  switch (progress.stage) {
    case 'preparing':
      return 'Preparando arquivo...';
    case 'uploading': {
      const sentMb = formatBytesMb(progress.bytesSent);
      const totalMb = formatBytesMb(progress.totalBytes);
      const elapsedSec = Math.max(0.1, progress.elapsedMs / 1000);
      const speedMb = (progress.bytesSent / (1024 * 1024) / elapsedSec).toFixed(1);
      return `Enviando (${sentMb}/${totalMb} MB @ ${speedMb} MB/s)...`;
    }
    case 'waiting_rip':
      return 'Aguardando RIP na Konica...';
    case 'configuring':
      return 'Configurando bandeja e papel...';
    case 'printing':
      return progress.printNow ? 'Iniciando impressão...' : 'Finalizando na fila Hold...';
    case 'done':
      return progress.printNow ? 'Impressão iniciada!' : 'Pronto na fila Hold!';
  }
}

export function renderProgressLine(
  progress: JobTransferProgress,
  frameIdx: number = 0,
  color: boolean = false,
): string {
  const percent = computeOverallPercent(progress);
  const pctLabel = formatPercent3(percent);
  const bar = renderProgressBar(percent, 20, color);
  const clock = formatDurationClock(progress.elapsedMs);
  const spinnerRaw =
    progress.stage === 'done' ? '✔' : SPINNER_FRAMES[frameIdx % SPINNER_FRAMES.length];
  const stageLabel = describeStage(progress);

  if (!color) {
    return `${spinnerRaw} ${bar} ${pctLabel} | ${clock} | ${stageLabel}`;
  }

  const spinner =
    progress.stage === 'done'
      ? style.brightGreen(spinnerRaw, true)
      : style.brightCyan(spinnerRaw, true);
  const pctStyled = style.bold(style.white(pctLabel, true), true);
  const clockStyled = style.gray(clock, true);
  const stageStyled =
    progress.stage === 'done'
      ? style.brightGreen(stageLabel, true)
      : style.cyan(stageLabel, true);

  return `${spinner} ${bar} ${pctStyled} ${style.gray('|', true)} ${clockStyled} ${style.gray('|', true)} ${stageStyled}`;
}

/**
 * Loader visual no terminal que acompanha todo o ciclo (000% -> 100%)
 * com atualização contínua de tempo e bloqueio visual até a conclusão.
 */
export class TerminalProgressLoader {
  private readonly startedAt: number;
  private latest: JobTransferProgress;
  private frameIdx = 0;
  private lastTtyRenderAt = 0;
  private lastMilestone = -1;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(
    fileName: string,
    uploadFileName: string,
    private readonly isTty: boolean = Boolean(process.stdout.isTTY),
    private readonly writeFn: (chunk: string) => void = (chunk) => process.stdout.write(chunk),
  ) {
    this.startedAt = Date.now();
    this.latest = {
      stage: 'preparing',
      fileName,
      uploadFileName,
      bytesSent: 0,
      totalBytes: 0,
      elapsedMs: 0,
    };

    const color = isColorEnabled(this.isTty);
    const renamedNotice =
      uploadFileName !== fileName ? ` (nome na Konica: "${uploadFileName}")` : '';
    const header = color
      ? `\n${style.brightCyan('⏳ Enviando', true)} ${style.bold(style.white(`"${fileName}"`, true), true)}${style.gray(renamedNotice, true)}\n   ${style.dim('Aguarde concluir (000% -> 100%) antes de enviar outro arquivo.', true)}\n`
      : `\n⏳ Enviando "${fileName}"${renamedNotice}\n   Aguarde concluir (000% -> 100%) antes de enviar outro arquivo.\n`;
    this.writeFn(header);
    this.render(true);

    if (this.isTty) {
      this.ticker = setInterval(() => {
        if (this.closed) return;
        this.latest = { ...this.latest, elapsedMs: Date.now() - this.startedAt };
        this.frameIdx += 1;
        this.render(false);
      }, 120);
    }
  }

  get elapsedMs(): number {
    return Date.now() - this.startedAt;
  }

  update(patch: Partial<JobTransferProgress>): void {
    if (this.closed) return;
    this.latest = {
      ...this.latest,
      ...patch,
      elapsedMs: patch.elapsedMs ?? Date.now() - this.startedAt,
    };
    this.render(patch.stage !== undefined);
  }

  private render(force: boolean): void {
    if (this.closed) return;
    const color = isColorEnabled(this.isTty);
    if (this.isTty) {
      const now = Date.now();
      if (!force && now - this.lastTtyRenderAt < 80) return;
      this.lastTtyRenderAt = now;
      const line = renderProgressLine(this.latest, this.frameIdx, color);
      this.writeFn(`\r\x1b[K  ${line}`);
      return;
    }

    const pct = computeOverallPercent(this.latest);
    const milestone = pct === 100 ? 100 : Math.floor(pct / 25) * 25;
    if (force || milestone > this.lastMilestone) {
      if (milestone === this.lastMilestone && !force) return;
      this.lastMilestone = Math.max(this.lastMilestone, milestone);
      this.writeFn(`  ${renderProgressLine(this.latest, 0, color)}\n`);
    }
  }

  finish(summary?: string): number {
    if (this.closed) return this.elapsedMs;
    const totalMs = Date.now() - this.startedAt;
    const color = isColorEnabled(this.isTty);
    this.latest = {
      ...this.latest,
      stage: 'done',
      bytesSent: this.latest.totalBytes,
      elapsedMs: totalMs,
    };
    this.stopTicker();
    if (this.isTty) {
      this.writeFn(`\r\x1b[K  ${renderProgressLine(this.latest, 0, color)}\n`);
    } else {
      this.writeFn(`  ${renderProgressLine(this.latest, 0, color)}\n`);
    }
    if (summary) {
      this.writeFn(`  ${color ? style.brightGreen(summary, true) : summary}\n`);
    }
    this.closed = true;
    return totalMs;
  }

  fail(errorMessage: string): number {
    if (this.closed) return this.elapsedMs;
    const totalMs = Date.now() - this.startedAt;
    const color = isColorEnabled(this.isTty);
    this.stopTicker();
    if (this.isTty) {
      this.writeFn(`\r\x1b[K`);
    }
    const errText = `✖ Falha após ${formatDurationShort(totalMs)}: ${errorMessage}`;
    this.writeFn(`  ${color ? style.brightRed(errText, true) : errText}\n`);
    this.closed = true;
    return totalMs;
  }

  private stopTicker(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }
}
