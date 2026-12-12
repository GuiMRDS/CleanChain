// Atualização pelos GitHub Releases (só no app empacotado). O estado vai para a interface
// (menu do app), sem caixas de diálogo do sistema. Modos (ver plataforma.ts):
//
//  - automática (build com assinatura de código): baixa e instala sozinho;
//  - verificada (Windows sem assinatura de código, Linux): baixa e instala pelo app, mas só depois
//    de conferir a assinatura própria do Release (atualizacao-regras.ts);
//  - dmg (macOS sem a assinatura da Apple): ao clicar, baixa o .dmg, confere com a mesma assinatura
//    e o sha512, marca como baixado da internet e abre no Finder; a pessoa arrasta para Aplicativos.
//
// Release sem assinatura própria: em qualquer modo sem assinatura de código, só avisa e abre a página.
import { app, net, shell } from 'electron';
import log from 'electron-log/main';
import { autoUpdater, UpdateInfo } from 'electron-updater';
import path from 'node:path';
import { CHAVE_PUBLICA } from './atualizacao-chave-publica';
import { ARQUIVO_ASSINADO, conferir, dmgDaVersao, salvarConferindo } from './atualizacao-regras';
import { marcarComoBaixado, modoDeAtualizacao, PAGINA_DE_DOWNLOADS } from './plataforma';

const logAtu = log.scope('atualizacao');
const RELEASES = 'https://github.com/GuiMRDS/CleanChain/releases/download';

export type EstadoAtualizacao =
  | { estado: 'indisponivel'; mensagem: string } // desenvolvimento
  | { estado: 'parado' }
  | { estado: 'verificando' }
  | { estado: 'atualizado'; versao: string }
  | { estado: 'baixando'; versao: string; progresso?: number } // progresso: 0–100 (só no .dmg)
  | { estado: 'pronta'; versao: string } // baixada, instala ao reiniciar
  | { estado: 'disponivel'; versao: string; dmg?: boolean } // dmg: o app baixa e abre; senão, a página
  | { estado: 'aberto'; versao: string; arquivo: string } // macOS: .dmg aberto, falta arrastar
  | { estado: 'erro'; mensagem: string };

const MODO = modoDeAtualizacao();
let atual: EstadoAtualizacao = app.isPackaged
  ? { estado: 'parado' }
  : { estado: 'indisponivel', mensagem: 'Atualizações só funcionam no app instalado.' };
let avisar: (estado: EstadoAtualizacao) => void = () => {};
let configurado = false;
let versaoConferida: string | null = null; // modo verificada: a única versão que pode ser instalada
let dmgConferido: { versao: string; url: string; sha512: string } | null = null; // modo dmg
let dmgAberto: string | null = null; // caminho do .dmg já baixado e conferido

function mudar(novo: EstadoAtualizacao): void {
  atual = novo;
  avisar(novo);
}

function configurar(): void {
  if (configurado || !app.isPackaged) return;
  configurado = true;
  autoUpdater.logger = logAtu;
  autoUpdater.autoDownload = MODO === 'automatica'; // verificada: só baixa depois de conferir
  autoUpdater.autoInstallOnAppQuit = MODO !== 'dmg'; // se não reiniciar agora, instala ao fechar
  if (MODO === 'verificada') {
    // Baixa o instalador inteiro: o sha512 conferido (assinado) é o do arquivo completo.
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.disableWebInstaller = true;
  }
  autoUpdater.on('checking-for-update', () => mudar({ estado: 'verificando' }));
  autoUpdater.on('update-not-available', () => mudar({ estado: 'atualizado', versao: app.getVersion() }));
  autoUpdater.on('update-available', (info) => {
    if (MODO === 'automatica') mudar({ estado: 'baixando', versao: info.version });
    else if (MODO === 'verificada') void conferirEBaixar(info);
    else void conferirDmg(info);
  });
  autoUpdater.on('update-downloaded', (info) => {
    if (MODO === 'verificada' && info.version !== versaoConferida) {
      autoUpdater.autoInstallOnAppQuit = false; // nunca instala o que não foi conferido
      logAtu.warn(`baixada a versão ${info.version}, mas a conferida era ${versaoConferida}`);
      mudar({ estado: 'erro', mensagem: 'A versão baixada não é a que foi conferida; não vou instalar.' });
      return;
    }
    mudar({ estado: 'pronta', versao: info.version });
  });
  autoUpdater.on('error', (err) => {
    logAtu.warn('falha ao atualizar:', err?.message);
    mudar({ estado: 'erro', mensagem: 'Não consegui verificar atualizações agora.' });
  });
}

/**
 * Baixa `atualizacao-assinada.json` do Release e confere com a chave pública. true = pode seguir.
 * Sem o arquivo (Release sem assinatura): avisa e deixa baixar pela página. Os outros casos viram erro.
 */
async function assinaturaConfere(info: UpdateInfo): Promise<boolean> {
  if (!/^\d+\.\d+\.\d+$/.test(info.version)) {
    mudar({ estado: 'erro', mensagem: 'A versão nova tem um número que não reconheço.' });
    return false;
  }
  let conteudo: string;
  try {
    const resposta = await net.fetch(`${RELEASES}/v${info.version}/${ARQUIVO_ASSINADO}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (resposta.status === 404) {
      logAtu.warn(`versão ${info.version} sem ${ARQUIVO_ASSINADO}`);
      mudar({ estado: 'disponivel', versao: info.version });
      return false;
    }
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    conteudo = await resposta.text();
  } catch (err) {
    logAtu.warn('falha ao baixar a assinatura:', (err as Error)?.message);
    mudar({ estado: 'erro', mensagem: 'Não consegui verificar atualizações agora.' });
    return false;
  }
  try {
    conferir(conteudo, info, CHAVE_PUBLICA);
  } catch (err) {
    logAtu.warn(`versão ${info.version} recusada:`, (err as Error).message);
    mudar({ estado: 'erro', mensagem: 'A versão nova não tem uma assinatura válida; não vou instalar.' });
    return false;
  }
  return true;
}

/** Modo verificada: confere a assinatura do Release e só então baixa o instalador. */
async function conferirEBaixar(info: UpdateInfo): Promise<void> {
  mudar({ estado: 'baixando', versao: info.version });
  if (!(await assinaturaConfere(info))) return;
  versaoConferida = info.version;
  logAtu.info(`versão ${info.version} conferida; baixando`);
  autoUpdater.downloadUpdate().catch(() => {}); // erros chegam pelo evento 'error'
}

/** Modo dmg: confere a assinatura e guarda o .dmg conferido; o download espera o clique. */
async function conferirDmg(info: UpdateInfo): Promise<void> {
  dmgConferido = null;
  if (!(await assinaturaConfere(info))) return;
  const dmg = dmgDaVersao(info);
  if (!dmg) {
    logAtu.warn(`versão ${info.version} sem .dmg no latest-mac.yml`);
    mudar({ estado: 'disponivel', versao: info.version });
    return;
  }
  dmgConferido = { versao: info.version, ...dmg };
  mudar({ estado: 'disponivel', versao: info.version, dmg: true });
}

/** Modo dmg: baixa para Downloads, confere o sha512 assinado, marca a quarentena e abre. */
async function baixarDmg(dmg: { versao: string; url: string; sha512: string }): Promise<void> {
  const destino = path.join(app.getPath('downloads'), dmg.url);
  mudar({ estado: 'baixando', versao: dmg.versao, progresso: 0 });
  try {
    const resposta = await net.fetch(`${RELEASES}/v${dmg.versao}/${encodeURIComponent(dmg.url)}`);
    // Só ganha o nome final se o sha512 for o assinado (senão, o parcial é apagado e lança).
    await salvarConferindo(resposta, destino, dmg.sha512, (progresso) =>
      mudar({ estado: 'baixando', versao: dmg.versao, progresso })
    );
    await marcarComoBaixado(destino); // o Gatekeeper continua conferindo o app de dentro
    const falha = await shell.openPath(destino);
    if (falha) throw new Error(falha);
    dmgAberto = destino;
    logAtu.info(`versão ${dmg.versao}: .dmg conferido e aberto (${destino})`);
    mudar({ estado: 'aberto', versao: dmg.versao, arquivo: path.basename(destino) });
  } catch (err) {
    logAtu.warn('falha ao baixar o .dmg:', (err as Error)?.message);
    mudar({ estado: 'erro', mensagem: 'Não consegui baixar a versão nova. Tente de novo pelo menu.' });
  }
}

/** `aoMudar` recebe cada mudança de estado (a janela repassa para a interface). */
export function iniciarAtualizacao(aoMudar: (estado: EstadoAtualizacao) => void): void {
  avisar = aoMudar;
  if (!app.isPackaged) return;
  configurar();
  autoUpdater.checkForUpdates().catch(() => {}); // erros chegam pelo evento 'error'
}

export function estadoAtualizacao(): EstadoAtualizacao {
  return atual;
}

/** Menu do app › Verificar atualizações. */
export async function verificarAgora(): Promise<EstadoAtualizacao> {
  if (!app.isPackaged) return atual;
  configurar();
  if (['pronta', 'baixando', 'disponivel', 'aberto'].includes(atual.estado)) return atual;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    /* o evento 'error' já atualizou o estado */
  }
  return atual;
}

/** Instala a versão baixada, baixa e abre o .dmg conferido, ou abre a página de downloads. */
export function instalarAgora(): void {
  if (atual.estado === 'pronta') autoUpdater.quitAndInstall();
  else if (atual.estado === 'aberto' && dmgAberto) void shell.openPath(dmgAberto);
  else if (atual.estado === 'disponivel' && atual.dmg && dmgConferido?.versao === atual.versao) void baixarDmg(dmgConferido);
  else if (atual.estado === 'disponivel') void shell.openExternal(PAGINA_DE_DOWNLOADS);
}
