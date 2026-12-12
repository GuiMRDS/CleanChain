// Assinatura das atualizações do CleanChain (só para quem publica; o app nunca assina).
//
//   node scripts/atualizacao.mjs chaves          # uma vez: cria o par de chaves
//   node scripts/atualizacao.mjs assinar v1.3.0  # a cada release, depois do workflow Release
//
// `assinar` baixa os latest*.yml do Release em rascunho (criado pelo workflow), assina a versão e
// o sha512 de cada instalador, envia `atualizacao-assinada.json` e publica o Release. Só então os
// apps instalados enxergam a versão nova e a baixam pelo próprio app.
//
// A chave PRIVADA fica em ~/.cleanchain/atualizacao-privada.pem (fora do repositório): guarde
// uma cópia em lugar seguro. A chave PÚBLICA vai para desktop/main/atualizacao-chave-publica.ts.
// Precisa do `gh` autenticado e de `npm run build:ts` (usa as mesmas regras que o app).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRIVADA = process.env.CLEANCHAIN_ATUALIZACAO_PRIVADA || path.join(os.homedir(), '.cleanchain', 'atualizacao-privada.pem');
const PUBLICA_TS = path.join(desktop, 'main', 'atualizacao-chave-publica.ts');
const REGRAS = path.join(desktop, 'dist', 'main', 'atualizacao-regras.js');
const CHAVE_TS = path.join(desktop, 'dist', 'main', 'atualizacao-chave-publica.js');
const REPOSITORIO = 'GuiMRDS/CleanChain';

function sair(mensagem) {
  console.error(mensagem);
  process.exit(1);
}

function chaves() {
  if (fs.existsSync(PRIVADA))
    sair(`Já existe uma chave privada em ${PRIVADA}. Não sobrescrevo: os apps instalados só aceitam essa chave.`);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(PRIVADA), { recursive: true });
  fs.writeFileSync(PRIVADA, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).trim();
  fs.writeFileSync(
    PUBLICA_TS,
    `// Chave PÚBLICA das atualizações (gerada por scripts/atualizacao.mjs). Confere; não assina.\nexport const CHAVE_PUBLICA = \`${pem}\`;\n`
  );
  console.log(`Chave privada: ${PRIVADA}  (guarde uma cópia em lugar seguro; nunca coloque no git)`);
  console.log(`Chave pública: ${path.relative(process.cwd(), PUBLICA_TS)}`);
}

const gh = (...args) => execFileSync('gh', [...args, '--repo', REPOSITORIO], { encoding: 'utf8' });

async function assinarRelease(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) sair('Uso: node scripts/atualizacao.mjs assinar v1.3.0');
  if (!fs.existsSync(REGRAS)) sair('Rode antes: npm run build:ts');
  const { ARQUIVO_ASSINADO, assinar, conferir, manifestoDe } = await import(pathToFileURL(REGRAS).href);
  const { CHAVE_PUBLICA } = await import(pathToFileURL(CHAVE_TS).href);
  const privada = fs.readFileSync(PRIVADA, 'utf8');

  const release = JSON.parse(gh('release', 'view', tag, '--json', 'isDraft,assets'));
  const ymls = release.assets.map((a) => a.name).filter((n) => /^latest.*\.yml$/.test(n));
  if (ymls.length < 3) sair(`O Release ${tag} tem ${ymls.length} latest*.yml; esperava os três sistemas.`);

  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanchain-atualizacao-'));
  try {
    gh('release', 'download', tag, '--dir', pasta, '--pattern', 'latest*.yml');
    const infos = ymls.map((n) => yaml.load(fs.readFileSync(path.join(pasta, n), 'utf8')));
    const manifesto = manifestoDe(infos);
    if (`v${manifesto.versao}` !== tag) sair(`Os latest*.yml são da versão ${manifesto.versao}, não de ${tag}.`);

    const conteudo = assinar(manifesto, privada);
    // A mesma conferência do app: pega uma chave privada que não combina com a pública do código.
    for (const info of infos) conferir(conteudo, info, CHAVE_PUBLICA);

    const arquivo = path.join(pasta, ARQUIVO_ASSINADO);
    fs.writeFileSync(arquivo, conteudo);
    gh('release', 'upload', tag, arquivo, '--clobber');
    console.log(`Assinados (${manifesto.versao}):`);
    for (const nome of Object.keys(manifesto.arquivos)) console.log(`  ${nome}`);
    if (release.isDraft) {
      gh('release', 'edit', tag, '--draft=false', '--latest');
      console.log(`Release ${tag} publicado: os apps instalados já podem se atualizar.`);
    }
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}

const [comando, arg] = process.argv.slice(2);
if (comando === 'chaves') chaves();
else if (comando === 'assinar') await assinarRelease(arg);
else sair('Uso: node scripts/atualizacao.mjs chaves | assinar v1.3.0');
