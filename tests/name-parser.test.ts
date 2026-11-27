import { describe, expect, it } from 'vitest';
import type { InputTrayInfo, PaperProfileInfo } from '../src/fcgi-client.js';
import { parseJobFileName } from '../src/name-parser.js';
import { parseDroppedPaths } from '../src/index.js';

const MOCK_PROFILES: PaperProfileInfo[] = [
  {
    MainPaperProfileIndex: 1,
    MainPaperProfileName: 'Coucher 250G',
    TargetPaperSize: 'NoSet',
    CustomTargetPaperSizeWidth: 0,
    CustomTargetPaperSizeHeight: 0,
    FeedDir: 'Auto',
    MediaTypeAuto: 'CoatedG',
    MediaWeightAuto: 'Thick8',
  },
  {
    MainPaperProfileIndex: 2,
    MainPaperProfileName: 'Coucher 300G',
    TargetPaperSize: 'NoSet',
    CustomTargetPaperSizeWidth: 0,
    CustomTargetPaperSizeHeight: 0,
    FeedDir: 'Auto',
    MediaTypeAuto: 'CoatedG',
    MediaWeightAuto: 'Thick9',
  },
];

const MOCK_TRAYS: InputTrayInfo[] = [
  {
    trayId: 'MBT',
    MainPaperProfileIndex: 1,
    MainPaperProfileName: 'Coucher 250G',
    TargetPaperSize: 'Custom',
    CustomTargetPaperSizeWidth: 330000,
    CustomTargetPaperSizeHeight: 480000,
    paperAmount: 100,
    FeedDir: 'ShortEdge',
    MediaTypeAuto: 'CoatedG',
    MediaWeightAuto: 'Thick8',
  },
];

describe('konica-cli parseJobFileName', () => {
  it('detecta Couche 250g, 4x4 e bandeja MBT em nome real da fila Hold', () => {
    const res = parseJobFileName(
      '31679 - Jaqueline - Couche 250g - 4x4 - 100x240mm - 4un - OK -.pdf',
      MOCK_PROFILES,
      MOCK_TRAYS,
    );
    expect(res.duplex).toBe('4x4');
    expect(res.weightGrams).toBe(250);
    expect(res.matchedProfile?.MainPaperProfileIndex).toBe(1);
    expect(res.matchedTray?.trayId).toBe('MBT');
  });

  it('detecta Flyer 4x0 em Couche 250g', () => {
    const res = parseJobFileName(
      '31764 - Monike Luize - Flyer - 150x210 - 4x0 - couche 250g.PDF',
      MOCK_PROFILES,
      MOCK_TRAYS,
    );
    expect(res.duplex).toBe('4x0');
    expect(res.matchedProfile?.MainPaperProfileIndex).toBe(1);
  });

  it('detecta 300g mesmo sem palavra couche', () => {
    const res = parseJobFileName(
      '31763 - Natalia Barro Canal - Cartaz 10x15 - 300g - OK2.pdf',
      MOCK_PROFILES,
      MOCK_TRAYS,
    );
    expect(res.weightGrams).toBe(300);
    expect(res.matchedProfile?.MainPaperProfileIndex).toBe(2);
    expect(res.matchedTray).toBeNull();
  });

  it('detecta copias (10x, 50copias, 25cp) sem confundir com unidades (100un) ou dimensoes (10x15)', () => {
    expect(parseJobFileName('31679 - Cartao - 10x.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBe(10);
    expect(parseJobFileName('31679 - Cartao - x25.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBe(25);
    expect(parseJobFileName('31679 - Cartao - 50copias.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBe(50);
    expect(parseJobFileName('31679 - Cartao - 12cp.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBe(12);
    expect(parseJobFileName('31679 - Cartao - 100un.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBeNull();
    expect(parseJobFileName('31679 - Cartaz 10x15 - 300g.pdf', MOCK_PROFILES, MOCK_TRAYS).copies).toBeNull();
  });

  it('detecta overrides de acao, giro, cor, acabamento, layout e orientacao', () => {
    const res = parseJobFileName(
      '31800 - Livreto - [PRINT] - borda curta - pb - facedown - booklet - paisagem.pdf',
      MOCK_PROFILES,
      MOCK_TRAYS,
    );
    expect(res.printOverride).toBe(true);
    expect(res.binding).toBe('Top');
    expect(res.colorMode).toBe('Grayscale');
    expect(res.faceUp).toBe(false);
    expect(res.layout).toBe('Booklet');
    expect(res.orientation).toBe('Land');

    const holdRes = parseJobFileName('31801 - Flyer - [HOLD] - color - faceup.pdf', MOCK_PROFILES, MOCK_TRAYS);
    expect(holdRes.printOverride).toBe(false);
    expect(holdRes.colorMode).toBe('Color');
    expect(holdRes.faceUp).toBe(true);
  });
});

describe('konica-cli parseDroppedPaths', () => {
  it('separa mÃºltiplos caminhos com aspas e prefixo & do PowerShell', () => {
    const paths = parseDroppedPaths(
      `& "C:\\Trabalhos\\arte 1.pdf" "C:\\Trabalhos\\arte 2.pdf" C:\\sem_espaco.pdf`,
    );
    expect(paths).toEqual([
      'C:\\Trabalhos\\arte 1.pdf',
      'C:\\Trabalhos\\arte 2.pdf',
      'C:\\sem_espaco.pdf',
    ]);
  });
});
