import fs from 'node:fs/promises';
import path from 'node:path';

export const KONICA_HOLD_CONTAINER = 268435441;
export const KONICA_ACTIVE_CONTAINER = 268435440;
export const KONICA_FINISHED_CONTAINER = 268435444;

export interface KonicaSession {
  sessionId: string;
  viewId: number;
  userName: string;
}

export interface InputTrayInfo {
  trayId: string;
  MainPaperProfileIndex: number;
  MainPaperProfileName: string;
  TargetPaperSize: string;
  CustomTargetPaperSizeWidth: number;
  CustomTargetPaperSizeHeight: number;
  paperAmount: number;
  FeedDir: string;
  MediaTypeAuto: string;
  MediaWeightAuto: string;
}

export interface PaperProfileInfo {
  MainPaperProfileIndex: number;
  MainPaperProfileName: string;
  TargetPaperSize: string;
  CustomTargetPaperSizeWidth: number;
  CustomTargetPaperSizeHeight: number;
  FeedDir: string;
  MediaTypeAuto: string;
  MediaWeightAuto: string;
}

export interface FavoriteSettingSummary {
  id: number;
  name: string;
}

export interface PrintFeatures {
  [key: string]: unknown;
}

export interface JobDetailsResponse {
  printFeatures: PrintFeatures;
  pageSettings?: unknown[];
  autoInspectData?: unknown;
  [key: string]: unknown;
}

interface FcgiErrorResult {
  result?: {
    type?: string;
    details?: Array<{ code?: string | number; message?: string }>;
  };
}

function assertOkFcgi<T>(data: T & FcgiErrorResult, context: string): T {
  if (data && typeof data === 'object' && data.result?.type === 'error') {
    const details = JSON.stringify(data.result.details ?? data.result);
    throw new Error(`[Konica FCGI] Erro em ${context}: ${details}`);
  }
  return data;
}

export function matchesSubmittedJobName(jobName: string, fileName: string): boolean {
  if (!jobName) return false;
  const baseNameNoExt = fileName.replace(/\.pdf$/i, '');
  if (jobName === fileName || jobName === baseNameNoExt || jobName.includes(baseNameNoExt)) {
    return true;
  }
  // A Konica trunca nomes de job em 63 caracteres na fila Hold; aceita prefixo truncado.
  return jobName.length >= 30 && (fileName.startsWith(jobName) || baseNameNoExt.startsWith(jobName));
}

export class KonicaFcgiClient {
  private session: KonicaSession | null = null;

  constructor(
    public readonly baseUrl: string = process.env.KONICA_URL || 'http://192.168.234.68:30083',
    private readonly timeoutMs: number = Number(process.env.KONICA_TIMEOUT_MS) || 15_000,
  ) {}

  async login(userName: string): Promise<KonicaSession> {
    const reg = await this.rawGet<{ sessionId?: string; viewId?: number }>(
      '/register.fcgi?sessionId=-1&viewId=-1',
    );
    if (!reg.sessionId) {
      throw new Error('[Konica FCGI] register.fcgi não retornou sessionId.');
    }

    const session: KonicaSession = {
      sessionId: reg.sessionId,
      viewId: typeof reg.viewId === 'number' ? reg.viewId : 0,
      userName,
    };

    const body = new URLSearchParams({
      notauthuser: userName,
      sessionId: session.sessionId,
      viewId: String(session.viewId),
    });

    const res = await fetch(`${this.baseUrl}/sessionLogin.fcgi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`[Konica FCGI] sessionLogin.fcgi HTTP ${res.status}`);
    }
    const json = assertOkFcgi(await res.json(), 'sessionLogin.fcgi');
    if (json && typeof json === 'object' && 'canPrint' in json && json.canPrint === false) {
      throw new Error(`[Konica FCGI] Usuário "${userName}" sem permissão de impressão.`);
    }

    this.session = session;
    return session;
  }

  private requireSession(): KonicaSession {
    if (!this.session) {
      throw new Error('[Konica FCGI] Sessão não iniciada. Chame login() antes.');
    }
    return this.session;
  }

  private async rawGet<T>(pathWithQuery: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${pathWithQuery}`, {
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`[Konica FCGI] GET ${pathWithQuery} HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async get<T>(endpoint: string, params: Record<string, string | number> = {}): Promise<T> {
    const s = this.requireSession();
    const qs = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      sessionId: s.sessionId,
      viewId: String(s.viewId),
    });
    const data = await this.rawGet<T & FcgiErrorResult>(`${endpoint}?${qs.toString()}`);
    return assertOkFcgi(data, endpoint);
  }

  async post<T>(endpoint: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
    const s = this.requireSession();
    const body = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      sessionId: s.sessionId,
      viewId: String(s.viewId),
    });
    const res = await fetch(`${this.baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`[Konica FCGI] POST ${endpoint} HTTP ${res.status}`);
    }
    const data = (await res.json()) as T & FcgiErrorResult;
    return assertOkFcgi(data, endpoint);
  }

  async getDeviceTrays(): Promise<{ deviceName: string; trays: InputTrayInfo[] }> {
    const info = await this.get<{
      printerInformation?: { deviceName?: string; inputTrays?: InputTrayInfo[] };
    }>('/deviceInfo.fcgi');
    return {
      deviceName: info.printerInformation?.deviceName ?? 'Konica Minolta',
      trays: info.printerInformation?.inputTrays ?? [],
    };
  }

  async getPaperProfiles(): Promise<PaperProfileInfo[]> {
    const res = await this.get<{ paperProfileList?: PaperProfileInfo[] }>('/paperProfileList.fcgi');
    return res.paperProfileList ?? [];
  }

  async getPrintFeatureDefaults(): Promise<PrintFeatures> {
    const res = await this.get<{ printFeatures?: PrintFeatures }>('/printFeatureDefaults.fcgi');
    return res.printFeatures ?? {};
  }

  async getFavorites(): Promise<FavoriteSettingSummary[]> {
    const res = await this.get<{ favoriteSettings?: FavoriteSettingSummary[] }>(
      '/listFavoriteJobSettings.fcgi',
      { scope: 'all' },
    );
    return res.favoriteSettings ?? [];
  }

  async loadFavorite(id: number): Promise<JobDetailsResponse> {
    return this.get<JobDetailsResponse>('/loadFavoriteJobSettings.fcgi', { id, scope: 'all' });
  }

  async getHoldJobs(
    containerId: number = KONICA_HOLD_CONTAINER,
  ): Promise<Array<{ jobId: number; name: string; userName?: string; status?: string; notRiped?: string }>> {
    const res = await this.get<{
      jobList?: Array<{ jobId: number; name: string; userName?: string; status?: string; notRiped?: string }>;
      jobLists?: Array<{
        containerId: number;
        jobs?: Array<{ jobId: number; name: string; userName?: string; status?: string; notRiped?: string }>;
      }>;
    }>('/jobList.fcgi', { containerId });
    if (Array.isArray(res.jobLists)) {
      const target = res.jobLists.find((l) => l.containerId === containerId) ?? res.jobLists[0];
      return target?.jobs ?? [];
    }
    return res.jobList ?? [];
  }

  async submitPdf(
    filePath: string,
    containerId: number = KONICA_HOLD_CONTAINER,
    riped: boolean = false,
    uploadFileName?: string,
  ): Promise<number> {
    const s = this.requireSession();
    const beforeJobs = await this.getHoldJobs(containerId);
    const beforeIds = new Set(beforeJobs.map((j) => j.jobId));

    const bytes = await fs.readFile(filePath);
    const fileName = uploadFileName ?? path.basename(filePath).replace(/\.processing$/i, '');
    const blob = new Blob([bytes], { type: 'application/pdf' });

    const form = new FormData();
    form.append('containerId', String(containerId));
    form.append('riped', String(riped));
    form.append('sessionId', s.sessionId);
    form.append('viewId', String(s.viewId));
    form.append('file', blob, fileName);

    const res = await fetch(`${this.baseUrl}/jobSubmit.fcgi`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(Math.max(this.timeoutMs, 60_000)),
    });
    if (!res.ok) {
      throw new Error(`[Konica FCGI] jobSubmit.fcgi HTTP ${res.status}`);
    }
    assertOkFcgi<{ jobId?: number }>(await res.json(), 'jobSubmit.fcgi');

    // Após o upload, a Konica cria um ID temporário (10000xxxx) e após o RIP pode converter para xxxx.
    // Aguardamos o job aparecer estável na fila Hold antes de retornar o jobId final.
    for (let attempt = 0; attempt < 30; attempt++) {
      const jobs = await this.getHoldJobs(containerId);
      const candidates = jobs.filter(
        (j) => !beforeIds.has(j.jobId) && matchesSubmittedJobName(j.name, fileName),
      );
      const settled = candidates.find((j) => j.jobId < 100_000_000 && j.status !== 'riping');
      if (settled) {
        return settled.jobId;
      }
      if (candidates.length > 0 && attempt >= 20 && candidates[0].status !== 'riping') {
        return candidates[0].jobId;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    throw new Error(`[Konica FCGI] Upload aceito, mas jobId não apareceu na fila Hold para "${fileName}".`);
  }

  async getJobDetails(
    jobId: number,
    containerId: number = KONICA_HOLD_CONTAINER,
  ): Promise<JobDetailsResponse> {
    return this.get<JobDetailsResponse>('/jobDetails.fcgi', {
      containerId,
      defaultMeasureUnit: 'Metric',
      defaultPageSize: 'A4',
      jobId,
    });
  }

  async lockJobs(jobIds: number[], containerId: number = KONICA_HOLD_CONTAINER): Promise<void> {
    await this.post('/jobLock.fcgi', {
      action: 'lock',
      containerId,
      jobId: jobIds.join(','),
    });
  }

  async setJobDetailsAndUnlock(
    jobIds: number[],
    jobData: JobDetailsResponse,
    options: { containerId?: number; print?: boolean } = {},
  ): Promise<void> {
    const containerId = options.containerId ?? KONICA_HOLD_CONTAINER;
    const payload = structuredClone(jobData);
    if (payload.printFeatures?.PerfectBindPaperSize === 'Custom') {
      payload.printFeatures.PerfectBindPaperSize = 'CustomSize';
    }

    const params: Record<string, string | number | boolean> = {
      containerId,
      jobId: jobIds.join(','),
      jobData: JSON.stringify(payload),
    };
    if (options.print) {
      params.print = true;
    }
    await this.post('/setJobDetailsAndUnlock.fcgi', params);
  }

  async printHoldJobs(jobIds: number[], containerId: number = KONICA_HOLD_CONTAINER): Promise<void> {
    if (jobIds.length === 0) return;
    await this.lockJobs(jobIds, containerId);
    const endpoint = jobIds.length > 1 ? '/jobGroupPrintAndUnlock.fcgi' : '/jobPrintAndUnlock.fcgi';
    await this.post(endpoint, {
      containerId,
      jobId: jobIds.join(','),
    });
  }

  async deleteJobs(jobIds: number[], containerId: number = KONICA_HOLD_CONTAINER): Promise<void> {
    await this.post('/jobDelete.fcgi', {
      containerId,
      jobId: jobIds.join(','),
    });
  }
}
