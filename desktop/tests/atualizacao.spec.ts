// Atualização pelo app sem assinatura de código: regras puras de desktop/main/atualizacao-regras.ts
// (não abre o app).
import { expect, test } from '@playwright/test';
import crypto from 'node:crypto';
import { CHAVE_PUBLICA } from '../main/atualizacao-chave-publica';
import { CHAVE_PUBLICA as CHAVE_DAS_LICENCAS } from '../main/licenca-chave-publica';
import { assinar, conferir, InfoDaVersao, manifestoDe } from '../main/atualizacao-regras';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');

// Como os latest*.yml que o electron-builder publica (Windows e Linux).
const windows: InfoDaVersao = {
  version: '1.3.0',
  files: [{ url: 'CleanChain-Setup-1.3.0.exe', sha512: 'aaa==' }],
  path: 'CleanChain-Setup-1.3.0.exe',
  sha512: 'aaa==',
};
const linux: InfoDaVersao = {
  version: '1.3.0',
  files: [
    { url: 'CleanChain-1.3.0-linux-x86_64.AppImage', sha512: 'bbb==' },
    { url: 'CleanChain-1.3.0-linux-amd64.deb', sha512: 'ccc==' },
  ],
  path: 'CleanChain-1.3.0-linux-x86_64.AppImage',
  sha512: 'bbb==',
};

test('a assinatura dos três sistemas confere com o latest*.yml de cada um', () => {
  const assinado = assinar(manifestoDe([windows, linux]), privateKey);
  expect(() => conferir(assinado, windows, publicKey)).not.toThrow();
  expect(() => conferir(assinado, linux, publicKey)).not.toThrow();
});

test('instalador trocado, versão diferente ou arquivo a mais é recusado', () => {
  const assinado = assinar(manifestoDe([windows, linux]), privateKey);
  const trocado = { ...windows, files: [{ url: 'CleanChain-Setup-1.3.0.exe', sha512: 'zzz==' }], sha512: 'zzz==' };
  expect(() => conferir(assinado, trocado, publicKey)).toThrow('não está assinado');
  expect(() => conferir(assinado, { ...windows, version: '1.4.0' }, publicKey)).toThrow('não da 1.4.0');
  const aMais = { ...linux, files: [...linux.files!, { url: 'outro.AppImage', sha512: 'ddd==' }] };
  expect(() => conferir(assinado, aMais, publicKey)).toThrow('outro.AppImage não está assinado');
  expect(() => conferir(assinado, { version: '1.3.0', files: [] }, publicKey)).toThrow('nenhum instalador');
});

test('assinatura de outra chave, adulterada ou mal formada é recusada', () => {
  const outra = crypto.generateKeyPairSync('ed25519').privateKey;
  expect(() => conferir(assinar(manifestoDe([windows]), outra), windows, publicKey)).toThrow('não confere');

  // Troca o sha512 dentro dos dados assinados sem refazer a assinatura.
  const envelope = JSON.parse(assinar(manifestoDe([windows]), privateKey));
  const dados = JSON.parse(Buffer.from(envelope.dados, 'base64url').toString('utf8'));
  dados.arquivos['CleanChain-Setup-1.3.0.exe'] = 'zzz==';
  envelope.dados = Buffer.from(JSON.stringify(dados)).toString('base64url');
  expect(() => conferir(JSON.stringify(envelope), windows, publicKey)).toThrow('não confere');

  expect(() => conferir('não é json', windows, publicKey)).toThrow('inválida');
  expect(() => conferir('{}', windows, publicKey)).toThrow('inválida');
  expect(() => conferir(undefined, windows, publicKey)).toThrow('inválida');
  expect(() => conferir('x'.repeat(70_000), windows, publicKey)).toThrow('inválida');
});

test('manifesto: versões ou hashes divergentes entre os latest*.yml não são assinados', () => {
  expect(() => manifestoDe([windows, { ...linux, version: '1.2.9' }])).toThrow('Versões diferentes');
  const dobrado = { ...linux, files: [{ url: 'CleanChain-Setup-1.3.0.exe', sha512: 'outro==' }] };
  expect(() => manifestoDe([windows, dobrado])).toThrow('Dois hashes');
  expect(() => manifestoDe([{ version: '1.3.0', files: [{ url: 'x.exe' }] }])).toThrow('sem sha512');
});

test('a chave pública do app é Ed25519, própria das atualizações e não aceita chaves de teste', () => {
  expect(crypto.createPublicKey(CHAVE_PUBLICA).asymmetricKeyType).toBe('ed25519');
  expect(CHAVE_PUBLICA).not.toBe(CHAVE_DAS_LICENCAS);
  expect(() => conferir(assinar(manifestoDe([windows]), privateKey), windows, CHAVE_PUBLICA)).toThrow('não confere');
});
