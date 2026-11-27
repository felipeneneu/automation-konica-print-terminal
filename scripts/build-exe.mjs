import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const bundlePath = path.join(distDir, 'bundle.cjs');
const seaConfigPath = path.join(distDir, 'sea-config.json');
const blobPath = path.join(distDir, 'sea-prep.blob');
const exePath = path.join(distDir, 'konica-agent.exe');
const iconPath = path.join(rootDir, 'assets', 'logo.ico');

fs.mkdirSync(distDir, { recursive: true });

console.log('1/4 Bundlando TypeScript com esbuild...');
const esbuildBin = path.join(rootDir, 'node_modules', '.bin', 'esbuild.cmd');
execFileSync(
  esbuildBin,
  [
    path.join(rootDir, 'src', 'index.ts'),
    '--bundle',
    '--platform=node',
    '--target=node24',
    '--format=cjs',
    `--outfile=${bundlePath}`,
  ],
  { stdio: 'inherit', shell: true },
);

console.log('2/4 Gerando blob Node SEA...');
const seaConfig = {
  main: bundlePath,
  output: blobPath,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: true,
};
fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');
execFileSync(process.execPath, ['--experimental-sea-config', seaConfigPath], {
  stdio: 'inherit',
});

console.log('3/5 Copiando runtime Node para konica-agent.exe...');
fs.copyFileSync(process.execPath, exePath);

try {
  execFileSync('signtool', ['remove', '/s', exePath], { stdio: 'ignore' });
} catch {
  // signtool opcional no Windows; postject funciona com --overwrite
}

console.log('4/5 Aplicando metadados e logo (Automation Pro Konica)...');
const { rcedit } = await import('rcedit');
const rceditOptions = {
  'version-string': {
    ProductName: 'Automation Pro Konica',
    FileDescription: 'Automation Pro Konica',
  },
};
if (fs.existsSync(iconPath)) {
  rceditOptions.icon = iconPath;
  console.log(`    Logo aplicado: ${iconPath}`);
} else {
  console.log('    Sem assets/logo.ico (adicione um .ico nessa pasta para customizar o ícone).');
}
await rcedit(exePath, rceditOptions);

console.log('5/5 Injetando bundle no konica-agent.exe com postject...');
const postjectBin = path.join(rootDir, 'node_modules', '.bin', 'postject.cmd');
execFileSync(
  postjectBin,
  [
    exePath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    '--overwrite',
  ],
  { stdio: 'inherit', shell: true },
);

console.log(`\n✔ Executável gerado com sucesso em: ${exePath}`);
