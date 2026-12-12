// AI health alert: short texts per state (same names as desktop/main/saude-ia-regras.ts and
// backend/app/erros_llm.py). Groq/OpenAI don't expose key expiration or balance, so the alert
// covers what can be detected: rejected key, limits, credits, connection, local server.

const hora = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

const TEXTOS = {
  chave_invalida: () => 'chave recusada pelo provedor',
  limite: (ate) => (ate ? `limite por minuto · libera às ${hora(ate)}` : 'limite por minuto · aguarde'),
  limite_diario: (ate) => (ate ? `limite do dia atingido · libera às ${hora(ate)}` : 'limite do dia atingido'),
  sem_credito: () => 'créditos do provedor esgotados',
  sem_conexao: () => 'sem conexão com o provedor',
  provedor_instavel: () => 'provedor instável agora',
  local_fora: () => 'servidor local fora do ar',
  modelo_ausente: () => 'modelo local não encontrado',
};

/** The problem to show now, or null (ok, unknown state, no key yet, or a limit already over). */
export function problemaDaIa(saude, agora = Date.now()) {
  const texto = saude && TEXTOS[saude.estado];
  if (!texto) return null;
  if (saude.ate && saude.ate <= agora) return null;
  return { estado: saude.estado, texto: texto(saude.ate) };
}
