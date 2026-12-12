// Atualização pelo app sem assinatura de código: regras puras, sem Electron, testadas à parte
// (desktop/tests/atualizacao.spec.ts). Quem baixa e instala é atualizacao.ts.
//
// Sem assinatura de código, o electron-updater só confere o instalador pelo sha512 do
// latest*.yml publicado no próprio Release: quem tomasse a conta do GitHub publicaria uma versão
// maliciosa. Por isso cada Release leva também `atualizacao-assinada.json`: a versão e o sha512
// de cada instalador, assinados com Ed25519 por uma chave PRIVADA que não fica no GitHub
// (desktop/scripts/atualizacao.mjs). O app só baixa se a assinatura conferir com a chave PÚBLICA
// embutida e os hashes forem exatamente os do latest*.yml que ele vai usar.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const ARQUIVO_ASSINADO = 'atualizacao-assinada.json';
const TAMANHO_MAXIMO = 64 * 1024;

/** O que o app precisa do UpdateInfo do electron-updater (mesmo formato do latest*.yml). */
export interface InfoDaVersao {
  version: string;
  files?: ReadonlyArray<{ url: string; sha512?: string }>;
  path?: string; // legado
  sha512?: string; // legado
}

export interface Manifesto {
  versao: string;
  arquivos: Record<string, string>; // nome do arquivo no Release → sha512 (base64)
}

/** Os bytes assinados: o JSON do manifesto (a mesma string na assinatura e na conferência). */
export function dadosDoManifesto(m: Manifesto): string {
  const arquivos = Object.fromEntries(Object.entries(m.arquivos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return JSON.stringify({ v: 1, versao: m.versao, arquivos });
}

/** Junta os arquivos de vários latest*.yml (Windows, macOS, Linux) num manifesto só. */
export function manifestoDe(infos: ReadonlyArray<InfoDaVersao>): Manifesto {
  if (!infos.length) throw new Error('Nenhum latest*.yml para assinar.');
  const versao = infos[0].version;
  const arquivos: Record<string, string> = {};
  for (const info of infos) {
    if (info.version !== versao) throw new Error(`Versões diferentes nos latest*.yml: ${versao} e ${info.version}.`);
    for (const { url, sha512 } of arquivosDe(info)) {
      if (arquivos[url] !== undefined && arquivos[url] !== sha512) throw new Error(`Dois hashes para ${url}.`);
      arquivos[url] = sha512;
    }
  }
  return { versao, arquivos };
}

/** Assina o manifesto (usado pelo script de release e pelos testes; o app nunca assina). */
export function assinar(m: Manifesto, chavePrivada: crypto.KeyObject | string): string {
  const dados = Buffer.from(dadosDoManifesto(m), 'utf8');
  const assinatura = crypto.sign(null, dados, chavePrivada);
  return JSON.stringify({ v: 1, dados: dados.toString('base64url'), assinatura: assinatura.toString('base64url') }, null, 2);
}

/**
 * Confere o `atualizacao-assinada.json` baixado contra o UpdateInfo que o electron-updater vai
 * usar. Lança Error se a assinatura não conferir ou se algum instalador não estiver assinado.
 */
export function conferir(conteudo: unknown, info: InfoDaVersao, chavePublica: crypto.KeyObject | string): void {
  if (typeof conteudo !== 'string' || conteudo.length > TAMANHO_MAXIMO) throw new Error('Assinatura da atualização inválida.');
  let envelope: { v?: unknown; dados?: unknown; assinatura?: unknown };
  try {
    envelope = JSON.parse(conteudo);
  } catch {
    throw new Error('Assinatura da atualização inválida.');
  }
  if (envelope?.v !== 1 || typeof envelope.dados !== 'string' || typeof envelope.assinatura !== 'string')
    throw new Error('Assinatura da atualização inválida.');

  const dados = Buffer.from(envelope.dados, 'base64url');
  let valida: boolean;
  try {
    valida = crypto.verify(null, dados, chavePublica, Buffer.from(envelope.assinatura, 'base64url'));
  } catch {
    valida = false;
  }
  if (!valida) throw new Error('A assinatura da versão nova não confere.');

  let m: { v?: unknown; versao?: unknown; arquivos?: unknown };
  try {
    m = JSON.parse(dados.toString('utf8'));
  } catch {
    throw new Error('Assinatura da atualização inválida.');
  }
  if (m?.v !== 1 || typeof m.versao !== 'string' || typeof m.arquivos !== 'object' || m.arquivos === null)
    throw new Error('Assinatura da atualização inválida.');
  if (m.versao !== info.version) throw new Error(`A assinatura é da versão ${m.versao}, não da ${info.version}.`);

  const assinados = m.arquivos as Record<string, unknown>;
  const arquivos = arquivosDe(info);
  if (!arquivos.length) throw new Error('A versão nova não lista nenhum instalador.');
  for (const { url, sha512 } of arquivos) {
    if (!Object.hasOwn(assinados, url) || assinados[url] !== sha512) throw new Error(`O arquivo ${url} não está assinado.`);
  }
}

/** Todos os arquivos que o electron-updater pode baixar (files + o campo legado path/sha512). */
function arquivosDe(info: InfoDaVersao): Array<{ url: string; sha512: string }> {
  const lista = [...(info.files ?? [])];
  if (info.path) lista.push({ url: info.path, sha512: info.sha512 });
  return lista.map(({ url, sha512 }) => {
    if (typeof url !== 'string' || !url || typeof sha512 !== 'string' || !sha512)
      throw new Error(`Arquivo sem sha512 na versão ${info.version}.`);
    return { url, sha512 };
  });
}

/**
 * macOS sem a assinatura da Apple: o .dmg da versão (o mesmo `files` que `conferir` aprovou).
 * Só um nome de arquivo simples, sem pastas nem caracteres estranhos (vira caminho em Downloads).
 */
export function dmgDaVersao(info: InfoDaVersao): { url: string; sha512: string } | undefined {
  const dmg = (info.files ?? []).find((f) => /^[\w.-]+\.dmg$/.test(f.url) && !f.url.startsWith('.'));
  return dmg?.sha512 ? { url: dmg.url, sha512: dmg.sha512 } : undefined;
}

const ARQUIVO_MAXIMO = 1024 * 1024 * 1024; // 1 GiB: o .dmg tem ~160 MB

/**
 * Grava a resposta em `<destino>.parcial` calculando o sha512 e só renomeia para `destino` se ele
 * for o esperado (o assinado). Em qualquer falha, apaga o parcial e lança. `aoProgresso` recebe 0–100.
 */
export async function salvarConferindo(
  resposta: Response,
  destino: string,
  sha512: string,
  aoProgresso: (progresso: number) => void = () => {}
): Promise<void> {
  const parcial = `${destino}.parcial`;
  try {
    if (!resposta.ok || !resposta.body) throw new Error(`HTTP ${resposta.status}`);
    const total = Number(resposta.headers.get('content-length')) || 0;
    const hash = crypto.createHash('sha512');
    const saida = fs.createWriteStream(parcial, { mode: 0o644 });
    let recebido = 0;
    let ultimo = 0;
    try {
      for await (const pedaco of resposta.body as unknown as AsyncIterable<Uint8Array>) {
        recebido += pedaco.length;
        if (recebido > ARQUIVO_MAXIMO) throw new Error('arquivo grande demais');
        hash.update(pedaco);
        if (!saida.write(pedaco)) await new Promise((r) => saida.once('drain', r));
        const progresso = total ? Math.min(100, Math.floor((recebido / total) * 100)) : 0;
        if (progresso >= ultimo + 2) {
          ultimo = progresso;
          aoProgresso(progresso);
        }
      }
    } finally {
      await new Promise((r) => saida.end(r));
    }
    if (hash.digest('base64') !== sha512) throw new Error('sha512 diferente do assinado');
    fs.renameSync(parcial, destino);
  } catch (err) {
    fs.rmSync(parcial, { force: true });
    throw err;
  }
}
