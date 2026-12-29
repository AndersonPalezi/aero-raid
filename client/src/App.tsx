import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { GAME_H, GAME_W, RiverRaidGame, type HudState } from "./game";

const FIELDS = actionFields<typeof Actions>();

type RankingEntry = ApiResponse<typeof api, "listRanking">["entries"][number];
type Screen = "menu" | "playing" | "paused" | "gameover" | "ranking";

const CREDIT = "Desenvolvido por Anderson Palezi";

// Armazenamento seguro: em alguns webviews/iframes o localStorage lança
// exceção ao ser acessado. Sem proteção, isso derruba a primeira
// renderização (tela em branco) ou faz o botão JOGAR não responder.
function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Sem armazenamento disponível: o jogo segue normalmente.
  }
}

function formatScore(n: number): string {
  return n.toLocaleString("pt-BR");
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function App() {
  const queryClient = useQueryClient();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const gameRef = useRef<RiverRaidGame | null>(null);
  const runIdRef = useRef(0);
  const submittedRunRef = useRef(-1);

  const [screen, setScreen] = useState<Screen>("menu");
  const [rankingFrom, setRankingFrom] = useState<"menu" | "gameover">("menu");
  const [hud, setHud] = useState<HudState>({ score: 0, lives: 5, level: 1, power: 1, bombs: 3 });
  const [nickname, setNickname] = useState(() => storageGet("rr-nickname") ?? "");
  const [nameError, setNameError] = useState("");
  const [muted, setMuted] = useState(() => storageGet("rr-muted") === "1");
  const [localBest, setLocalBest] = useState(() => Number(storageGet("rr-best") ?? 0) || 0);
  const [finalScore, setFinalScore] = useState(0);
  const [finalLevel, setFinalLevel] = useState(1);
  const [saved, setSaved] = useState<{ id: number; position: number } | null>(null);
  const [saveError, setSaveError] = useState("");
  const [canvasSize, setCanvasSize] = useState({ w: GAME_W, h: GAME_H });

  const ranking = useQuery({
    queryKey: ["ranking"],
    queryFn: () => api.listRanking({}),
  });

  const submit = useMutation({
    mutationFn: (args: { name: string; score: number; level: number }) => api.submitScore(args),
    onSuccess: (data) => {
      setSaved({ id: data.id, position: data.position });
      setSaveError("");
      queryClient.setQueryData(["ranking"], { entries: data.entries, total: data.total });
    },
    onError: () => {
      setSaveError("Não foi possível salvar sua pontuação no ranking. Verifique a conexão e tente de novo.");
    },
  });

  const screenRef = useRef(screen);
  screenRef.current = screen;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  // HI-SCORE do HUD dentro do jogo: maior entre ranking e recorde local.
  const hiScore = Math.max(ranking.data?.entries[0]?.score ?? 0, localBest);
  const hiScoreRef = useRef(hiScore);
  hiScoreRef.current = hiScore;

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      storageSet("rr-muted", next ? "1" : "0");
      gameRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const togglePause = useCallback(() => {
    const game = gameRef.current;
    if (!game) return;
    if (screenRef.current === "playing") {
      game.setPaused(true);
      setScreen("paused");
    } else if (screenRef.current === "paused") {
      game.setPaused(false);
      setScreen("playing");
    }
  }, []);

  // Cria o motor uma vez; callbacks leem refs para não ficar desatualizados.
  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;
  const submitRef = useRef(submit.mutate);
  submitRef.current = submit.mutate;

  const createGame = useCallback((): RiverRaidGame | null => {
    if (gameRef.current) return gameRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return null;
    try {
      const game = new RiverRaidGame(canvas, {
        onHud: (h) => setHud(h),
        onPauseToggle: () => togglePause(),
        onMuteToggle: () => toggleMute(),
        onGameOver: (score, level) => {
          setFinalScore(score);
          setFinalLevel(level);
          setScreen("gameover");
          setLocalBest((prev) => {
            const best = Math.max(prev, score);
            storageSet("rr-best", String(best));
            return best;
          });
          if (submittedRunRef.current !== runIdRef.current) {
            submittedRunRef.current = runIdRef.current;
            const name = nicknameRef.current.trim();
            if (name) submitRef.current({ name, score, level });
          }
        },
      });
      game.setMuted(mutedRef.current);
      game.setHiScore(hiScoreRef.current);
      gameRef.current = game;
      return game;
    } catch {
      // Canvas indisponível neste aparelho: o menu continua de pé e o
      // botão JOGAR tenta criar o motor de novo, avisando se falhar.
      return null;
    }
  }, [toggleMute, togglePause]);

  useEffect(() => {
    createGame();
    return () => {
      gameRef.current?.destroy();
      gameRef.current = null;
    };
  }, [createGame]);

  useEffect(() => {
    gameRef.current?.setHiScore(hiScore);
  }, [hiScore]);

  // Dimensiona o canvas mantendo a proporção dentro da área disponível.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const fit = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const scale = Math.min(rect.width / GAME_W, rect.height / GAME_H);
      setCanvasSize({
        w: Math.max(200, Math.floor(GAME_W * scale)),
        h: Math.max(300, Math.floor(GAME_H * scale)),
      });
    };
    fit();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(fit);
      observer.observe(wrap);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
    };
  }, []);

  const startGame = (event?: FormEvent) => {
    event?.preventDefault();
    // Nome é opcional: tocar em JOGAR sempre começa a partida. Sem nome,
    // a pontuação entra no ranking como "Piloto".
    const name = nickname.trim() || "Piloto";
    if (name !== nickname) setNickname(name);
    setNameError("");
    storageSet("rr-nickname", name);
    setSaved(null);
    setSaveError("");
    runIdRef.current += 1;
    setHud({ score: 0, lives: 5, level: 1, power: 1, bombs: 3 });
    const game = createGame();
    if (!game) {
      setNameError("Não foi possível iniciar o jogo neste aparelho. Feche e abra de novo para tentar outra vez.");
      return;
    }
    game.setHiScore(hiScoreRef.current);
    setScreen("playing");
    try {
      game.startGame();
    } catch {
      // Se algo falhar ao iniciar (ex.: áudio), a partida já está na tela.
    }
  };

  const goMenu = () => {
    gameRef.current?.toAttract();
    setScreen("menu");
    void queryClient.invalidateQueries({ queryKey: ["ranking"] });
  };

  const openRanking = (from: "menu" | "gameover") => {
    setRankingFrom(from);
    setScreen("ranking");
    void queryClient.invalidateQueries({ queryKey: ["ranking"] });
  };

  const retrySave = () => {
    const name = nickname.trim() || "Piloto";
    setSaveError("");
    submit.mutate({ name, score: finalScore, level: finalLevel });
  };

  const inGame = screen === "playing" || screen === "paused";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(60% 42% at 50% 0%, rgba(34,211,238,0.16), transparent 70%), radial-gradient(50% 36% at 50% 108%, rgba(251,191,36,0.10), transparent 70%)",
        }}
      />

      <div className="relative mx-auto flex min-h-0 w-full max-w-[1020px] flex-1 gap-3 px-3 pt-2 pb-safe sm:px-4">
        {/* Coluna do jogo: a tela ocupa tudo, como no vídeo. O HUD
            (SCORE, logo, HI-SCORE, NÍVEL, vidas, crédito) é desenhado
            dentro do próprio canvas. */}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <div ref={wrapRef} className="relative flex min-h-0 flex-1 items-center justify-center py-1">
            <div
              className="crt relative overflow-hidden rounded-2xl shadow-[0_0_0_3px_#1e293b,0_0_0_5px_#0ea5e9,0_18px_50px_rgba(0,0,0,0.65),0_0_42px_rgba(14,165,233,0.25)]"
              style={{ width: canvasSize.w, height: canvasSize.h }}
            >
              <canvas
                ref={canvasRef}
                aria-label="Tela do jogo Aero Raid: caça sobre a cidade, atire nas formações inimigas vermelhas, pegue power-ups e destrua o chefão de cada fase"
                className="block h-full w-full touch-none select-none"
              />

              {screen === "menu" && (
                <div className="absolute inset-0 z-10 flex flex-col justify-end">
                  <div className="rise-in max-h-[66%] overflow-y-auto rounded-t-[22px] border-t border-cyan-400/35 bg-slate-950/82 px-5 pt-2.5 pb-3 backdrop-blur-md">
                    <p className="text-center font-[family-name:var(--font-arcade)] text-[9px] tracking-wider text-cyan-300">
                      MODO RANKING · TOP 10
                    </p>
                    <p className="mx-auto mt-1 max-w-[320px] text-center text-[14.5px] leading-snug font-semibold text-slate-200">
                      Derrube as formações vermelhas, evolua a nave com os power-ups P e entre para o top 10!
                    </p>
                    {/* noValidate + required={false}: nome opcional para jogar */}
                    <form onSubmit={startGame} noValidate className="mx-auto mt-2.5 w-full max-w-[320px]">
                      <label htmlFor="nickname" className="block text-left text-[11px] font-bold tracking-[0.16em] text-slate-300">
                        SEU NOME OU APELIDO (OPCIONAL)
                      </label>
                      <input
                        {...FIELDS.submitScore.name}
                        required={false}
                        id="nickname"
                        value={nickname}
                        onChange={(e) => {
                          setNickname(e.target.value);
                          if (nameError) setNameError("");
                        }}
                        placeholder="Ex.: Anderson"
                        autoComplete="nickname"
                        className="mt-1 w-full rounded-lg border border-cyan-400/40 bg-slate-950/80 px-3 py-2 text-center text-lg font-bold text-white placeholder:font-semibold placeholder:text-slate-500 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-400/40 focus:outline-none"
                      />
                      {nameError && (
                        <p role="alert" className="mt-1.5 text-sm font-semibold text-red-300">
                          {nameError}
                        </p>
                      )}
                      <button
                        type="submit"
                        className="mt-2.5 w-full rounded-xl bg-gradient-to-b from-amber-300 to-orange-500 px-4 py-2.5 font-[family-name:var(--font-arcade)] text-[13px] text-orange-950 shadow-[0_4px_0_#9a3412,0_10px_24px_rgba(249,115,22,0.4)] transition active:translate-y-0.5 active:shadow-[0_2px_0_#9a3412]"
                      >
                        ▶ JOGAR
                      </button>
                    </form>
                    <button
                      type="button"
                      onClick={() => openRanking("menu")}
                      className="mx-auto mt-2 block w-full max-w-[320px] rounded-xl border border-amber-400/50 bg-amber-400/10 px-4 py-2 font-[family-name:var(--font-arcade)] text-[11px] text-amber-300 transition hover:bg-amber-400/20 active:translate-y-0.5"
                    >
                      🏆 RANKING TOP 10
                    </button>
                    <details className="mx-auto mt-2 w-full max-w-[320px] rounded-xl bg-slate-900/70 ring-1 ring-white/10">
                      <summary className="cursor-pointer px-3 py-2 text-[12px] font-bold tracking-[0.14em] text-cyan-200">
                        EVOLUÇÃO DA NAVE E COMO JOGAR
                      </summary>
                      <div className="px-3 pb-3">
                        <ol className="grid grid-cols-5 gap-1 text-center">
                          {[
                            ["LV1", "Caça"],
                            ["LV2", "Canhões"],
                            ["LV3", "Pods"],
                            ["LV4", "Asas+"],
                            ["LV5", "Drones"],
                          ].map(([lv, label], i) => (
                            <li key={lv} className="rounded-md bg-white/5 px-0.5 py-1 ring-1 ring-white/10">
                              <span
                                className={`block leading-none ${i === 4 ? "text-amber-300" : "text-cyan-300"}`}
                                style={{ fontSize: 11 + i * 2.5 }}
                                aria-hidden
                              >
                                ✈
                              </span>
                              <span className="mt-0.5 block font-[family-name:var(--font-arcade)] text-[8px] text-white">{lv}</span>
                              <span className="block text-[11px] leading-tight font-bold text-slate-300">{label}</span>
                            </li>
                          ))}
                        </ol>
                        <ul className="mt-2.5 space-y-0.5 text-[14px] leading-snug font-semibold text-slate-200">
                          <li>⌨️ Setas ou WASD pilotam · Espaço/Z atira · X bomba</li>
                          <li>📱 No celular, arraste o dedo: pilota e atira</li>
                          <li>🟩 Pegue o P: o tiro e a nave evoluem até o Lv5</li>
                          <li>💣 A bomba limpa a tela · ⭐ estrela vale 500</li>
                          <li>✈️ Máximo de 5 vidas por partida; item de vida extra vale +5000</li>
                          <li>🌆 8 cenários: cidade, mar, deserto, floresta, base, neve, porto e vulcão</li>
                          <li>👾 Chefão no fim de cada fase · P pausa · M som</li>
                        </ul>
                      </div>
                    </details>
                    <p className="mt-2 text-center font-[family-name:var(--font-script)] text-[21px] whitespace-nowrap leading-none font-bold text-white [text-shadow:0_2px_8px_rgba(0,0,0,0.8)]">
                      {CREDIT}
                    </p>
                  </div>
                </div>
              )}

              {screen === "paused" && (
                <Overlay>
                  <div className="rise-in flex flex-col items-center px-6 text-center">
                    <h2 className="font-[family-name:var(--font-arcade)] text-lg text-white [text-shadow:0_3px_0_rgba(0,0,0,0.6)]">
                      PAUSADO
                    </h2>
                    <p className="mt-2 font-semibold text-slate-300">
                      {formatScore(hud.score)} pontos · fase {hud.level}
                    </p>
                    <button
                      type="button"
                      onClick={togglePause}
                      className="mt-5 w-56 rounded-xl bg-gradient-to-b from-amber-300 to-orange-500 px-4 py-3 font-[family-name:var(--font-arcade)] text-[12px] text-orange-950 shadow-[0_4px_0_#9a3412] transition active:translate-y-0.5"
                    >
                      ▶ CONTINUAR
                    </button>
                    <button
                      type="button"
                      onClick={() => startGame()}
                      className="mt-3 w-56 rounded-xl border border-cyan-400/50 bg-cyan-400/10 px-4 py-2.5 font-[family-name:var(--font-arcade)] text-[11px] text-cyan-200 transition hover:bg-cyan-400/20"
                    >
                      REINICIAR
                    </button>
                    <button
                      type="button"
                      onClick={goMenu}
                      className="mt-3 w-56 rounded-xl border border-white/20 bg-white/5 px-4 py-2.5 font-[family-name:var(--font-arcade)] text-[11px] text-slate-200 transition hover:bg-white/10"
                    >
                      MENU INICIAL
                    </button>
                  </div>
                </Overlay>
              )}

              {screen === "gameover" && (
                <Overlay>
                  <div className="rise-in flex max-h-full flex-col items-center overflow-y-auto px-5 py-4 text-center">
                    <h2 className="font-[family-name:var(--font-arcade)] text-lg text-red-400 [text-shadow:0_3px_0_rgba(0,0,0,0.65),0_0_20px_rgba(239,68,68,0.5)]">
                      FIM DE JOGO
                    </h2>
                    <p className="mt-3 text-[11px] font-bold tracking-[0.2em] text-slate-300">
                      {nickname.trim() ? `${nickname.trim().toUpperCase()} · ` : ""}FASE {finalLevel}
                    </p>
                    <p className="font-[family-name:var(--font-arcade)] text-[26px] text-amber-300 [text-shadow:0_3px_0_rgba(0,0,0,0.6)]">
                      {formatScore(finalScore)}
                    </p>
                    <p className="text-sm font-bold tracking-widest text-slate-400">PONTOS</p>
                    {submit.isPending && (
                      <p className="blink-soft mt-2 font-semibold text-cyan-200">Salvando no ranking…</p>
                    )}
                    {saved && (
                      <p className="mt-2 font-bold text-emerald-300">
                        {saved.position <= 10
                          ? `🎉 Você entrou no top 10: ${saved.position}º lugar!`
                          : `Sua posição no ranking: ${saved.position}º lugar.`}
                      </p>
                    )}
                    {saveError && (
                      <div className="mt-2">
                        <p role="alert" className="font-semibold text-red-300">{saveError}</p>
                        <button
                          type="button"
                          onClick={retrySave}
                          className="mt-2 rounded-lg border border-red-400/50 bg-red-400/10 px-3 py-1.5 font-bold text-red-200"
                        >
                          Tentar salvar de novo
                        </button>
                      </div>
                    )}
                    <RankingList
                      entries={ranking.data?.entries}
                      loading={ranking.isPending}
                      highlightId={saved?.id}
                      compact
                    />
                    <div className="mt-4 flex w-full max-w-[300px] flex-col gap-2.5">
                      <button
                        type="button"
                        onClick={() => startGame()}
                        className="w-full rounded-xl bg-gradient-to-b from-amber-300 to-orange-500 px-4 py-3 font-[family-name:var(--font-arcade)] text-[12px] text-orange-950 shadow-[0_4px_0_#9a3412] transition active:translate-y-0.5"
                      >
                        ▶ JOGAR DE NOVO
                      </button>
                      <button
                        type="button"
                        onClick={goMenu}
                        className="w-full rounded-xl border border-white/20 bg-white/5 px-4 py-2.5 font-[family-name:var(--font-arcade)] text-[11px] text-slate-200 transition hover:bg-white/10"
                      >
                        MENU INICIAL
                      </button>
                    </div>
                    <p className="mt-4 font-[family-name:var(--font-script)] text-[21px] whitespace-nowrap leading-none font-bold text-white [text-shadow:0_2px_8px_rgba(0,0,0,0.8)]">
                      {CREDIT}
                    </p>
                  </div>
                </Overlay>
              )}

              {screen === "ranking" && (
                <Overlay>
                  <div className="rise-in flex max-h-full flex-col items-center overflow-y-auto px-5 py-4 text-center">
                    <p className="text-3xl" aria-hidden>🏆</p>
                    <h2 className="mt-1 font-[family-name:var(--font-arcade)] text-[15px] text-amber-300 [text-shadow:0_3px_0_rgba(0,0,0,0.6)]">
                      RANKING
                    </h2>
                    <p className="mt-1 text-sm font-semibold text-slate-300">
                      Os 10 melhores pilotos
                      {ranking.data ? ` · ${ranking.data.total} ${ranking.data.total === 1 ? "partida" : "partidas"}` : ""}
                    </p>
                    <RankingList
                      entries={ranking.data?.entries}
                      loading={ranking.isPending}
                      error={ranking.isError}
                      highlightId={saved?.id}
                    />
                    <button
                      type="button"
                      onClick={() => setScreen(rankingFrom)}
                      className="mt-4 w-full max-w-[300px] rounded-xl bg-gradient-to-b from-amber-300 to-orange-500 px-4 py-3 font-[family-name:var(--font-arcade)] text-[12px] text-orange-950 shadow-[0_4px_0_#9a3412] transition active:translate-y-0.5"
                    >
                      VOLTAR
                    </button>
                  </div>
                </Overlay>
              )}
            </div>
          </div>

          {/* Controles abaixo da tela */}
          <div className="flex items-stretch gap-2.5 pb-1.5">
            {inGame && (
              <IconButton
                label={screen === "paused" ? "Continuar o jogo" : "Pausar o jogo"}
                onClick={togglePause}
              >
                {screen === "paused" ? <PlayIcon /> : <PauseIcon />}
              </IconButton>
            )}
            <IconButton label={muted ? "Ativar o som" : "Silenciar o som"} onClick={toggleMute}>
              {muted ? <VolumeXIcon /> : <VolumeIcon />}
            </IconButton>
            {inGame ? (
              <>
                <button
                  type="button"
                  aria-label="Usar bomba especial"
                  className="min-h-[52px] w-[104px] rounded-2xl border border-amber-400/50 bg-amber-400/15 font-[family-name:var(--font-arcade)] text-[11px] text-amber-200 shadow-[0_4px_0_rgba(120,53,15,0.9)] select-none active:translate-y-0.5 active:bg-amber-400/30 md:hidden"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    gameRef.current?.useBomb();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  💣 BOMBA
                </button>
                <button
                  type="button"
                  aria-label="Atirar"
                  className="min-h-[52px] flex-1 rounded-2xl bg-gradient-to-b from-red-400 to-red-600 font-[family-name:var(--font-arcade)] text-[13px] text-white shadow-[0_4px_0_#7f1d1d] select-none active:translate-y-0.5 active:shadow-[0_2px_0_#7f1d1d] md:hidden"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    gameRef.current?.setFiring(true);
                  }}
                  onPointerUp={() => gameRef.current?.setFiring(false)}
                  onPointerLeave={() => gameRef.current?.setFiring(false)}
                  onPointerCancel={() => gameRef.current?.setFiring(false)}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  TIRO
                </button>
                <p className="hidden flex-1 items-center justify-center text-center text-sm font-semibold text-slate-400 md:flex">
                  Setas ou WASD pilotam · Espaço/Z atira · X bomba · P pausa · M som
                </p>
              </>
            ) : (
              <p className="flex flex-1 items-center justify-center text-center text-sm font-semibold text-slate-400">
                <span className="md:hidden">Arraste o dedo para pilotar e atirar</span>
                <span className="hidden md:inline">Setas ou WASD pilotam · Espaço/Z atira · X bomba · P pausa · M som</span>
              </p>
            )}
          </div>
        </div>

        {/* Painel RANKING TOP 10 ao lado da tela em telas largas,
            como no vídeo. No celular ele fica nas telas de menu/fim. */}
        <aside
          aria-label="Ranking dos 10 melhores pilotos"
          className="hidden w-[252px] shrink-0 flex-col self-center rounded-2xl border border-amber-400/35 bg-slate-950/78 px-4 py-4 shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-sm lg:flex"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-[30px] leading-none" aria-hidden>🏆</span>
            <div>
              <h2 className="font-[family-name:var(--font-arcade)] text-[13px] text-amber-300">RANKING</h2>
              <p className="font-[family-name:var(--font-arcade)] text-[10px] text-amber-200/90">TOP 10</p>
            </div>
          </div>
          <p className="mt-2 text-[13px] font-semibold text-slate-400">
            Os 10 melhores pilotos
            {ranking.data ? ` · ${ranking.data.total} ${ranking.data.total === 1 ? "partida" : "partidas"}` : ""}
          </p>
          <RankingList
            entries={ranking.data?.entries}
            loading={ranking.isPending}
            error={ranking.isError}
            highlightId={saved?.id}
            compact
          />
          <p className="mt-4 text-center font-[family-name:var(--font-script)] text-[20px] leading-tight font-bold text-white">
            {CREDIT}
          </p>
        </aside>
      </div>
    </div>
  );
}

function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/58 backdrop-blur-[2px]">
      {children}
    </div>
  );
}

function RankingList({
  entries,
  loading,
  error,
  highlightId,
  compact = false,
}: {
  entries: RankingEntry[] | undefined;
  loading: boolean;
  error?: boolean;
  highlightId?: number;
  compact?: boolean;
}) {
  if (loading) {
    return <p className="blink-soft mt-4 font-semibold text-cyan-200">Carregando ranking…</p>;
  }
  if (error) {
    return <p className="mt-4 font-semibold text-red-300">Não foi possível carregar o ranking agora.</p>;
  }
  if (!entries || entries.length === 0) {
    return (
      <p className="mt-4 max-w-[300px] font-semibold text-slate-300">
        Nenhuma pontuação ainda. Jogue uma partida e seja o primeiro do ranking!
      </p>
    );
  }
  const medals = ["🥇", "🥈", "🥉"];
  return (
    <ol
      aria-label="Ranking dos 10 melhores"
      className="mt-3 w-full max-w-[320px] overflow-hidden rounded-xl bg-slate-950/60 text-left ring-1 ring-white/10"
    >
      {entries.map((entry, i) => {
        const highlighted = entry.id === highlightId;
        return (
          <li
            key={entry.id}
            className={`flex items-center gap-2 px-3 ${compact ? "py-1.5" : "py-2"} ${
              i > 0 ? "border-t border-white/6" : ""
            } ${highlighted ? "bg-amber-400/20 ring-1 ring-inset ring-amber-300/60" : ""}`}
          >
            <span className="w-8 shrink-0 text-center font-[family-name:var(--font-arcade)] text-[11px] text-slate-300">
              {medals[i] ?? `${i + 1}º`}
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate font-bold ${highlighted ? "text-amber-200" : "text-white"}`}>
                {entry.name}
                {highlighted && <span className="ml-1.5 text-[11px] font-bold tracking-wider text-amber-300">VOCÊ</span>}
              </span>
              <span className="block text-[11.5px] leading-tight font-semibold text-slate-400">
                Fase {entry.level} · {formatDate(entry.createdAt)}
              </span>
            </span>
            <span className="shrink-0 font-[family-name:var(--font-arcade)] text-[12px] text-amber-300">
              {formatScore(entry.score)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex min-h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-slate-200 transition hover:border-cyan-400/60 hover:text-cyan-200 active:translate-y-px"
    >
      {children}
    </button>
  );
}

function PlayIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M7 4.5v15l13-7.5Z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="6" y="4.5" width="4.2" height="15" rx="1" />
      <rect x="13.8" y="4.5" width="4.2" height="15" rx="1" />
    </svg>
  );
}

function VolumeIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6.5 9H3v6h3.5L11 19Z" fill="currentColor" stroke="none" />
      <path d="M14.5 9.5a4 4 0 0 1 0 5" />
      <path d="M17 7a7.5 7.5 0 0 1 0 10" />
    </svg>
  );
}

function VolumeXIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6.5 9H3v6h3.5L11 19Z" fill="currentColor" stroke="none" />
      <path d="m15.5 9.5 5 5" />
      <path d="m20.5 9.5-5 5" />
    </svg>
  );
}
