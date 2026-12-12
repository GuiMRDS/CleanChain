# Changelog

Todas as mudanças relevantes do CleanChain ficam aqui. O formato segue o
[Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e as versões seguem o
[Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

### Adicionado

- **Atualização pelo próprio app no Windows e no Linux**, sem abrir o GitHub: o app baixa a versão
  nova e instala com **Reiniciar e atualizar** (ou ao fechar). Sem assinatura de código, ele só
  aceita uma versão assinada com a chave Ed25519 das atualizações, que fica fora do GitHub
  (`atualizacao-assinada.json` em cada Release): uma conta do GitHub invadida não consegue
  publicar uma atualização que os apps instalem. No `.deb`, o sistema pede a senha ao instalar.
  No macOS (sem a assinatura da Apple, o sistema não deixa o app se substituir), **Baixar e abrir
  a versão nova** baixa o `.dmg` para Downloads, confere com a mesma assinatura e o sha512, marca
  como baixado da internet (o Gatekeeper continua conferindo) e o abre no Finder: falta só arrastar
  para Aplicativos. Esse caminho foi testado só pelo CI e pelos testes, não num Mac de verdade.
- O Release nasce em rascunho e é publicado por `node scripts/atualizacao.mjs assinar <tag>`.
- **Alerta da IA:** o status do agente e o menu do app avisam quando a chave foi recusada
  (inválida ou apagada no painel do provedor), quando o limite por minuto ou do dia acabou (com a
  hora em que libera), quando os créditos da OpenAI acabaram, quando falta conexão e, com IA
  local, quando o Ollama/LM Studio ou o modelo escolhido não respondem. O app confere a chave ao
  abrir, pedindo a lista de modelos (não gasta tokens). Groq e OpenAI não informam data de
  expiração nem saldo de uma chave comum, então isso não aparece.
- As mensagens de erro do chat dizem qual desses problemas aconteceu (antes, todo 429 virava
  "limite por minuto").

> Quem tem a v1.2.0 ou anterior ainda recebe só o aviso: baixe esta versão pela página uma última
> vez; daí em diante, as atualizações vêm pelo app.

## [1.2.0] - 2026-12-11

Licença opcional, dependências atualizadas e o projeto com lint e formatação automáticos.

### Adicionado
- **Licença opcional, no modelo WinRAR:** o app continua completo e gratuito; uma licença de
  pagamento único tira o convite ocasional (depois de 30 dias de uso, no máximo 1 vez por semana,
  só na tela inicial) e mostra *Licenciado para <nome>* no menu. A chave é conferida offline
  (assinatura Ed25519), sem servidor e sem enviar nada. O convite é uma faixa fina acima do
  card de scan: não substitui a tela nem pede resposta, e o scan, o chat e o agente funcionam
  igual com ou sem licença.

### Corrigido
- "Error occurred in handler for 'chave:modelosLocais'" no log quando o Ollama/LM Studio está
  desligado: erros de uso (servidor local fora do ar, chave colada errada) voltam do IPC como
  resposta e aparecem só na tela, sem parecer defeito no log.

### Segurança
- Electron 45.4 → 45.7 (correções do Chromium) e atualizações de Vite, FastAPI, Uvicorn e OpenAI.
- LangChain/LangGraph ficam nas versões anteriores de propósito: as versões novas do `langsmith`
  e do `langgraph-sdk` trocaram o `orjson` por um pacote recém-criado (`meteorjson`), que não
  entra no app até a origem ser confirmada.

### Projeto
- Avaliação do agente com modelo real rodada no CI antes do release: 5/5 casos com `gpt-oss-20b`.
  O repositório não guarda chave de LLM: cada usuário coloca a própria no app, e a avaliação
  diária só roda se alguém cadastrar o segredo `GROQ_API_KEY`.
- Prettier e ESLint (configuração oficial do Vite para a interface; typescript-eslint para o
  Electron), `ruff` no Python, e pre-commit com Husky + lint-staged. O CI confere os três.
- Testes novos: mapa de pastas, voz, oportunidades e discos (cobertura do backend: 80% → 82%).

## [1.1.0] - 2026-11-25

IA local (Ollama e LM Studio), instalador menor e o agente avaliado com modelos reais.

### Adicionado
- **IA local:** o agente pode usar um modelo instalado no computador, pelo **Ollama** ou pelo
  **LM Studio**, em vez da Groq/OpenAI. A tela *Modelo de IA* lista os modelos instalados e mostra
  quais sabem usar ferramentas; trocar entre nuvem e local é pelo mesmo menu, e a chave da nuvem
  continua salva. Com a IA local, nada da conversa sai do computador (só `127.0.0.1` é aceito) e
  o microfone fica desligado.

### Alterado
- O item *Chave do modelo* do menu do app agora se chama *Modelo de IA*.
- **Instalador ~49 MB menor:** o servidor MCP agora é o próprio backend no modo `--mcp`
  (`resources/backend/cleanchain-backend --mcp`), em vez de um segundo executável. **Quem
  configurou um cliente MCP na 1.0.x precisa copiar a configuração de novo** na tela *Integração
  MCP* (o caminho antigo, `resources/mcp/cleanchain-mcp`, deixa de existir).

### Corrigido
- Na Groq gratuita, conversas seguidas batiam no limite de uso por minuto e mostravam erro na
  5ª pergunta; agora o app espera o tempo que a Groq indica e tenta de novo.

### Projeto
- Testes da interface com Vitest (contrato do chat, aprovação e fila de comandos de tela).
- Avaliação do agente com um modelo de verdade (`backend/evals/agente.py`), à mão e todo dia.
- Assinatura pronta para ativar: o Release assina e notariza no macOS quando houver o
  certificado da Apple (o do Windows já estava pronto), e só o build assinado se atualiza sozinho.

## [1.0.1] - 2026-11-25

Melhorias de privacidade e segurança vindas da análise de arquitetura (ver [docs/roadmap.md](docs/roadmap.md)).

### Alterado
- **Atualizações:** enquanto os instaladores não têm assinatura de código, o app só **avisa** que
  há versão nova (em todos os sistemas) e abre a página de download. Sem assinatura, instalar
  sozinho confiaria só no hash publicado no próprio Release.
- **Privacidade:** a sua pasta de usuário vai para o provedor do modelo como `~`, sem o seu nome
  de usuário do sistema (prompt, mensagens, contexto da tela e resultados das ferramentas). O
  caminho real volta só no computador, antes de qualquer ação, e passa pelas mesmas regras de
  exclusão.

### Corrigido
- O backend não subia no Windows com o **Smart App Control** ligado: a DLL do `ormsgpack` 1.13.1
  (dependência do agente) ainda não tem reputação e era bloqueada. No Windows, fixada a 1.12.x.
- Rodando pelo código, a barra de tarefas do Windows mostrava o ícone do Electron.

## [1.0.0] - 2026-11-24

Primeira versão pública: limpeza de disco com um agente de IA que só apaga com a sua aprovação,
como app desktop para Windows, macOS e Linux, e também acessível por outros assistentes via MCP.

### Análise do disco
- Scan profundo por disco (`C:`, `D:`…, o disco do Mac, volumes do Linux) ou só da pasta do
  usuário, em paralelo, com progresso em %, cancelamento e resultado salvo para consulta.
- Mapa de pastas (sunburst) navegável, com a tabela de subpastas e arquivos da pasta aberta.
- Espaço por tipo de arquivo (vídeos, instaladores, imagens, documentos, máquinas virtuais…).
- Oportunidades de limpeza: caches e temporários conhecidos de cada sistema, duplicados
  **confirmados byte a byte**, arquivos grandes esquecidos há mais de um ano, idade dos dados e
  extensões que mais ocupam, com a estimativa "pode liberar ~X GB".

### Agente
- Agente ReAct (LangChain) que conversa sobre a última análise, em português, com respostas em
  streaming e cada passo visível (ação → observação).
- O agente abre as pastas no mapa enquanto explica e sabe qual pasta você está vendo.
- Limpeza com **aprovação humana**: o agente propõe, a tela mostra um cartão com cada item e o
  total, e nada é apagado até o seu clique. Os itens vão para a **Lixeira** do sistema.
- Entrada por voz (transcrição Whisper).
- Funciona com Groq (gratuito) ou OpenAI.

### Segurança
- Regras de exclusão por sistema (pastas do sistema e de programas, pasta do usuário e as
  principais dela, dados sensíveis como chaves SSH e Keychain, arquivos de sistema, raiz de
  disco, links e junctions), aplicadas **duas vezes**: ao montar o cartão e na hora de apagar.
- Limite de 100 itens por operação e nada fora da área escaneada.
- 356 testes automatizados no backend, incluindo 167 casos simulados das regras dos três
  sistemas e um retrato de 631 caminhos que garante as regras do Windows, além do teste de
  fumaça que abre o app de verdade nos três sistemas.

### App desktop
- Electron com o backend Python empacotado (PyInstaller), iniciado como processo filho numa
  porta aleatória, com token de uso único trocado por cookie de sessão.
- Electron endurecido: `contextIsolation`, `sandbox`, sem Node na interface, CSP restrita,
  navegação e pop-ups bloqueados, permissões negadas (exceto microfone), IPC com lista fechada
  e Electron Fuses.
- Janela integrada ao design (sem a moldura do sistema), menu do próprio app, telas de abertura
  e de erro com "Reiniciar", funcionamento sem WebGL e nenhum processo deixado para trás.
- Chave do LLM guardada no cofre do sistema (DPAPI, Keychain, GNOME Keyring/KWallet).
- Instaladores: `.exe` (Windows), `.dmg` (macOS Apple Silicon), `.AppImage` e `.deb` (Linux).
- Atualização automática no Windows e no AppImage; aviso de versão nova no macOS e no `.deb`.

### Integração MCP
- Executável `cleanchain-mcp` (stdio) para qualquer cliente MCP: Claude Desktop, Claude Code,
  Cursor, VS Code e outros agentes.
- Ferramentas de leitura (resumo, pasta, oportunidades, arquivos) e `propose_cleanup`, que só
  cria uma **proposta**: o usuário aprova no app, com notificação e o selo
  "Proposta via MCP: <cliente>". Propostas expiram em 30 minutos.
- Desligada por padrão; com token próprio, separado da sessão da interface.

### Projeto
- CI nos três sistemas e Release por tag que testa, empacota e publica os instaladores.
- Pipeline pronto para assinatura de código (Azure Artifact Signing) quando houver certificado.
- Licença MIT.

[1.2.0]: https://github.com/GuiMRDS/CleanChain/releases/tag/v1.2.0
[1.1.0]: https://github.com/GuiMRDS/CleanChain/releases/tag/v1.1.0
[1.0.1]: https://github.com/GuiMRDS/CleanChain/releases/tag/v1.0.1
[1.0.0]: https://github.com/GuiMRDS/CleanChain/releases/tag/v1.0.0
