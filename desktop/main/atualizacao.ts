// Atualização pelos GitHub Releases (só no app empacotado). O estado vai para a interface
// (menu do app), sem caixas de diálogo do sistema. Modos (ver plataforma.ts):
//
//  - automática (build com assinatura de código): baixa e instala sozinho;
//  - verificada (Windows sem assinatura de código, Linux): baixa e instala pelo app, mas só depois
//    de conferir a assinatura própria do Release (atualizacao-regras.ts);
//  - manual (macOS sem a assinatura da Apple): só avisa e abre a página de downloads.
import { app, net, shell } from 'electron';
import log from 'electron-log/main';
import { autoUpdater, UpdateInfo } from 'electron-updater';
import { CHAVE_PUBLICA } from './atualizacao-chave-publica';
import { ARQUIVO_ASSINADO, conferir } from './atualizacao-regras';
import { modoDeAtualizacao, PAGINA_DE_DOWNLOADS } from './plataforma';

const logAtu = log.scope('atualizacao');
const RELEASES = 'https://github.com/GuiMRDS/CleanChain/releases/download';

export type EstadoAtualizacao =
  | { estado: 'indisponivel'; mensagem: string } // desenvolvimento
  | { estado: 'parado' }
  | { estado: 'verificando' }
  | { estado: 'atualizado'; versao: string }
  | { estado: 'baixando'; versao: string }
  | { estado: 'pronta'; versao: string } // baixada, instala ao reiniciar
  | { estado: 'disponivel'; versao: string } // baixar pela página
  | { estado: 'erro'; mensagem: string };

const MODO = modoDeAtualizacao();
let atual: EstadoAtualizacao = app.isPackaged
  ? { estado: 'parado' }
  : { estado: 'indisponivel', mensagem: 'Atualizações só funcionam no app instalado.' };
let avisar: (estado: EstadoAtualizacao) => void = () => {};
let configurado = false;
let versaoConferida: string | null = null; // modo verificada: a única versão que pode ser instalada

function mudar(novo: EstadoAtualizacao): void {
  atual = novo;
  avisar(novo);
}

function configurar(): void {
  if (configurado || !app.isPackaged) return;
  configurado = true;
  autoUpdater.logger = logAtu;
  autoUpdater.autoDownload = MODO === 'automatica'; // verificada: só baixa depois de conferir
  autoUpdater.autoInstallOnAppQuit = MODO !== 'manual'; // se não reiniciar agora, instala ao fechar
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
    else mudar({ estado: 'disponivel', versao: info.version });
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

/** Modo verificada: baixa a assinatura do Release, confere e só então baixa o instalador. */
async function conferirEBaixar(info: UpdateInfo): Promise<void> {
  mudar({ estado: 'baixando', versao: info.version });
  if (!/^\d+\.\d+\.\d+$/.test(info.version)) {
    mudar({ estado: 'erro', mensagem: 'A versão nova tem um número que não reconheço.' });
    return;
  }
  let conteudo: string;
  try {
    const resposta = await net.fetch(`${RELEASES}/v${info.version}/${ARQUIVO_ASSINADO}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (resposta.status === 404) {
      // Release sem assinatura: não instala; deixa baixar pela página, como antes.
      logAtu.warn(`versão ${info.version} sem ${ARQUIVO_ASSINADO}`);
      mudar({ estado: 'disponivel', versao: info.version });
      return;
    }
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    conteudo = await resposta.text();
  } catch (err) {
    logAtu.warn('falha ao baixar a assinatura:', (err as Error)?.message);
    mudar({ estado: 'erro', mensagem: 'Não consegui verificar atualizações agora.' });
    return;
  }
  try {
    conferir(conteudo, info, CHAVE_PUBLICA);
  } catch (err) {
    logAtu.warn(`versão ${info.version} recusada:`, (err as Error).message);
    mudar({ estado: 'erro', mensagem: 'A versão nova não tem uma assinatura válida; não vou instalar.' });
    return;
  }
  versaoConferida = info.version;
  logAtu.info(`versão ${info.version} conferida; baixando`);
  autoUpdater.downloadUpdate().catch(() => {}); // erros chegam pelo evento 'error'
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
  if (atual.estado === 'pronta' || atual.estado === 'baixando' || atual.estado === 'disponivel') return atual;
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    /* o evento 'error' já atualizou o estado */
  }
  return atual;
}

/** Instala a versão baixada ou abre a página de downloads (modo manual / Release sem assinatura). */
export function instalarAgora(): void {
  if (atual.estado === 'pronta') autoUpdater.quitAndInstall();
  else if (atual.estado === 'disponivel') void shell.openExternal(PAGINA_DE_DOWNLOADS);
}
