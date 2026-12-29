# Aero Raid Rank

> **Desenvolvido por Anderson Palezi**

Jogo de nave de rolagem vertical (*shmup*) no estilo dos clássicos de fliperama e do SNES, inspirado em *Aero Fighters*: você pilota um caça sobre cenários vistos de cima, derruba formações de inimigos vermelhos, coleta power-ups que evoluem o armamento **e a aparência da nave**, usa bombas especiais e enfrenta um chefão no fim de cada fase. Ao terminar a partida, sua pontuação entra em um **ranking compartilhado com os 10 melhores pilotos**.

## Como jogar

1. No menu, digite seu nome ou apelido (**opcional** — sem nome, você joga como "Piloto").
2. Toque em **JOGAR**.
3. Sobreviva às formações inimigas, colete os itens e destrua o chefão de cada fase para avançar.
4. Quando as vidas acabarem, a pontuação é salva automaticamente no ranking, com a sua posição.

## Controles

### No celular

| Ação | Como fazer |
| --- | --- |
| Pilotar e atirar | Arrastar o dedo sobre a tela do jogo |
| Bomba especial | Botão **BOMBA** abaixo da tela |
| Atirar parado | Segurar o botão **TIRO** |
| Pausar | Botão de pausa abaixo da tela |
| Som ligado/desligado | Botão de alto-falante abaixo da tela |

### No computador

| Ação | Tecla |
| --- | --- |
| Pilotar | Setas do teclado ou **W A S D** |
| Atirar | **Espaço** ou **Z** (segurar) |
| Bomba especial | **X** ou **B** |
| Pausar / continuar | **P** ou **Esc** |
| Som ligado/desligado | **M** |

## Mecânicas

### Evolução da nave (Lv1 a Lv5)

Coletar o power-up **P** (solto pelas aeronaves transportadoras e pelos chefões) sobe o nível do armamento — e a nave muda de aparência junto:

| Nível | Forma da nave | O que muda |
| --- | --- | --- |
| **Lv1** | Caça | Tiro simples, forma inicial |
| **Lv2** | Canhões | Ganha canhões nas asas e tiro duplo |
| **Lv3** | Pods | Pods laterais e tiro em leque |
| **Lv4** | Asas+ | Asas maiores, pintura de combate e tiro mais forte |
| **Lv5** | Drones | Forma final: dois drones acompanham a nave, com aura dourada |

- Pegar um **P** já no Lv5 vale **+5000 pontos**.
- Ao morrer, o nível de armamento cai 2 níveis (sem passar do Lv1).

### Itens

| Item | Efeito |
| --- | --- |
| **P** (verde) | Evolui o armamento e a nave (Lv1 → Lv5) |
| **B** | +1 bomba especial (máximo de 6) |
| ⭐ Estrela | +500 pontos |
| Vida extra | Como o limite é de 5 vidas por partida, vira bônus de **+5000 pontos** |

### Bomba especial

A bomba limpa a tela: destrói todos os inimigos comuns visíveis, apaga os tiros inimigos (cada um vira pontos) e causa dano pesado no chefão. Você começa com **3 bombas**, ganha +1 ao passar de fase e pode guardar até **6**.

### Vidas: máximo de 5 por partida

A partida tem **5 vidas no total, sem reposição**: começa com 5, cada morte tira exatamente 1 (com aviso na tela de quantas restam) e, ao zerar, é fim de jogo — sem *continue* automático. Item de vida extra e marco de pontuação (a cada 50.000 pontos) viram bônus de +5000 pontos em vez de vida nova.

### Cenários e chefões

São **8 cenários diferentes**, cada um com seu chefão com barra de vida no fim da fase:

| Fase | Cenário | Chefão |
| --- | --- | --- |
| 1 | Cidade | Bombardeiro Gigante |
| 2 | Alto Mar | Encouraçado |
| 3 | Deserto | Fortaleza do Deserto |
| 4 | Floresta e Rio | Hidroavião Gigante |
| 5 | Base Militar | Aeronave-Mãe |
| 6 | Montanhas de Neve | Bombardeiro Polar |
| 7 | Porto Industrial | Encouraçado do Porto |
| 8 | Ilha Vulcânica | Fortaleza de Lava |

Ao completar a volta (fase 9 em diante), os cenários voltam em outro horário — entardecer, noite e amanhecer — com os elementos rearranjados e dificuldade maior, para nenhuma fase parecer repetida. Destruir o chefão rende bônus de fase completa (5000 pontos + 1000 por bomba guardada) e solta um **P** e um **B**.

### Ranking Top 10

- Ao fim de cada partida, a pontuação é salva no servidor com nome/apelido, fase alcançada e data.
- O **top 10** aparece no menu (botão **RANKING TOP 10**), na tela de fim de jogo e, em telas largas, no painel ao lado do jogo.
- Empates favorecem quem chegou primeiro.
- O **HI-SCORE** no topo da tela mostra a maior pontuação já registrada.

## Tecnologias

- **TypeScript** em todo o projeto (cliente e servidor).
- **React 19** para as telas (menu, pausa, fim de jogo e ranking).
- **Canvas 2D** para o motor do jogo: cenários, naves, tiros, partículas e HUD são desenhados por código, sem imagens externas.
- **Web Audio API** para os efeitos sonoros gerados por código (tiros, explosões, power-ups).
- **Tailwind CSS 4** para a interface ao redor da tela do jogo.
- **TanStack Query** para buscar e atualizar o ranking.
- **Ações de servidor tipadas + Drizzle ORM + SQLite** para salvar e listar as pontuações do ranking.
- **Bun** como empacotador (*bundler*) do cliente e do servidor.
- Fontes **Press Start 2P**, **Rajdhani** e **Caveat** (Google Fonts) para o visual arcade e a assinatura do desenvolvedor.

## Estrutura de arquivos

```text
README.md                     Este arquivo
.gitignore                    Arquivos gerados que ficam fora do repositório
package.json                  Dependências e scripts do projeto
space.json                    Metadados do espaço (nome, descrição, entrada)
bunfig.toml                   Configuração do Bun
tsconfig.base.json            Configuração base do TypeScript
client/
  index.html                  Página inicial (fontes e título)
  build.mjs                   Empacotamento do cliente
  tsconfig.json               TypeScript do cliente
  src/
    main.tsx                  Ponto de entrada do React
    App.tsx                   Telas: menu, jogo, pausa, fim de jogo e ranking
    game.ts                   Motor do jogo (Canvas, cenários, inimigos, chefões, som)
    api.ts                    Cliente tipado das ações do servidor
    theme.css                 Tema visual arcade e efeito CRT
    globals.d.ts              Declarações de tipos do cliente
server/
  tsconfig.json               TypeScript do servidor
  src/
    actions.ts                Ações do ranking: listar top 10 e salvar pontuação
    schema.ts                 Tabela de pontuações (scores)
drizzle/
  0001_initial.sql            Migração inicial do banco
  0002_ranking_scores.sql     Migração da tabela do ranking
  meta/_journal.json          Registro das migrações
```

## Como executar

O Aero Raid Rank roda como um espaço (web artifact) da plataforma **Muse**: o cliente React e as ações de servidor tipadas usam o SDK da plataforma (`@hatch/space-sdk`), que fornece o banco SQLite do ranking e a comunicação cliente/servidor. Por isso, o projeto não é um site estático comum — para jogar, abra o espaço publicado; para estudar o código, os arquivos acima são exatamente os que rodam no jogo publicado.

Scripts disponíveis no `package.json` (usados pela plataforma na publicação):

| Script | O que faz |
| --- | --- |
| `bun run typecheck` | Confere os tipos do cliente e do servidor |
| `bun run build` | Empacota o servidor e o cliente |

Ficam fora deste repositório, de propósito:

- `app.db` e arquivos `-wal`/`-shm`: o banco de dados com as pontuações reais do ranking (dados dos jogadores, não código).
- `node_modules/`: dependências instaladas (são reinstaladas a partir do `package.json`).
- Pastas de build (`.space-build*`, `client/dist`, `server/dist`, `audits/`): arquivos gerados automaticamente a partir do código-fonte.
- `icon.webp`: ícone binário do espaço, gerenciado pela plataforma.
- `AGENTS.md` e `DATA-PLAN.md`: anotações internas da plataforma, não fazem parte do jogo.

## Crédito

**Desenvolvido por Anderson Palezi**
