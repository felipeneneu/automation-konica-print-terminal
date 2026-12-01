import crypto from 'node:crypto';
import path from 'node:path';
import type { InputTrayInfo, PaperProfileInfo } from './fcgi-client.js';

export interface ParsedJobHints {
  fileName: string;
  cleanJobName: string;
  duplex: '4x4' | '4x0' | null;
  duplexSource: string | null;
  weightGrams: number | null;
  mediaKeyword: string | null;
  paperSizeHint: '330x480' | 'A4' | 'A3' | null;
  customDimensionsMm: { width: number; height: number } | null;
  matchedProfile: PaperProfileInfo | null;
  matchedTray: InputTrayInfo | null;
  copies: number | null;
  printOverride: boolean | null;
  binding: 'Left' | 'Right' | 'Top' | null;
  colorMode: 'Auto' | 'Color' | 'Grayscale' | null;
  faceUp: boolean | null;
  layout: 'None' | 'Booklet' | 'NUp' | null;
  orientation: 'Port' | 'Land' | null;
}

const KONICA_SAFE_MAX_NAME_LENGTH = 60;

/**
 * Padrões de parâmetros operacionais embutidos no nome do PDF que devem ser
 * extraídos antes e removidos do nome enviado para a Konica.
 */
const PARAMETER_STRIP_PATTERNS: RegExp[] = [
  /\[(?:print|imprimir|hold)\]/gi,
  /--(?:print|hold)\b/gi,
  /\b4\s*[x×]\s*4\b|\b4\s*[x×]\s*0\b|\b1\s*[x×]\s*0\b/gi,
  /\b(?:duplex|simplex|frente\s*e?\s*verso|so\s*frente|f\/v)\b/gi,
  /\bcouche[r]?\s*(?:75|90|115|120|150|170|180|210|240|250|300|350)\s*(?:g(?:r|ms?)?)?\b/gi,
  /\b(?:75|90|115|120|150|170|180|210|240|250|300|350)\s*g(?:r|ms?)?\b/gi,
  /\b(?:adesivo|vinil|pvc|couche[r]?|sulfite|offset)\b/gi,
  /\b\d{1,5}\s*(?:copias?|cp)\b/gi,
  /\bx?\d{1,5}\s*un(?:id(?:ades?)?)?\b/gi,
  /(?:^|[\s\-_·])(?:\d{1,5}x|x\d{1,5})(?=[\s\-_·.]|$)/gi,
  /\b\d{1,4}\s*[x×]\s*\d{1,4}\s*(?:mm|cm)\b/gi,
  /\b\d{2,4}\s*[x×]\s*\d{2,4}\b/gi,
  /\b(?:sra3|a3|a4)\b/gi,
  /\bborda\s*(?:curta|direita|longa|esquerda)\b/gi,
  /\b(?:face\s*down|facedown|face\s*up|faceup)\b/gi,
  /\b(?:booklet|livreto|n-up|nup)\b/gi,
  /\b(?:paisagem|landscape|retrato|portrait)\b/gi,
  /\b(?:p&b|pb|grayscale|preto\s*e?\s*branco)\b/gi,
];

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeText(value: string): string {
  return stripDiacritics(value).toLowerCase();
}

function cleanSeparators(value: string): string {
  return value
    .replace(/\s*-\s*(?:-\s*)+/g, ' - ')
    .replace(/^[\s\-_.]+|[\s\-_.]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function truncateAtWordBoundary(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  const slice = value.slice(0, maxLen).trimEnd();
  const lastSpace = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('-'));
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return slice.slice(0, lastSpace).replace(/[\s\-_.]+$/g, '').trim();
  }
  return slice.replace(/[\s\-_.]+$/g, '').trim();
}

/**
 * Separa os parâmetros de impressão via regex e gera um nome curto, ASCII-seguro
 * e único (<= 60 chars com `.pdf`) para enviar à Konica sem estourar o limite de 63 bytes/chars.
 */
export function buildPrinterUploadFileName(
  filePathOrName: string,
  maxLength: number = KONICA_SAFE_MAX_NAME_LENGTH,
): string {
  const originalBase = path.basename(filePathOrName).replace(/\.processing$/i, '');
  const rawBaseNoExt = originalBase.replace(/\.pdf$/i, '');

  // Preserva letra/espaço ASCII, converte separadores exóticos (·, •, —, –) para hífen
  let cleaned = stripDiacritics(rawBaseNoExt)
    .replace(/[·•–—|]/g, ' - ')
    .replace(/[^A-Za-z0-9\s._\-()]/g, ' ');

  for (const pattern of PARAMETER_STRIP_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }
  cleaned = cleanSeparators(cleaned);

  // Se após remover parâmetros ainda ultrapassar o limite, remove observações entre parênteses e sufixos "- OK"/"- v1"
  const safeMaxBase = Math.max(12, maxLength - 4);
  if (cleaned.length > safeMaxBase) {
    cleaned = cleaned
      .replace(/\([^)]*\)/g, ' ')
      .replace(/(?:^|\s-\s)(?:ok\d*|v\d+)\b/gi, ' ');
    cleaned = cleanSeparators(cleaned);
  }

  if (!cleaned) {
    cleaned = cleanSeparators(
      stripDiacritics(rawBaseNoExt)
        .replace(/[·•–—|]/g, ' - ')
        .replace(/[^A-Za-z0-9\s._\-()]/g, ' '),
    );
  }
  if (!cleaned) {
    cleaned = 'job';
  }

  if (cleaned.length <= safeMaxBase) {
    return `${cleaned}.pdf`;
  }

  const shortHash = crypto.createHash('sha1').update(originalBase).digest('hex').slice(0, 4);
  const suffix = ` - ${shortHash}`;
  const head = truncateAtWordBoundary(cleaned, Math.max(8, safeMaxBase - suffix.length));
  const finalBase = head ? `${head}${suffix}` : `job${suffix}`;
  return `${finalBase}.pdf`;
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
  const fileName = path.basename(filePathOrName).replace(/\.processing$/i, '');
  const cleanJobName = buildPrinterUploadFileName(fileName);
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

  let customDimensionsMm: { width: number; height: number } | null = null;
  const dimMatch = norm.match(/\b(\d{3})\s*[x×]\s*(\d{3})(?:\s*mm)?\b/);
  if (dimMatch) {
    const w = Number(dimMatch[1]);
    const h = Number(dimMatch[2]);
    if (w >= 200 && h >= 200) {
      customDimensionsMm = { width: w, height: h };
    }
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
  if (!matchedTray && paperSizeHint === 'A3') {
    matchedTray = trays.find((t) => t.TargetPaperSize === 'A3') ?? null;
  }
  if (!matchedTray && paperSizeHint === '330x480') {
    matchedTray =
      trays.find(
        (t) => t.CustomTargetPaperSizeWidth === 330000 && t.CustomTargetPaperSizeHeight === 480000,
      ) ?? null;
  }
  if (!matchedTray && customDimensionsMm) {
    const wUm = customDimensionsMm.width * 1000;
    const hUm = customDimensionsMm.height * 1000;
    matchedTray =
      trays.find(
        (t) =>
          (t.CustomTargetPaperSizeWidth === wUm && t.CustomTargetPaperSizeHeight === hUm) ||
          (t.CustomTargetPaperSizeWidth === hUm && t.CustomTargetPaperSizeHeight === wUm),
      ) ?? null;
  }

  // 7. Cópias explícitas (ex.: 10x, x25, 50copias, 12cp) — ignora 100un/x3un e dimensões 10x15
  let copies: number | null = null;
  const sepNorm = norm.replace(/[·•–—|]/g, ' ');
  const copiesExplicit = sepNorm.match(/(?:^|[\s\-_])(\d{1,5})\s*(?:copias?|cp)\b/);
  const copiesSuffixX = sepNorm.match(/(?:^|[\s\-_])(\d{1,5})x(?=[\s\-_.]|$)/);
  const copiesPrefixX = sepNorm.match(/(?:^|[\s\-_])x(\d{1,5})(?=[\s\-_.]|$)/);
  const rawCopies = copiesExplicit?.[1] ?? copiesSuffixX?.[1] ?? copiesPrefixX?.[1];
  if (rawCopies) {
    const parsed = Number(rawCopies);
    if (Number.isInteger(parsed) && parsed >= 1) copies = parsed;
  }

  // 8. Ação direta ([PRINT] / [IMPRIMIR] / --print vs [HOLD])
  let printOverride: boolean | null = null;
  if (/\[(?:print|imprimir)\]|--print\b/.test(norm)) {
    printOverride = true;
  } else if (/\[hold\]|--hold\b/.test(norm)) {
    printOverride = false;
  }

  // 9. Giro (Binding), Cor, Acabamento, Layout e Orientação
  let binding: 'Left' | 'Right' | 'Top' | null = null;
  if (/\bborda\s*curta\b|\btop\b/.test(norm)) {
    binding = 'Top';
  } else if (/\bborda\s*direita\b|\bright\b/.test(norm)) {
    binding = 'Right';
  } else if (/\bborda\s*longa\b|\bborda\s*esquerda\b|\bleft\b/.test(norm)) {
    binding = 'Left';
  }

  let colorMode: 'Auto' | 'Color' | 'Grayscale' | null = null;
  if (/\bp&?b\b|\bmono\b|\bgrayscale\b|\bpreto\s*e?\s*branco\b/.test(norm)) {
    colorMode = 'Grayscale';
  } else if (/\bcolor(?:ido)?\b|\bcor\b/.test(norm)) {
    colorMode = 'Color';
  }

  let faceUp: boolean | null = null;
  if (/\bfacedown\b|\bface\s*down\b/.test(norm)) {
    faceUp = false;
  } else if (/\bfaceup\b|\bface\s*up\b/.test(norm)) {
    faceUp = true;
  }

  let layout: 'None' | 'Booklet' | 'NUp' | null = null;
  if (/\bbooklet\b|\blivreto\b/.test(norm)) {
    layout = 'Booklet';
  } else if (/\bnup\b|\bn-up\b/.test(norm)) {
    layout = 'NUp';
  }

  let orientation: 'Port' | 'Land' | null = null;
  if (/\bpaisagem\b|\bland(?:scape)?\b/.test(norm)) {
    orientation = 'Land';
  } else if (/\bretrato\b|\bport(?:rait)?\b/.test(norm)) {
    orientation = 'Port';
  }

  return {
    fileName,
    cleanJobName,
    duplex,
    duplexSource,
    weightGrams,
    mediaKeyword,
    paperSizeHint,
    customDimensionsMm,
    matchedProfile,
    matchedTray,
    copies,
    printOverride,
    binding,
    colorMode,
    faceUp,
    layout,
    orientation,
  };
}
