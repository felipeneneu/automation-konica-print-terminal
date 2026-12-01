import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const exePath = path.join(rootDir, 'dist', 'konica-agent.exe');
const issPath = path.join(rootDir, 'installer', 'konica-agent.iss');
const outExe = path.join(rootDir, 'dist', 'installer', 'AutomationProKonica-Setup.exe');

if (!fs.existsSync(exePath)) {
  console.log('konica-agent.exe não encontrado. Executando build:exe primeiro...');
  execFileSync('npm', ['run', 'build:exe'], { cwd: rootDir, stdio: 'inherit', shell: true });
}

const candidates = [
  'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
];
const iscc = candidates.find((p) => fs.existsSync(p));

if (!iscc) {
  console.error('\n✖ Inno Setup 6 (ISCC.exe) não encontrado nesta máquina.');
  console.error('  Instale com: winget install JRSoftware.InnoSetup');
  console.error('  Depois rode novamente: npm run build:installer\n');
  process.exit(1);
}

console.log(`Compilando instalador com ${iscc}...`);
execFileSync(iscc, [issPath], { cwd: rootDir, stdio: 'inherit' });
console.log(`\n✔ Instalador gerado com sucesso em: ${outExe}`);
