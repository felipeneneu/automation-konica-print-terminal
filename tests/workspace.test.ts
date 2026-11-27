import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { InputTrayInfo, PaperProfileInfo } from '../src/fcgi-client.js';
import {
  bootstrapWorkspace,
  clearHotfolderArea,
  resolveFolderJobChoice,
  syncProfileFolders,
  type FolderPreset,
} from '../src/workspace.js';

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
  {
    MainPaperProfileIndex: 3,
    MainPaperProfileName: 'Adesivo',
    TargetPaperSize: 'NoSet',
    CustomTargetPaperSizeWidth: 0,
    CustomTargetPaperSizeHeight: 0,
    FeedDir: 'Auto',
    MediaTypeAuto: 'CoatedG',
    MediaWeightAuto: 'Thick7',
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

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('workspace bootstrap & preset resolution', () => {
  it('cria presets.json, GUIA-VARIACOES.md e todas as subpastas padrao sem sobrescrever presets existente', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'konica-ws-'));
    tempDirs.push(tmp);

    const first = await bootstrapWorkspace(tmp);
    expect(first.presets.user).toBe('automation pro');
    expect(first.presets.folders.length).toBeGreaterThanOrEqual(6);

    for (const folder of first.presets.folders) {
      const stat = await fs.stat(path.join(tmp, 'hotfolder', folder.folder));
      expect(stat.isDirectory()).toBe(true);
    }
    expect((await fs.stat(path.join(tmp, 'hotfolder', '_enviados'))).isDirectory()).toBe(true);
    expect((await fs.stat(path.join(tmp, 'hotfolder', '_erro'))).isDirectory()).toBe(true);
    expect((await fs.stat(path.join(tmp, 'GUIA-VARIACOES.md'))).isFile()).toBe(true);

    // Simula customização do operador em presets.json
    const customPresets = {
      ...first.presets,
      user: 'automation pro pc2',
    };
    await fs.writeFile(path.join(tmp, 'presets.json'), JSON.stringify(customPresets, null, 2), 'utf8');

    const second = await bootstrapWorkspace(tmp);
    expect(second.presets.user).toBe('automation pro pc2');
  });

  it('resolve pasta fixa com override de copias e [PRINT] pelo nome', () => {
    const fixedPreset: FolderPreset = {
      folder: '01-MBT-Couche250-4x4-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Coucher 250G',
      duplex: '4x4',
      binding: 'Left',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    };

    const resolved = resolveFolderJobChoice(
      '31679 - Cartao - 15x - [PRINT] - borda curta.pdf',
      fixedPreset,
      MOCK_TRAYS,
      MOCK_PROFILES,
    );

    expect(resolved.choice.tray?.trayId).toBe('MBT');
    expect(resolved.choice.profile?.MainPaperProfileIndex).toBe(1);
    expect(resolved.choice.duplex).toBe('4x4');
    expect(resolved.choice.copies).toBe(15);
    expect(resolved.choice.printNow).toBe(true);
    expect(resolved.choice.binding).toBe('Top');
    expect(resolved.trayMismatchWarning).toBeNull();
  });

  it('gera aviso nao-bloqueante quando MBT esta com papel diferente do pedido', () => {
    const fixedPreset: FolderPreset = {
      folder: '03-MBT-Couche300-4x0-Hold',
      mode: 'fixed',
      tray: 'MBT',
      paperProfile: 'Coucher 300G',
      duplex: '4x0',
      binding: 'Left',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    };

    const resolved = resolveFolderJobChoice(
      '31763 - Cartaz.pdf',
      fixedPreset,
      MOCK_TRAYS,
      MOCK_PROFILES,
    );

    expect(resolved.choice.profile?.MainPaperProfileIndex).toBe(2);
    expect(resolved.choice.tray?.trayId).toBe('MBT');
    expect(resolved.trayMismatchWarning).toContain('Coucher 250G');
    expect(resolved.trayMismatchWarning).toContain('Coucher 300G');
  });

  it('aplica Top bind por padrao em 4x0 e Right bind por padrao em 4x4 no modo auto', () => {
    const autoPreset: FolderPreset = {
      folder: '00-MBT-Auto-Hold',
      mode: 'auto',
      tray: 'MBT',
      duplex: '4x0',
      copies: 1,
      colorMode: 'Auto',
      faceUp: true,
      layout: 'None',
      orientation: 'Port',
      print: false,
    };

    const simplex = resolveFolderJobChoice('31782 - Etiqueta - adesivo.pdf', autoPreset, MOCK_TRAYS, MOCK_PROFILES);
    expect(simplex.choice.duplex).toBe('4x0');
    expect(simplex.choice.binding).toBe('Top');

    const duplex = resolveFolderJobChoice('31783 - Cartao - 4x4 - couche 250g.pdf', autoPreset, MOCK_TRAYS, MOCK_PROFILES);
    expect(duplex.choice.duplex).toBe('4x4');
    expect(duplex.choice.binding).toBe('Right');
  });

  it('sincroniza pastas MBT-<Perfil> para todos os perfis da Konica e limpa erros/hotfolder', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'konica-sync-'));
    tempDirs.push(tmp);

    const ws = await bootstrapWorkspace(tmp);
    const extraProfiles: PaperProfileInfo[] = [
      ...MOCK_PROFILES,
      {
        MainPaperProfileIndex: 4,
        MainPaperProfileName: 'Sulfite 90G',
        TargetPaperSize: 'A4',
        CustomTargetPaperSizeWidth: 0,
        CustomTargetPaperSizeHeight: 0,
        FeedDir: 'Auto',
        MediaTypeAuto: 'Plain',
        MediaWeightAuto: 'Normal',
      },
    ];

    const allFolders = await syncProfileFolders(ws, extraProfiles);
    const sulfiteFolder = allFolders.find((f) => f.folder === 'MBT-Sulfite 90G');
    expect(sulfiteFolder).toBeDefined();
    expect(sulfiteFolder?.mode).toBe('profile');
    expect((await fs.stat(path.join(ws.hotfolderDir, 'MBT-Sulfite 90G'))).isDirectory()).toBe(true);

    // Em modo profile, 4x4 no nome vira duplex + Right bind
    const resolved = resolveFolderJobChoice('contrato - 4x4.pdf', sulfiteFolder!, MOCK_TRAYS, extraProfiles);
    expect(resolved.choice.profile?.MainPaperProfileName).toBe('Sulfite 90G');
    expect(resolved.choice.duplex).toBe('4x4');
    expect(resolved.choice.binding).toBe('Right');

    // Limpeza de _erro e pendentes
    await fs.writeFile(path.join(ws.errorDir, 'falha.pdf'), 'x', 'utf8');
    await fs.writeFile(path.join(ws.hotfolderDir, 'MBT-Sulfite 90G', 'pendente.pdf'), 'x', 'utf8');
    expect(await clearHotfolderArea(ws, allFolders, 'errors')).toBe(1);
    expect(await clearHotfolderArea(ws, allFolders, 'pending')).toBe(1);
  });
});
