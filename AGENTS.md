<!-- repo-brain:start -->

## Repo brain — duas camadas

O conhecimento deste repo está em duas camadas. Elas erram em lugares
diferentes, então a escolha entre as duas importa.

### Camada 1 — prosa, entre repos: Vammo Mind

As notas em `.brain/` deste repo (e de todos os outros) já estão indexadas no
**Vammo Mind**. Não há índice local de notas para construir: o connector já vem
com a tua sessão.

Use a camada 1 para **por que, como e o quê** — decisão, gotcha, histórico,
conceito, qualquer pergunta que cruze repos, e qualquer pergunta feita em
linguagem natural.

1. `query` — busca semântica com expansão. É a primeira parada.
2. `search` — quando você já tem o termo exato.

### Camada 2 — código, este repo: grafo do Graphify

Um grafo determinístico do código, gerado por parsing AST. Sem embedding e sem
modelo de linguagem.

- **`graphify-out/GRAPH_REPORT.md` está commitado.** Leia direto: traz o mapa do
  repo, os hubs, os nós mais conectados e os ciclos de import. Não precisa
  instalar nada.
- **Para consultar o grafo**, rode o Graphify (veja `docs/repo-brain.md`):
  `graphify query "<símbolo>"`, `graphify path <a> <b>`, `graphify explain <x>`.
  `graphify query "<Classe>" --context call` devolve só o nó da classe.
  Para saber quem chama, use `graphify affected "<símbolo>"` ou consulte o método.

Use a camada 2 para **onde e quem**: onde um símbolo está definido, quem chama
um método, quem injeta um serviço, o que quebra se você mudar uma classe.

### A regra que evita a perda de tempo

**Pergunta vaga vai para o Mind, não para o grafo.** A busca do grafo é lexical:
ela casa palavras com nomes de símbolo. Uma pergunta como "quem consome os
eventos de X" faz o grafo casar a palavra "consome" com um decorator qualquer e
devolver centenas de nós irrelevantes. O Mind responde essa mesma pergunta.

Inverso também vale: "quem chama `stage()`" é do grafo, não do Mind.

### Antes de confiar no grafo, cheque a idade

O `GRAPH_REPORT.md` abre com `Built from commit: <sha>`. Compare com
`git rev-parse HEAD`. Se divergir muito, o grafo é pista e não verdade —
regenere, ou confirme no código antes de agir.

### Escrever de volta (é assim que a camada 1 cresce)

Quando você aprender algo durável — uma decisão, um gotcha não óbvio, uma causa
raiz — escreva em `.brain/` (`decisions/`, `context/` ou `learnings/`):

- um tópico por arquivo, slug descritivo;
- primeira linha resume o arquivo em uma frase;
- acrescente, não sobrescreva. O valor está na acumulação.

O markdown em `.brain/` é a fonte de verdade e é o insumo do Mind. Não ponha
conteúdo real em `README.md`, `index.md`, `schema.md` ou `log.md` — esses são
tratados como meta e não são indexados.

<!-- repo-brain:end -->
