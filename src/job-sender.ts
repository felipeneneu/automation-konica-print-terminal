import type { KonicaFcgiClient } from './fcgi-client.js';
import { buildPrinterUploadFileName } from './name-parser.js';
import { buildConfiguredJobData, type JobConfigChoice } from './presets.js';
import { TerminalProgressLoader } from './progress-loader.js';

export interface SendJobResult {
  jobId: number;
  uploadFileName: string;
  elapsedMs: number;
}

/**
 * Executa envio streaming + polling RIP + configuração + disparo de impressão/Hold
 * exibindo o loader visual 000% -> 100% do início ao fim.
 */
export async function sendConfiguredJobWithLoader(
  client: KonicaFcgiClient,
  sourceFilePath: string,
  displayFileName: string,
  choice: JobConfigChoice,
): Promise<SendJobResult> {
  const uploadFileName = buildPrinterUploadFileName(displayFileName);
  const loader = new TerminalProgressLoader(displayFileName, uploadFileName);

  try {
    const jobId = await client.submitPdf(
      sourceFilePath,
      undefined,
      false,
      uploadFileName,
      (progress) => {
        loader.update({ ...progress, printNow: choice.printNow });
      },
    );

    loader.update({
      stage: 'configuring',
      jobId,
      printNow: choice.printNow,
    });
    const details = await client.getJobDetails(jobId);
    await client.lockJobs([jobId]);
    const updated = buildConfiguredJobData(details, choice);

    loader.update({
      stage: 'printing',
      jobId,
      printNow: choice.printNow,
    });
    await client.setJobDetailsAndUnlock([jobId], updated, { print: choice.printNow });

    const summary = `✔ #${jobId} | ${choice.tray?.trayId ?? 'MBT'} | ${choice.duplex} | ${choice.copies}x | ${choice.printNow ? 'IMPRIMINDO' : 'HOLD'}`;
    const elapsedMs = loader.finish(summary);
    return { jobId, uploadFileName, elapsedMs };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    loader.fail(msg);
    throw err;
  }
}
