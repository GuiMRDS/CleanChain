// Alerta da IA: textos por estado e o fim dos limites.
import { describe, expect, it } from 'vitest';
import { problemaDaIa } from './saudeIa.js';

const AGORA = new Date(2026, 11, 12, 14, 0, 0).getTime();

describe('problemaDaIa', () => {
  it('sem problema: ok, sem chave (a tela de configuração cuida) ou estado desconhecido', () => {
    expect(problemaDaIa(null, AGORA)).toBeNull();
    expect(problemaDaIa({ estado: 'ok' }, AGORA)).toBeNull();
    expect(problemaDaIa({ estado: 'sem_chave' }, AGORA)).toBeNull();
    expect(problemaDaIa({ estado: 'outro' }, AGORA)).toBeNull();
  });

  it('chave recusada, créditos e servidor local têm texto próprio', () => {
    expect(problemaDaIa({ estado: 'chave_invalida' }, AGORA).texto).toBe('chave recusada pelo provedor');
    expect(problemaDaIa({ estado: 'sem_credito' }, AGORA).texto).toMatch(/créditos/);
    expect(problemaDaIa({ estado: 'local_fora' }, AGORA).texto).toMatch(/servidor local/);
  });

  it('limite mostra a hora em que libera e some quando ela passa', () => {
    const ate = new Date(2026, 11, 12, 14, 32, 0).getTime();
    expect(problemaDaIa({ estado: 'limite_diario', ate }, AGORA).texto).toBe('limite do dia atingido · libera às 14:32');
    expect(problemaDaIa({ estado: 'limite', ate }, ate + 1)).toBeNull();
    expect(problemaDaIa({ estado: 'limite' }, AGORA).texto).toBe('limite por minuto · aguarde');
  });
});
