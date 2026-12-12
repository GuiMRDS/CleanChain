import { useCallback, useEffect, useState } from 'react';
import { problemaDaIa } from './saudeIa.js';

// AI health: the desktop app checks the key (or local server) on open, without spending tokens
// (`conferir`, window.cleanchain.chave.saude). Chat errors carry a `motivo` (backend
// app/erros_llm.py) and win until the limit is over or the next answer works. In the browser
// (dev mode) there is no check: only chat errors feed it.
export function useSaudeIa(conferir) {
  const [saude, setSaude] = useState(null); // { estado, ate?, doChat? }
  const [, setTique] = useState(0);

  const conferirAgora = useCallback(() => {
    if (!conferir) return;
    conferir()
      .then((s) => setSaude((atual) => (atual?.doChat ? atual : s)))
      .catch(() => {});
  }, [conferir]);

  useEffect(() => conferirAgora(), [conferirAgora]); // on open (and after a new key: the window reloads)

  // A limit with a known end clears itself: re-render when it's over.
  useEffect(() => {
    if (!saude?.ate) return undefined;
    const t = setTimeout(() => setTique((n) => n + 1), Math.max(0, saude.ate - Date.now()) + 500);
    return () => clearTimeout(t);
  }, [saude]);

  /** Chat `error` event: a known motive becomes the alert; an unknown one triggers a check. */
  const aoErroDoChat = useCallback(
    (evento) => {
      if (evento?.motivo) setSaude({ estado: evento.motivo, ate: evento.ate, doChat: true });
      else conferirAgora();
    },
    [conferirAgora]
  );

  /** The agent answered: whatever the chat reported is over. */
  const aoRespostaOk = useCallback(() => setSaude((atual) => (atual?.doChat ? { estado: 'ok' } : atual)), []);

  return { saude, problema: problemaDaIa(saude), aoErroDoChat, aoRespostaOk };
}
