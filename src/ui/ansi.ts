const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

export function isColorEnabled(isTty: boolean = Boolean(process.stdout.isTTY)): boolean {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '0') return true;
  return isTty;
}

function wrap(code: string, reset: string, text: string, color: boolean): string {
  if (!color) return text;
  return `\x1b[${code}m${text}\x1b[${reset}m`;
}

export const style = {
  bold: (t: string, c = isColorEnabled()) => wrap('1', '22', t, c),
  dim: (t: string, c = isColorEnabled()) => wrap('2', '22', t, c),
  cyan: (t: string, c = isColorEnabled()) => wrap('36', '39', t, c),
  brightCyan: (t: string, c = isColorEnabled()) => wrap('96', '39', t, c),
  green: (t: string, c = isColorEnabled()) => wrap('32', '39', t, c),
  brightGreen: (t: string, c = isColorEnabled()) => wrap('92', '39', t, c),
  yellow: (t: string, c = isColorEnabled()) => wrap('33', '39', t, c),
  brightYellow: (t: string, c = isColorEnabled()) => wrap('93', '39', t, c),
  red: (t: string, c = isColorEnabled()) => wrap('31', '39', t, c),
  brightRed: (t: string, c = isColorEnabled()) => wrap('91', '39', t, c),
  magenta: (t: string, c = isColorEnabled()) => wrap('35', '39', t, c),
  blue: (t: string, c = isColorEnabled()) => wrap('34', '39', t, c),
  brightBlue: (t: string, c = isColorEnabled()) => wrap('94', '39', t, c),
  gray: (t: string, c = isColorEnabled()) => wrap('90', '39', t, c),
  white: (t: string, c = isColorEnabled()) => wrap('97', '39', t, c),
};

export function badge(
  label: string,
  tone: 'green' | 'yellow' | 'red' | 'cyan' | 'magenta' | 'blue' | 'gray',
  color: boolean = isColorEnabled(),
): string {
  if (!color) return `[${label}]`;
  const bgMap: Record<typeof tone, string> = {
    green: '42;30;1',
    yellow: '43;30;1',
    red: '41;97;1',
    cyan: '46;30;1',
    magenta: '45;97;1',
    blue: '44;97;1',
    gray: '100;97',
  };
  return `\x1b[${bgMap[tone]}m ${label} \x1b[0m`;
}

export function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '');
}

export function visualLength(text: string): number {
  return [...stripAnsi(text)].length;
}

export function truncateVisual(text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (visualLength(text) <= maxWidth) return text;
  const plain = stripAnsi(text);
  const chars = [...plain];
  if (maxWidth === 1) return '…';
  return `${chars.slice(0, maxWidth - 1).join('')}…`;
}

export function padRightVisual(text: string, width: number): string {
  const len = visualLength(text);
  if (len >= width) return text;
  return text + ' '.repeat(width - len);
}

export function getTerminalWidth(minWidth = 74, maxWidth = 104): number {
  const cols = process.stdout.columns ?? 88;
  return Math.max(minWidth, Math.min(maxWidth, cols - 2));
}

export function boxTop(width: number, color = isColorEnabled()): string {
  return style.gray(`╭${'─'.repeat(Math.max(2, width - 2))}╮`, color);
}

export function boxDivider(width: number, color = isColorEnabled()): string {
  return style.gray(`├${'─'.repeat(Math.max(2, width - 2))}┤`, color);
}

export function boxBottom(width: number, color = isColorEnabled()): string {
  return style.gray(`╰${'─'.repeat(Math.max(2, width - 2))}╯`, color);
}

export function boxRow(content: string, width: number, color = isColorEnabled()): string {
  const innerWidth = Math.max(4, width - 4);
  const fitted =
    visualLength(content) > innerWidth ? truncateVisual(content, innerWidth) : content;
  const padded = padRightVisual(fitted, innerWidth);
  const border = style.gray('│', color);
  return `${border} ${padded} ${border}`;
}

export function renderPaperBar(percent: number, width = 10, color = isColorEnabled()): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * width);
  const empty = Math.max(0, width - filled);
  const barRaw = `${'█'.repeat(filled)}${'░'.repeat(empty)}`;
  const coloredBar =
    clamped === 0
      ? style.brightRed(barRaw, color)
      : clamped <= 25
        ? style.brightYellow(barRaw, color)
        : style.brightGreen(barRaw, color);
  const pctText =
    clamped === 0
      ? style.brightRed(`${clamped}%`, color)
      : clamped <= 25
        ? style.brightYellow(`${clamped}%`, color)
        : style.brightGreen(`${clamped}%`, color);
  return `${coloredBar} ${pctText}`;
}
