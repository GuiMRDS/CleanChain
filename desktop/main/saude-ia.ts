// Alerta da IA: confere se a IA escolhida está funcionando, sem gastar tokens. Nuvem: pede a lista
// de modelos ao provedor com a chave salva. Local: pergunta ao Ollama/LM Studio (só 127.0.0.1) se
// o modelo escolhido ainda está lá. Chamado pela interface ao abrir o app e depois de um erro no
// chat (canal chave:saude). A chave nunca vai para o log: só o estado.
import log from 'electron-log/main';
import * as ia from './ia';
import { classificarLocal, classificarResposta, ENDERECO_DOS_MODELOS, type SaudeIa } from './saude-ia-regras';
import * as segredos from './segredos';

const logSaude = log.scope('saude-ia');
const TEMPO_LIMITE_MS = 8000;

export async function conferir(): Promise<SaudeIa & { conferidoEm: number }> {
  const saude = await conferirAgora();
  if (saude.estado !== 'ok') logSaude.info(`IA com problema: ${saude.estado}`);
  return { ...saude, conferidoEm: Date.now() };
}

async function conferirAgora(): Promise<SaudeIa> {
  const escolha = ia.status();
  if (escolha.ativo !== 'nuvem') {
    const local = escolha.local;
    if (!local) return { estado: 'local_fora' };
    try {
      return classificarLocal(await ia.modelosLocais(local.provedor, local.porta), local.modelo);
    } catch {
      return { estado: 'local_fora' };
    }
  }

  const atual = segredos.chaveAtual();
  if (!atual) return { estado: 'sem_chave' };
  let resposta: Response;
  try {
    resposta = await fetch(ENDERECO_DOS_MODELOS[atual.provedor], {
      headers: { Authorization: `Bearer ${atual.chave}` },
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch {
    return { estado: 'sem_conexao' };
  }
  // Só lê o corpo quando há erro (para achar "insufficient_quota" ou o tempo do limite).
  const corpo = resposta.ok ? '' : (await resposta.text().catch(() => '')).slice(0, 4000);
  return classificarResposta(resposta.status, corpo, resposta.headers.get('retry-after'), Date.now());
}
