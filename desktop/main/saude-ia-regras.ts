// Alerta da IA: regras puras, sem Electron, testadas à parte (desktop/tests/saude-ia.spec.ts).
// Quem faz o pedido ao provedor é saude-ia.ts.
//
// Groq e OpenAI não informam data de expiração nem saldo de uma chave comum. O que dá para saber
// sem gastar tokens: pedir a lista de modelos (/models). 401/403 = chave recusada (inválida ou
// apagada no painel); 429 = limite (ou créditos esgotados, na OpenAI). O limite diário e o
// "créditos acabaram" quase sempre só aparecem numa conversa: esses vêm do erro do chat
// (backend/app/erros_llm.py), com os mesmos nomes de motivo.

export type EstadoIa =
  | 'ok'
  | 'sem_chave'
  | 'chave_invalida'
  | 'limite'
  | 'limite_diario'
  | 'sem_credito'
  | 'sem_conexao'
  | 'provedor_instavel'
  | 'local_fora'
  | 'modelo_ausente';

export interface SaudeIa {
  estado: EstadoIa;
  ate?: number; // limites: quando libera (epoch ms), se o provedor disser
}

export const ENDERECO_DOS_MODELOS = {
  groq: 'https://api.groq.com/openai/v1/models',
  openai: 'https://api.openai.com/v1/models',
} as const;

const SEGUNDOS: Record<string, number> = { ms: 0.001, s: 1, m: 60, h: 3600 };

/** Segundos até liberar: cabeçalho retry-after ou "try again in 7m12.5s" no corpo. */
export function esperaEmSegundos(retryAfter: string | null, corpo: string): number | undefined {
  const n = retryAfter === null ? NaN : Number(retryAfter);
  if (Number.isFinite(n) && n >= 0) return n;
  const achou = /try again in\s+((?:\d+(?:\.\d+)?(?:ms|h|m|s))+)/i.exec(corpo);
  if (!achou) return undefined;
  let total = 0;
  for (const [, valor, unidade] of achou[1].matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) total += Number(valor) * SEGUNDOS[unidade];
  return total;
}

/** O que a resposta do /models diz sobre a chave. */
export function classificarResposta(status: number, corpo: string, retryAfter: string | null, agora: number): SaudeIa {
  if (status >= 200 && status < 300) return { estado: 'ok' };
  if (status === 401 || status === 403) return { estado: 'chave_invalida' };
  const baixo = corpo.toLowerCase();
  if (status === 429) {
    if (baixo.includes('insufficient_quota') || baixo.includes('exceeded your current quota')) return { estado: 'sem_credito' };
    const estado = /per day|\(tpd\)|\(rpd\)/.test(baixo) ? 'limite_diario' : 'limite';
    const espera = esperaEmSegundos(retryAfter, corpo);
    return espera === undefined ? { estado } : { estado, ate: Math.round(agora + espera * 1000) };
  }
  if (status >= 500) return { estado: 'provedor_instavel' };
  return { estado: 'chave_invalida' }; // 400/404 no /models: a chave não serve para este provedor
}

/** IA local: o servidor respondeu com estes modelos; o escolhido ainda está lá? */
export function classificarLocal(modelos: ReadonlyArray<{ nome: string }>, escolhido: string): SaudeIa {
  return modelos.some((m) => m.nome === escolhido) ? { estado: 'ok' } : { estado: 'modelo_ausente' };
}
