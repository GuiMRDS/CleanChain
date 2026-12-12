import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import HeroIntro from './components/HeroIntro.jsx';
import StartScan from './components/StartScan.jsx';
import ScanCard from './components/ScanCard.jsx';
import Sunburst from './components/Sunburst.jsx';
import FileTypesChart from './components/FileTypesChart.jsx';
import ChatThread from './components/ChatThread.jsx';
import ChatInput from './components/ChatInput.jsx';
import SystemFooter from './components/SystemFooter.jsx';
import AgentStatus from './components/AgentStatus.jsx';
import CenaSegura from './components/CenaSegura.jsx';
import ConfigChave from './components/ConfigChave.jsx';
import DesktopMenu from './components/DesktopMenu.jsx';
import ConfigLicenca from './components/ConfigLicenca.jsx';
import ConfigMcp from './components/ConfigMcp.jsx';
import ConviteLicenca from './components/ConviteLicenca.jsx';
import PropostaMcp from './components/PropostaMcp.jsx';
import { usePropostasMcp } from './agent/usePropostasMcp.js';
import { useFilaDeTela } from './agent/useFilaDeTela.js';
import { useChat } from './agent/useChat.js';
import { conferirIa, useDesktop } from './agent/useDesktop.js';
import { useSaudeIa } from './agent/useSaudeIa.js';
import { useScan } from './agent/useScan.js';
import { useDrives } from './agent/useDrives.js';
import { bytesLabel, formatCount } from './agent/format.js';
import './App.css';

// Three.js (~600 KB) loads in its own chunk: the UI paints first, the 3D scene fades in.
const AgentScene = lazy(() => import('./components/AgentScene.jsx'));

const GREETINGS = {
  idle: 'Oi! Escolha um disco e eu faço um raio-x completo dele.',
  setup: 'Oi! Antes de começar, me conecte a um modelo de linguagem.',
  error: 'Não consegui terminar o scan. Vamos tentar de novo?',
};

// Scan targets for the picker: every local disk (whole drive, deep scan) + the home folder.
function buildTargets(drives, home) {
  const list = drives.map((d) => ({
    path: d.root,
    badge: d.letter,
    title: d.label,
    tag: d.system ? 'sistema' : d.kind === 'removível' ? 'removível' : null,
    short: d.short ?? `${d.letter} inteiro`,
    total: d.total,
    used: d.used,
    free: d.free,
  }));
  if (home) list.push({ path: home, badge: '~', title: 'Minha pasta', tag: 'mais rápido', short: 'minha pasta' });
  return list;
}

export default function App() {
  const scan = useScan();
  const desktop = useDesktop(); // Electron only: LLM key setup (first run / menu), MCP settings
  const propostasMcp = usePropostasMcp(); // Electron only: cleanup proposals from MCP clients

  // --- Agent ⇄ screen -------------------------------------------------------
  // The agent's focus_folder calls are queued and applied one by one (useFilaDeTela).
  // The open folder goes back to the agent with every message.
  const { comando: sunburstCommand, receber: handleUi, limpar: limparFila } = useFilaDeTela();
  const openFolderRef = useRef(null);

  // A new scan starts from a clean map: drop pending/last agent commands.
  useEffect(() => {
    if (scan.phase === 'scanning') limparFila();
  }, [scan.phase, limparFila]);

  const handleFolderChange = useCallback((path) => {
    openFolderRef.current = path;
  }, []);

  // AI health alert: rejected key, limits, credits, connection (checked on open + chat errors).
  const saudeIa = useSaudeIa(conferirIa);
  const { messages, busy, send, reset, decide, awaitingApproval } = useChat({
    onUi: handleUi,
    onError: saudeIa.aoErroDoChat,
    onOk: saudeIa.aoRespostaOk,
    getUiState: () => ({ open_folder: openFolderRef.current }),
  });
  const cardsRowRef = useRef(null);
  const chatting = messages.length > 0;
  const scanned = scan.phase === 'done' && scan.result;

  // Disk picker: defaults to the system disk.
  const { drives, home, status: drivesStatus, plataforma } = useDrives();
  const targets = useMemo(() => buildTargets(drives, home), [drives, home]);
  const [target, setTarget] = useState(null);
  const chosen = targets.find((t) => t.path === target) ?? targets.find((t) => t.tag === 'sistema') ?? targets[0];

  // Latest tool call of the agent message currently being produced.
  const live = busy ? messages.at(-1) : null;
  const currentTool = live?.steps.findLast((s) => s.type === 'action')?.text;

  const greeting = desktop.precisaChave
    ? GREETINGS.setup
    : scanned
      ? `Pronto! ${formatCount(scan.result.files_scanned)} arquivos analisados (${bytesLabel(scan.result.total_bytes)}).`
      : scan.phase === 'scanning'
        ? `Escaneando ${chosen?.short ?? 'seus arquivos'}… pode levar alguns minutos.`
        : (GREETINGS[scan.phase] ?? GREETINGS.idle);

  // Priority: a cleanup proposal from an MCP client waits for the user's decision above all.
  const mainCard =
    propostasMcp.atual || propostasMcp.ultima ? (
      <PropostaMcp
        proposta={propostasMcp.atual}
        ultima={propostasMcp.atual ? null : propostasMcp.ultima}
        restantes={propostasMcp.restantes}
        decidindo={propostasMcp.decidindo}
        onDecide={propostasMcp.decidir}
        onFechar={propostasMcp.fecharUltima}
        lixeira={plataforma.lixeira}
      />
    ) : desktop.mcpAberta ? (
      // Opened from the menu: shows even before the LLM key is set (MCP doesn't need it).
      <ConfigMcp mcp={desktop.mcp} onDefinir={desktop.definirMcp} onCopiar={desktop.copiarMcp} onFechar={desktop.fecharMcp} />
    ) : desktop.licencaAberta ? (
      <ConfigLicenca
        licenca={desktop.licenca}
        onRegistrar={desktop.registrarLicenca}
        onRemover={desktop.removerLicenca}
        onFechar={desktop.fecharLicenca}
      />
    ) : desktop.mostrarConfig ? (
      <ConfigChave
        atual={desktop.chave}
        onSalvar={desktop.salvarChave}
        onUsarLocal={desktop.usarLocal}
        onUsarNuvem={desktop.usarNuvem}
        onModelosLocais={desktop.modelosLocais}
        onCancelar={desktop.fecharConfig}
      />
    ) : chatting ? (
      <ChatThread messages={messages} onReset={reset} onDecide={decide} busy={busy} lixeira={plataforma.lixeira} />
    ) : scanned ? (
      <ScanCard scan={scan.result} onRescan={scan.choose} onAsk={send} />
    ) : (
      <div className="card-pilha">
        {/* Optional license invite (WinRAR model): a slim strip above the scan card, only on the
            start screen. It never replaces or blocks anything; scan, chat and agent work the same. */}
        {desktop.convite && scan.phase === 'idle' && (
          <ConviteLicenca
            paginaDeCompra={desktop.licenca?.paginaDeCompra}
            onVerLicenca={desktop.abrirLicenca}
            onFechar={desktop.adiarConvite}
          />
        )}
        <StartScan
          phase={scan.phase}
          progress={scan.progress}
          error={scan.error}
          targets={targets}
          targetsStatus={drivesStatus}
          target={chosen?.path}
          onTarget={setTarget}
          onStart={scan.start}
          onCancel={scan.cancel}
        />
      </div>
    );

  return (
    <main className="app">
      <CenaSegura>
        <Suspense fallback={null}>
          <AgentScene clearOfRef={cardsRowRef} />
        </Suspense>
      </CenaSegura>

      {desktop.desktop && <div className="desktop-drag" aria-hidden="true" />}

      <header className="brand">
        <span className="brand__mark" aria-hidden="true" />
        cleanchain
      </header>

      <AgentStatus
        scan={scan}
        thinking={busy}
        currentTool={currentTool}
        awaitingApproval={awaitingApproval}
        problemaIa={saudeIa.problema}
      />
      {desktop.desktop && <DesktopMenu desktop={desktop} problemaIa={saudeIa.problema} iaOk={saudeIa.saude?.estado === 'ok'} />}

      <section className={`left${chatting ? ' is-chatting' : ''}`}>
        <HeroIntro compact={chatting} greeting={greeting} titulo={plataforma.titulo} />
        {/* Main card + scan charts share one row, vertically centred together. */}
        <div className="insights-row" ref={cardsRowRef}>
          {mainCard}
          {scanned && (
            <div className="insights-side">
              <Sunburst
                scan={scan.result}
                command={sunburstCommand}
                onFolderChange={handleFolderChange}
                ignoraMaiusculas={plataforma.ignora_maiusculas}
              />
              <FileTypesChart byType={scan.result.by_type} totalBytes={scan.result.total_bytes} />
            </div>
          )}
        </div>
        <ChatInput
          onSend={send}
          busy={busy}
          locked={awaitingApproval}
          showSuggestions={!chatting}
          vozDisponivel={!desktop.iaLocal}
        />
      </section>

      <SystemFooter refreshKey={`${scan.result?.file ?? ''}:${busy}`} />
    </main>
  );
}
