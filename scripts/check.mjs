import { access, readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
await Promise.all(['public/index.html', 'public/obrigado.html', 'public/reembolso.html', 'public/capa.webp', 'public/pix.svg', 'public/vendor/qrcode.js'].map(path => access(path)));
async function check(dir) {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${file.name}`;
    if (file.isDirectory()) await check(path);
    else if (/\.(mjs|js)$/.test(file.name) && spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' }).status !== 0) process.exit(1);
  }
}
await check('api'); await check('lib'); await check('public');
for (const name of ['index.html', 'obrigado.html', 'reembolso.html', 'privacidade.html']) {
  const html = await readFile(`public/${name}`, 'utf8');
  if (!html.includes('lang="pt-BR"') || !html.includes('viewport')) throw new Error(`Invalid page: ${name}`);
}
console.log('Build OK: checkout, obrigado, reembolso e funções de pagamento.');
