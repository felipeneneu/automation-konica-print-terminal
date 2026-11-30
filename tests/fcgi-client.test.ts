import { describe, expect, it } from 'vitest';
import { matchesSubmittedJobName } from '../src/fcgi-client.js';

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
});
