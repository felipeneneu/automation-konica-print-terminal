import fs from 'node:fs/promises';
import type {
  InputTrayInfo,
  JobDetailsResponse,
  PaperProfileInfo,
  PrintFeatures,
} from './fcgi-client.js';

export interface ScriptConfig {
  user?: string;
  tray?: string;
  paperProfile?: string | number;
  duplex?: '4x4' | '4x0';
  binding?: 'Left' | 'Right' | 'Top';
  copies?: number;
  colorMode?: 'Auto' | 'Color' | 'Grayscale';
  faceUp?: boolean;
  layout?: 'None' | 'Booklet' | 'NUp';
  orientation?: 'Port' | 'Land';
  print?: boolean;
}

export interface JobConfigChoice {
  tray: InputTrayInfo | null;
  profile: PaperProfileInfo | null;
  duplex: '4x4' | '4x0';
  binding: 'Left' | 'Right' | 'Top';
  copies: number;
  colorMode: 'Auto' | 'Color' | 'Grayscale';
  faceUp: boolean;
  layout: 'None' | 'Booklet' | 'NUp';
  orientation: 'Port' | 'Land';
  printNow: boolean;
}

export async function loadScriptConfig(filePath: string): Promise<ScriptConfig> {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as ScriptConfig;
}

/**
 * Aplica as escolhas do operador sobre o jobData real do job (ou defaults)
 * mantendo compatibilidade com o controlador IC-607.
 */
export function buildConfiguredJobData(
  baseJob: JobDetailsResponse,
  choice: JobConfigChoice,
): JobDetailsResponse {
  const next = structuredClone(baseJob);
  const pf: PrintFeatures = next.printFeatures ?? {};
  next.printFeatures = pf;

  // Cópias, Cor, Finishing Face-Up e Layout
  pf.NumCopies = Math.max(1, Math.floor(choice.copies));
  pf.ColorMode = choice.colorMode;
  pf.FaceUp = choice.faceUp ? 'True' : 'False';
  pf.Layout = choice.layout;
  pf.Orientation = choice.orientation;

  // Frente e verso (4x0 usa Top bind por padrão; 4x4 usa Right bind por padrão)
  pf.Binding = choice.binding;
  if (choice.duplex === '4x4') {
    pf.Duplex = 'True';
  } else {
    pf.Duplex = 'False';
  }

  // Bandeja selecionada (preserva o tamanho real do PDF se já definido no job)
  if (choice.tray) {
    pf.InputSlot = choice.tray.trayId;
    if (!pf.TargetPaperSize || pf.TargetPaperSize === 'NoSet') {
      pf.TargetPaperSize = choice.tray.TargetPaperSize;
      if (choice.tray.TargetPaperSize === 'Custom') {
        pf.CustomTargetPaperSizeWidth = choice.tray.CustomTargetPaperSizeWidth;
        pf.CustomTargetPaperSizeHeight = choice.tray.CustomTargetPaperSizeHeight;
      }
    }
    if (choice.tray.FeedDir && choice.tray.FeedDir !== 'Auto') {
      pf.FeedDir = choice.tray.FeedDir;
    }
  }

  // Perfil de papel (campo real do controlador: MainPaperProfileIndex)
  const profile = choice.profile;
  if (profile) {
    pf.MainPaperProfileIndex = profile.MainPaperProfileIndex;
    pf.mainPaperProfileName = profile.MainPaperProfileName;
    pf.MediaTypeAuto = profile.MediaTypeAuto;
    pf.MediaWeightAuto = profile.MediaWeightAuto;
    if (choice.tray) {
      const trayKey = choice.tray.trayId;
      pf[`PaperProfileIndex${trayKey}`] = profile.MainPaperProfileIndex;
      pf[`MediaType${trayKey}`] = profile.MediaTypeAuto;
      pf[`MediaWeight${trayKey}`] = profile.MediaWeightAuto;
    }
    if (!choice.tray && profile.TargetPaperSize && profile.TargetPaperSize !== 'NoSet') {
      pf.TargetPaperSize = profile.TargetPaperSize;
      if (profile.TargetPaperSize === 'Custom') {
        pf.CustomTargetPaperSizeWidth = profile.CustomTargetPaperSizeWidth;
        pf.CustomTargetPaperSizeHeight = profile.CustomTargetPaperSizeHeight;
      }
    }
  } else if (choice.tray && choice.tray.MainPaperProfileIndex > 0) {
    pf.MainPaperProfileIndex = choice.tray.MainPaperProfileIndex;
    pf.mainPaperProfileName = choice.tray.MainPaperProfileName;
  }

  return next;
}
