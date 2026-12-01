import { describe, expect, it } from 'vitest';
import {
  TerminalProgressLoader,
  computeOverallPercent,
  formatDurationClock,
  formatPercent3,
  renderProgressLine,
  type JobTransferProgress,
} from '../src/progress-loader.js';

describe('progress-loader', () => {
  it('mapeia corretamente o progresso continuo de 000% a 100%', () => {
    const base: Omit<JobTransferProgress, 'stage' | 'bytesSent'> = {
      fileName: 'teste.pdf',
      uploadFileName: 'teste.pdf',
      totalBytes: 1000,
      elapsedMs: 2500,
    };

    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'preparing', bytesSent: 0 }))).toBe(
      '000%',
    );
    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'uploading', bytesSent: 500 }))).toBe(
      '043%',
    );
    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'uploading', bytesSent: 1000 }))).toBe(
      '085%',
    );
    expect(
      formatPercent3(computeOverallPercent({ ...base, stage: 'waiting_rip', bytesSent: 1000, attempt: 4 })),
    ).toBe('088%');
    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'configuring', bytesSent: 1000 }))).toBe(
      '096%',
    );
    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'printing', bytesSent: 1000 }))).toBe(
      '098%',
    );
    expect(formatPercent3(computeOverallPercent({ ...base, stage: 'done', bytesSent: 1000 }))).toBe(
      '100%',
    );
  });

  it('formata cronometro e linha completa do loader com estagio e barra', () => {
    expect(formatDurationClock(0)).toBe('00:00');
    expect(formatDurationClock(65_000)).toBe('01:05');

    const line = renderProgressLine(
      {
        stage: 'uploading',
        fileName: 'arquivo.pdf',
        uploadFileName: 'arquivo.pdf',
        bytesSent: 5 * 1024 * 1024,
        totalBytes: 10 * 1024 * 1024,
        elapsedMs: 2000,
      },
      0,
    );
    expect(line).toContain('043%');
    expect(line).toContain('00:02');
    expect(line).toContain('5.0/10.0 MB');
  });

  it('emite aviso de aguarde 000% -> 100% e conclui em 100% sem TTY', () => {
    const chunks: string[] = [];
    const loader = new TerminalProgressLoader(
      '134-2 - Kenji Hondo - longo.pdf',
      '134-2 - Kenji Hondo.pdf',
      false,
      (c) => chunks.push(c),
    );

    loader.update({ stage: 'uploading', bytesSent: 500, totalBytes: 1000 });
    loader.update({ stage: 'waiting_rip', bytesSent: 1000, totalBytes: 1000, attempt: 0 });
    loader.update({ stage: 'printing', printNow: true });
    loader.finish('✔ #101 | MBT | 4x0 | 1x | IMPRIMINDO');

    const output = chunks.join('');
    expect(output).toContain('Aguarde concluir (000% -> 100%)');
    expect(output).toContain('000%');
    expect(output).toContain('100%');
    expect(output).toContain('IMPRIMINDO');
  });
});
