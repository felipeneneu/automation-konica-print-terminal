import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KonicaFcgiClient, matchesSubmittedJobName } from '../src/fcgi-client.js';
import type { JobTransferProgress } from '../src/progress-loader.js';

const tempDirs: string[] = [];
const activeServers: http.Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('matchesSubmittedJobName', () => {
  it('casa o caso real com nome de 70 caracteres truncado pela Konica em 63 caracteres', () => {
    const fileName = '137-1 - Sandocument - LM Cadeiras - 4x0 - Couche 250g - x4 --print.pdf';
    const konicaName = '137-1 - Sandocument - LM Cadeiras - 4x0 - Couche 250g - x4 --pr';
    expect(konicaName.length).toBe(63);
    expect(matchesSubmittedJobName(konicaName, fileName)).toBe(true);
  });

  it('casa outros nomes reais truncados em 63 caracteres na fila Hold', () => {
    expect(
      matchesSubmittedJobName(
        '31781 - Jaqueline - Adesivo Couche - 70x50mm - 4x0 - x1 --print',
        '31781 - Jaqueline - Adesivo Couche - 70x50mm - 4x0 - x1 --print.pdf',
      ),
    ).toBe(true);

    expect(
      matchesSubmittedJobName(
        '31779 - Gabriela - Tags 5x5cm - 4x0 - couche 250g - x1 --print.',
        '31779 - Gabriela - Tags 5x5cm - 4x0 - couche 250g - x1 --print.pdf',
      ),
    ).toBe(true);
  });

  it('casa nome exato com ou sem extensao .pdf', () => {
    expect(matchesSubmittedJobName('pedido.pdf', 'pedido.pdf')).toBe(true);
    expect(matchesSubmittedJobName('pedido', 'pedido.pdf')).toBe(true);
    expect(matchesSubmittedJobName('PREFIX_pedido_123', 'pedido.pdf')).toBe(true);
  });

  it('rejeita nomes vazios, nao relacionados ou prefixos curtos ambiguos', () => {
    expect(matchesSubmittedJobName('', 'pedido.pdf')).toBe(false);
    expect(
      matchesSubmittedJobName(
        '31789 - Jaqueline - A3 - 4x0 - x1 - couche 300g --print.pdf',
        '137-1 - Sandocument - LM Cadeiras - 4x0 - Couche 250g - x4 --print.pdf',
      ),
    ).toBe(false);
    expect(
      matchesSubmittedJobName(
        '137-1 - Sandocument',
        '137-1 - Sandocument - LM Cadeiras - 4x0 - Couche 250g - x4 --print.pdf',
      ),
    ).toBe(false);
  });

  it('casa nomes com acentos normalizados na impressora', () => {
    expect(
      matchesSubmittedJobName(
        '31810 - Joao & Maria Confeccoes',
        '31810 - João & Maria Confecções.pdf',
      ),
    ).toBe(true);
  });
});

describe('KonicaFcgiClient submitPdf streaming & nome curto', () => {
  it('envia nome sanitizado <= 60 chars, emite progresso de upload/RIP e retorna jobId final', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'konica-submit-'));
    tempDirs.push(tmp);

    const longName =
      '134-2 - Kenji Hondo - Impressao em Vinil Fassonon v2 320x460 · x3un · entrega em rolo (sem acabamento) - Impressao - v1.pdf';
    const pdfPath = path.join(tmp, longName);
    const payload = Buffer.alloc(256 * 1024, 0x41);
    await fs.writeFile(pdfPath, payload);

    let capturedFilename = '';
    let jobListCalls = 0;

    const server = http.createServer((req, res) => {
      const url = req.url ?? '';
      if (url.startsWith('/register.fcgi')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ sessionId: 'sess-1', viewId: 1 }));
        return;
      }
      if (url.startsWith('/sessionLogin.fcgi')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ result: { type: 'ok' }, canPrint: true }));
        return;
      }
      if (url.startsWith('/jobList.fcgi')) {
        jobListCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const jobs =
          jobListCalls <= 1
            ? []
            : [{ jobId: 4242, name: capturedFilename.replace(/\.pdf$/i, ''), status: 'wait' }];
        res.end(JSON.stringify({ jobLists: [{ containerId: 268435441, jobs }] }));
        return;
      }
      if (url.startsWith('/jobSubmit.fcgi')) {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const body = Buffer.concat(chunks).toString('latin1');
          const match = body.match(/name="file"; filename="([^"]+)"/);
          capturedFilename = match?.[1] ?? '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ result: { type: 'ok' }, jobId: 100004242 }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    activeServers.push(server);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    const client = new KonicaFcgiClient(`http://127.0.0.1:${port}`, 5000);
    await client.login('automation pro');

    const events: JobTransferProgress[] = [];
    const jobId = await client.submitPdf(pdfPath, undefined, false, undefined, (p) => {
      events.push(p);
    });

    expect(jobId).toBe(4242);
    expect(capturedFilename.length).toBeGreaterThan(10);
    expect(capturedFilename.length).toBeLessThanOrEqual(60);
    expect(capturedFilename).not.toContain('·');
    expect(events.some((e) => e.stage === 'preparing')).toBe(true);
    expect(events.some((e) => e.stage === 'uploading' && e.bytesSent > 0)).toBe(true);
    expect(events.some((e) => e.stage === 'uploading' && e.bytesSent === payload.length)).toBe(true);
    expect(events.some((e) => e.stage === 'waiting_rip')).toBe(true);
  });
});
