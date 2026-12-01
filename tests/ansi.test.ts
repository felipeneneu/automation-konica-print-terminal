import { describe, expect, it } from 'vitest';
import {
  badge,
  boxBottom,
  boxRow,
  boxTop,
  renderPaperBar,
  stripAnsi,
  style,
  truncateVisual,
  visualLength,
} from '../src/ui/ansi.js';

describe('ui/ansi', () => {
  it('calcula visualLength ignorando sequências ANSI', () => {
    const colored = style.brightCyan('Konica C4065', true);
    expect(stripAnsi(colored)).toBe('Konica C4065');
    expect(visualLength(colored)).toBe(12);
  });

  it('trunca textos longos com reticências sem ultrapassar maxWidth', () => {
    const longText = 'MBT-Superfine i-tone Eggshell White 80 Text Mohawk';
    const truncated = truncateVisual(longText, 24);
    expect(visualLength(truncated)).toBe(24);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('alinha boxRow exatamente na largura especificada mesmo com cores', () => {
    const width = 60;
    const row = boxRow(`${badge('HOLD', 'yellow', true)} ${style.green('OK', true)}`, width, true);
    expect(visualLength(row)).toBe(width);
    expect(visualLength(boxTop(width, true))).toBe(width);
    expect(visualLength(boxBottom(width, true))).toBe(width);
  });

  it('renderiza barra de papel com porcentagem correta', () => {
    const zero = stripAnsi(renderPaperBar(0, 10, false));
    expect(zero).toBe('░░░░░░░░░░ 0%');

    const full = stripAnsi(renderPaperBar(80, 10, false));
    expect(full).toBe('████████░░ 80%');
  });
});
