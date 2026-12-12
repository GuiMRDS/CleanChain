// Alerta da IA: regras puras de desktop/main/saude-ia-regras.ts (não abre o app).
import { expect, test } from '@playwright/test';
import { classificarLocal, classificarResposta, esperaEmSegundos } from '../main/saude-ia-regras';

const AGORA = Date.UTC(2026, 11, 12, 14, 0, 0);

test('chave aceita, recusada ou de outro provedor', () => {
  expect(classificarResposta(200, '', null, AGORA)).toEqual({ estado: 'ok' });
  expect(classificarResposta(401, '{"error":{"code":"invalid_api_key"}}', null, AGORA)).toEqual({ estado: 'chave_invalida' });
  expect(classificarResposta(403, '', null, AGORA)).toEqual({ estado: 'chave_invalida' });
  expect(classificarResposta(404, '', null, AGORA)).toEqual({ estado: 'chave_invalida' });
});

test('limite por minuto e do dia, com a hora em que libera', () => {
  expect(classificarResposta(429, 'Rate limit reached', '20', AGORA)).toEqual({ estado: 'limite', ate: AGORA + 20_000 });
  const diario = 'Rate limit reached on tokens per day (TPD): Limit 200000. Please try again in 1h2m3.5s.';
  expect(classificarResposta(429, diario, null, AGORA)).toEqual({ estado: 'limite_diario', ate: AGORA + 3_723_500 });
  expect(classificarResposta(429, 'Rate limit reached', null, AGORA)).toEqual({ estado: 'limite' });
});

test('créditos esgotados na OpenAI e provedor fora do ar', () => {
  const semCredito = '{"error":{"message":"You exceeded your current quota","code":"insufficient_quota"}}';
  expect(classificarResposta(429, semCredito, '1', AGORA)).toEqual({ estado: 'sem_credito' });
  expect(classificarResposta(503, '', null, AGORA)).toEqual({ estado: 'provedor_instavel' });
});

test('tempo até liberar: cabeçalho primeiro, depois a mensagem', () => {
  expect(esperaEmSegundos('12', 'try again in 5s')).toBe(12);
  expect(esperaEmSegundos(null, 'Please try again in 350ms')).toBeCloseTo(0.35);
  expect(esperaEmSegundos('abc', 'try again in 2m')).toBe(120);
  expect(esperaEmSegundos(null, 'sem tempo')).toBeUndefined();
});

test('IA local: o modelo escolhido ainda está no servidor?', () => {
  const modelos = [{ nome: 'qwen3:8b' }, { nome: 'llama3.2' }];
  expect(classificarLocal(modelos, 'qwen3:8b')).toEqual({ estado: 'ok' });
  expect(classificarLocal(modelos, 'gpt-oss:20b')).toEqual({ estado: 'modelo_ausente' });
});
