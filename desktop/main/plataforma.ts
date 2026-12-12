// Tudo o que muda por sistema no lado Electron, num lugar só (como backend/app/plataforma).
// O resto do processo principal não testa process.platform.
import { ChildProcess, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  MenuItemConstructorOptions,
  safeStorage,
  systemPreferences,
} from 'electron';
import log from 'electron-log/main';

const logPlat = log.scope('plataforma');

export type Sistema = 'windows' | 'macos' | 'linux';
export const SISTEMA: Sistema = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';

const ESPERA_SIGTERM_MS = 5000;

// ------------------------------------------------------------------ backend

/** Nome do executável do backend gerado pelo PyInstaller. */
export const EXECUTAVEL_BACKEND = SISTEMA === 'windows' ? 'cleanchain-backend.exe' : 'cleanchain-backend';

/**
 * O caminho do executável MCP é estável (dá para colocar na configuração de um cliente)?
 * No AppImage, não: ele roda de uma montagem temporária que muda a cada abertura.
 */
export function avisoCaminhoMcp(): string | undefined {
  if (SISTEMA === 'linux' && process.env.APPIMAGE) {
    return 'No AppImage o caminho do executável muda a cada abertura: para usar a integração MCP, instale o .deb.';
  }
  return undefined;
}

/**
 * Opções de spawn do backend. Fora do Windows ele nasce num grupo de processos próprio
 * (detached), para o encerramento alcançar também os filhos.
 */
export const OPCOES_SPAWN = { windowsHide: true, detached: SISTEMA !== 'windows' } as const;

function saiu(proc: ChildProcess, ms: number): Promise<boolean> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    proc.once('exit', () => {
      clearTimeout(t);
      resolve(true);
    });
  });
}

function sinalNoGrupo(pid: number, sinal: NodeJS.Signals): void {
  try {
    process.kill(-pid, sinal); // o grupo inteiro (pid negativo)
  } catch {
    try {
      process.kill(pid, sinal);
    } catch {
      /* já tinha saído */
    }
  }
}

/**
 * Encerra o backend e todos os filhos dele.
 * Windows: a árvore de processos com taskkill /T /F.
 * macOS e Linux: SIGTERM no grupo e, se não sair em 5 s, SIGKILL.
 */
export async function encerrarArvore(proc: ChildProcess): Promise<void> {
  const pid = proc.pid;
  if (pid === undefined) return;
  if (SISTEMA === 'windows') {
    await new Promise<void>((resolve) =>
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve())
    );
    await saiu(proc, ESPERA_SIGTERM_MS);
    return;
  }
  sinalNoGrupo(pid, 'SIGTERM');
  if (!(await saiu(proc, ESPERA_SIGTERM_MS))) {
    logPlat.warn('o backend não saiu com SIGTERM; enviando SIGKILL');
    sinalNoGrupo(pid, 'SIGKILL');
    await saiu(proc, 2000);
  }
}

// ------------------------------------------------------------------ janela

/** Barra de título integrada ao design (ver frontend/src/components/DesktopMenu.css). */
/**
 * Rodando pelo código (sem instalar), a barra de tarefas do Windows mostraria o nome e o ícone do
 * electron.exe. Dá à janela a identidade do CleanChain: ID próprio (separado do app instalado),
 * ícone .ico e nome. No app instalado não faz nada: o atalho do instalador já traz tudo isso.
 */
export function identificarJanelaNoDesenvolvimento(janela: BrowserWindow, iconeIco: string): void {
  if (SISTEMA !== 'windows' || app.isPackaged) return;
  janela.setAppDetails({
    appId: 'com.guimrds.cleanchain.dev',
    appIconPath: iconeIco,
    appIconIndex: 0,
    relaunchDisplayName: 'CleanChain (desenvolvimento)',
    relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
  });
}

export function opcoesDeJanela(): BrowserWindowConstructorOptions {
  if (SISTEMA === 'macos') {
    // Botões do macOS à esquerda, na mesma linha do cabeçalho; a interface desvia deles.
    return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 } };
  }
  return { titleBarStyle: 'hidden', titleBarOverlay: { height: 56, color: '#00000000', symbolColor: '#3a4152' } };
}

/** No macOS o app continua ativo sem janelas (o Dock reabre); nos outros, fechar encerra. */
export const FECHAR_JANELA_ENCERRA = SISTEMA !== 'macos';

/**
 * Menu nativo. Windows/Linux: invisível, só atalhos (as ações ficam no menu do app).
 * macOS: o menu do app é obrigatório, e o menu Editar é o que faz Cmd+C/V funcionarem.
 */
export function menuNativo(): MenuItemConstructorOptions[] {
  const exibir: MenuItemConstructorOptions = {
    label: 'Exibir',
    submenu: [
      { role: 'resetZoom', label: 'Tamanho original' },
      { role: 'zoomIn', label: 'Aumentar' },
      { role: 'zoomIn', accelerator: 'CommandOrControl+=', visible: false },
      { role: 'zoomOut', label: 'Diminuir' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Tela cheia' },
      ...(app.isPackaged
        ? []
        : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
    ],
  };
  if (SISTEMA !== 'macos') return [exibir];
  return [
    {
      label: 'CleanChain',
      submenu: [
        { role: 'about', label: 'Sobre o CleanChain' },
        { type: 'separator' },
        { role: 'hide', label: 'Ocultar CleanChain' },
        { role: 'hideOthers', label: 'Ocultar outros' },
        { role: 'unhide', label: 'Mostrar tudo' },
        { type: 'separator' },
        { role: 'quit', label: 'Encerrar CleanChain' },
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Desfazer' },
        { role: 'redo', label: 'Refazer' },
        { type: 'separator' },
        { role: 'cut', label: 'Recortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Colar' },
        { role: 'selectAll', label: 'Selecionar tudo' },
      ],
    },
    exibir,
    { role: 'windowMenu', label: 'Janela' },
  ];
}

// ------------------------------------------------------------------ chave do LLM

/**
 * O cofre do sistema protege de verdade a chave? Windows (DPAPI) e macOS (Keychain): sim.
 * Linux: só com libsecret/KWallet; sem eles o Electron usa "basic_text", uma senha fixa no
 * código — equivalente a texto puro. Nesse caso o app NÃO salva a chave (recurso desativado).
 */
export function cofreSeguro(): { ok: boolean; motivo?: string } {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, motivo: 'A criptografia do sistema não está disponível.' };
  }
  if (SISTEMA === 'linux') {
    const backend = safeStorage.getSelectedStorageBackend();
    if (backend === 'basic_text' || backend === 'unknown') {
      return {
        ok: false,
        motivo:
          'Nenhum cofre de senhas encontrado (GNOME Keyring ou KWallet). Instale um e abra o CleanChain de novo para guardar a chave com segurança.',
      };
    }
  }
  return { ok: true };
}

// ------------------------------------------------------------------ microfone

/** macOS: além da permissão do Chromium, o sistema precisa autorizar o microfone. */
export async function autorizarMicrofone(): Promise<boolean> {
  if (SISTEMA !== 'macos') return true;
  try {
    return await systemPreferences.askForMediaAccess('microphone');
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ atualização

/**
 * Sem assinatura de código, o electron-updater só confere o instalador pelo hash publicado no
 * próprio Release: se a conta do GitHub fosse comprometida, uma versão maliciosa seria instalada
 * sem ninguém ver. Por isso o modo 'verificada' exige a assinatura própria das atualizações (feita
 * fora do GitHub). Com a assinatura de código, o electron-updater confere o publicador (Windows) e
 * o macOS exige a assinatura da Apple (docs/assinatura.md).
 */
function buildAssinado(): boolean {
  // O workflow Release grava "cleanchainAssinado": true no package.json do app SÓ quando assina
  // todos os binários daquele sistema (e confere a assinatura antes de publicar). Fora disso
  // (desenvolvimento, builds sem certificado), o campo não existe.
  try {
    const pacote = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
    return app.isPackaged && pacote?.cleanchainAssinado === true;
  } catch {
    return false;
  }
}

/**
 * Como atualizar:
 *  - 'automatica': baixa e instala sozinho, protegido pela assinatura de código — só em build
 *    assinado (buildAssinado): Windows e, com a assinatura e a notarização da Apple, macOS;
 *  - 'verificada': baixa e instala pelo app, mas só uma versão assinada com a chave própria das
 *    atualizações (atualizacao-regras.ts) — Windows sem assinatura de código e Linux (AppImage;
 *    no .deb o sistema pede a senha de administrador ao instalar);
 *  - 'dmg': macOS sem a assinatura da Apple, que não deixa o app se substituir. O app baixa o .dmg,
 *    confere com a mesma assinatura própria, marca como baixado da internet (o Gatekeeper continua
 *    conferindo) e abre no Finder; quem instala é a pessoa, arrastando para Aplicativos.
 */
export function modoDeAtualizacao(): 'automatica' | 'verificada' | 'dmg' {
  if (buildAssinado() && (SISTEMA === 'windows' || SISTEMA === 'macos')) return 'automatica';
  if (SISTEMA === 'macos') return 'dmg';
  return 'verificada';
}

/**
 * Marca um arquivo baixado pelo app como vindo da internet, como o Safari faz (macOS: atributo
 * com.apple.quarantine). Sem isso, o app de dentro do .dmg abriria sem passar pelo Gatekeeper.
 * Nos outros sistemas não faz nada. Lança se não conseguir: melhor não abrir do que abrir sem a marca.
 */
export async function marcarComoBaixado(arquivo: string): Promise<void> {
  if (SISTEMA !== 'macos') return;
  const quando = Math.floor(Date.now() / 1000).toString(16);
  await new Promise<void>((resolve, reject) =>
    execFile('xattr', ['-w', 'com.apple.quarantine', `0081;${quando};CleanChain;`, arquivo], (err) =>
      err ? reject(err) : resolve()
    )
  );
}

export const PAGINA_DE_DOWNLOADS = 'https://github.com/GuiMRDS/CleanChain/releases/latest';
