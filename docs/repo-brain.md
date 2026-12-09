# repo-brain — as duas camadas de conhecimento deste repo

O conhecimento deste repo vive em duas camadas, com donos e ferramentas
diferentes. Saber qual usar economiza a maior parte do tempo.

|          | Camada 1 — prosa           | Camada 2 — código              |
| -------- | -------------------------- | ------------------------------ |
| Conteúdo | as notas em `.brain/`      | grafo AST deste repo           |
| Índice   | **Vammo Mind** (hospedado) | **Graphify** (local)           |
| Escopo   | todos os repos             | este repo                      |
| Setup    | nenhum                     | um comando                     |
| Responde | por que, como, conceito    | onde, quem chama, o que quebra |

## O que está commitado

```
.brain/                        COMMITADO   as notas — fonte de verdade da camada 1
├── decisions/                             decisões de arquitetura e produto
├── context/                               como as coisas funcionam, gotchas, glossário
└── learnings/                             postmortems, notas de depuração
graphify-out/GRAPH_REPORT.md   COMMITADO   o mapa do código, legível sem instalar nada
graphify-out/graph.json        IGNORADO    ~30 MB, derivado, reconstrói em ~20 s
AGENTS.md / CLAUDE.md          COMMITADO   instruções para agentes
```

## Camada 1 — prosa: nada para instalar

As notas em `.brain/` **já estão indexadas no Vammo Mind**, junto com as dos
outros repos. O connector vem com a tua sessão, então não há índice local para
construir nem bootstrap para rodar.

Consulte com `query` (busca semântica) e depois `search` (termo exato). Escreva
findings durables de volta em `.brain/` — é o insumo do Mind, e é assim que a
camada cresce.

## Camada 2 — código: um comando

Precisa do [uv](https://docs.astral.sh/uv/). Ele resolve o Python sozinho — o
pacote pede 3.10 ou mais novo, e o uv baixa uma versão compatível se a tua não
servir. Se ainda não tem o uv:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Depois:

```bash
uv tool install "graphifyy[mcp]==0.9.103"
```

A versão é pinada de propósito. O Graphify é pré-1.0 e lança quase todo dia;
sem pin, dois desenvolvedores geram grafos diferentes do mesmo repo.
O pin 0.9.103 tem wheel SHA-256 `7948c030f8b04153d88bc1ee23a485ddaa0c2d6aaa03a748c177e3c217bcfe34`; o fallback auditado é 0.9.61, com SHA-256 `7e11f2fd61b61552a17f8db1d4dadf8318b295436e61d997b5d85318cceccc6e`.

Se o comando `graphify` não aparecer depois da instalação, o diretório de
executáveis do uv não está no PATH — rode `uv tool update-shell` e abra um
terminal novo.

Para construir o grafo local:

```bash
graphify extract . --code-only
```

Cerca de 20 s num repo de 3 mil arquivos. `--code-only` mantém tudo local: o
parsing é AST, sem modelo de linguagem, sem chave de API e sem egresso.

Para consultar:

```bash
graphify query "CoalescedWriteBufferService"   # onde está, métodos, consumidores
graphify query "stage" --context call          # só o nó da classe
graphify affected "stage"                      # quem chama o símbolo
graphify query "SomeService.handle"             # consulte o método para achar chamadores
graphify path <a> <b>                          # como dois símbolos se conectam
```

Opcional, para expor por MCP. O pacote instala um executável dedicado:

```bash
graphify-mcp graphify-out/graph.json
```

Use esse, e não `python -m graphify.serve`: com `uv tool install` o pacote fica
num ambiente isolado, então o `python` do sistema não o encontra.

## Como o grafo se mantém atualizado

Se este repo usa husky, o `install.sh` acrescentou um bloco ao `.husky/pre-push`
que reconstrói o **grafo local** a cada push. Ele nunca reescreve o
`GRAPH_REPORT.md` commitado — se reescrevesse, todo push deixaria o working tree
sujo — e nunca falha o push.

Se não há husky, o refresh é manual: rode o `extract` acima quando precisar.

Para atualizar o `GRAPH_REPORT.md` commitado, regenere o grafo a frio pelo
`install.sh` ou remova `graphify-out/` inteira antes de rodar estes dois
comandos. O build recria o relatório; revise e commite-o no PR:

```bash
rm -rf graphify-out
graphify extract . --code-only
graphify cluster-only . --no-label --no-viz
```

### Antes de confiar no grafo, cheque a idade

O relatório abre com `Built from commit: <sha>`. Compare com
`git rev-parse HEAD`. Se divergir muito, trate o grafo como pista e confirme no
código — um número de linha errado é pior que nenhum.

## O que cada camada erra

**A camada 2 erra em pergunta vaga.** A busca do grafo é lexical: ela casa
palavras com nomes de símbolo. Perguntar "quem consome os eventos de X" faz a
palavra "consome" casar com algum decorator e devolver centenas de nós
irrelevantes. Essa pergunta é da camada 1.

**A camada 2 fica caro em entidade central.** Um símbolo muito conectado devolve
resposta grande ou truncada. Estreite com `--context call` (ou `field`, `import`)
em vez de aumentar o budget.

**A camada 2 não cruza repositório.** Produtor e consumidor de um evento Kafka
estão em repos diferentes; o grafo deste repo não vê o outro lado.

**A camada 1 erra em pergunta estrutural.** "Quem chama `stage()`" não se
responde por busca semântica em prosa. Essa é da camada 2.

## Gotcha da CLI

A CLI do Graphify parseia os argumentos à mão e **ignora flag desconhecida em
silêncio**. `--context-filter` não existe: o certo é `--context`. O resultado
sai idêntico ao sem-filtro e parece legítimo. Se uma flag não mudou nada,
desconfie dela antes de desconfiar da ferramenta.
