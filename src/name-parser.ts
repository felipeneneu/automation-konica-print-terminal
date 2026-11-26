import path from 'node:path';
import type { InputTrayInfo, PaperProfileInfo } from './fcgi-client.js';

export interface ParsedJobHints {
  fileName: string;
  duplex: '4x4' | '4x0' | null;
  duplexSource: string | null;
  weightGrams: number | null;
  mediaKeyword: string | null;
  paperSizeHint: '330x480' | 'A4' | 'A3' | null;
  matchedProfile: PaperProfileInfo | null;
  matchedTray: InputTrayInfo | null;
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Extrai dicas de mídia, gramatura, tamanho e frente/verso a partir do nome do arquivo.
 * Ex.: "31679 - Jaqueline - Couche 250g - 4x4 - 100x240mm - 4un - OK.pdf"
 */
export function parseJobFileName(
  filePathOrName: string,
  profiles: PaperProfileInfo[],
  trays: InputTrayInfo[],
): ParsedJobHints {
  const fileName = path.basename(filePathOrName);
  const norm = normalizeText(fileName);

  // 1. Lados (4x4 / 4x0)
  let duplex: '4x4' | '4x0' | null = null;
  let duplexSource: string | null = null;
  if (/\b4\s*[x×]\s*4\b|\bduplex\b|\bfrente\s*e?\s*verso\b|\bf\/v\b/.test(norm)) {
    duplex = '4x4';
    duplexSource = '4x4';
  } else if (/\b4\s*[x×]\s*0\b|\b1\s*[x×]\s*0\b|\bsimplex\b|\bso\s*frente\b/.test(norm)) {
    duplex = '4x0';
    duplexSource = '4x0';
  }

  // 2. Gramatura explícita (ex.: 250g, 250 g, couche 250)
  let weightGrams: number | null = null;
  const gramMatch = norm.match(/\b(75|90|115|120|150|170|180|210|240|250|300|350)\s*g(?:r|ms?)?\b/);
  if (gramMatch) {
    weightGrams = Number(gramMatch[1]);
  } else {
    const coucheNum = norm.match(/\bcouche[r]?\s*(115|150|170|210|250|300)\b/);
    if (coucheNum) weightGrams = Number(coucheNum[1]);
  }

  // 3. Palavra-chave de mídia
  let mediaKeyword: string | null = null;
  if (/\badesivo\b/.test(norm)) mediaKeyword = 'adesivo';
  else if (/\bvinil\b/.test(norm)) mediaKeyword = 'vinil';
  else if (/\bpvc\b/.test(norm)) mediaKeyword = 'pvc';
  else if (/\bcouche[r]?\b/.test(norm)) mediaKeyword = 'couche';
  else if (/\bsulfite\b|\boffset\b/.test(norm)) mediaKeyword = 'sulfite';

  // 4. Tamanho de folha
  let paperSizeHint: '330x480' | 'A4' | 'A3' | null = null;
  if (/330\s*[x×]\s*480|33\s*[x×]\s*48|\bsra3\b/.test(norm)) {
    paperSizeHint = '330x480';
  } else if (/\ba3\b/.test(norm)) {
    paperSizeHint = 'A3';
  } else if (/\ba4\b/.test(norm)) {
    paperSizeHint = 'A4';
  }

  // 5. Match contra perfis da Konica (prioriza peso + mídia)
  let matchedProfile: PaperProfileInfo | null = null;
  if (profiles.length > 0 && (weightGrams !== null || mediaKeyword !== null)) {
    let bestScore = 0;
    for (const prof of profiles) {
      const pNorm = normalizeText(prof.MainPaperProfileName);
      let score = 0;
      if (weightGrams !== null && pNorm.includes(String(weightGrams))) {
        score += 5;
      }
      if (mediaKeyword && pNorm.includes(mediaKeyword === 'couche' ? 'couche' : mediaKeyword)) {
        score += 3;
      }
      if (score > bestScore) {
        bestScore = score;
        matchedProfile = prof;
      }
    }
  }

  // 6. Match contra bandejas carregadas agora
  let matchedTray: InputTrayInfo | null = null;
  if (matchedProfile) {
    matchedTray =
      trays.find((t) => t.MainPaperProfileIndex === matchedProfile!.MainPaperProfileIndex) ?? null;
  }
  if (!matchedTray && paperSizeHint === 'A4') {
    matchedTray = trays.find((t) => t.TargetPaperSize === 'A4') ?? null;
  }
  if (!matchedTray && paperSizeHint === '330x480') {
    matchedTray =
      trays.find(
        (t) => t.CustomTargetPaperSizeWidth === 330000 && t.CustomTargetPaperSizeHeight === 480000,
      ) ?? null;
  }

  return {
    fileName,
    duplex,
    duplexSource,
    weightGrams,
    mediaKeyword,
    paperSizeHint,
    matchedProfile,
    matchedTray,
  };
}
