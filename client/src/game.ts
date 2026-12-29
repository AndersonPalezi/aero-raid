// Motor do Aero Raid, igual ao vídeo de referência aprovado: shmup
// vertical sobre cidade detalhada vista de cima (prédios, ruas com carros,
// rio com ponte), caça grande cinza-azulado com chamas longas, tiros ciano
// em leque, inimigos vermelhos, esferas magenta, HUD com logo/SCORE/
// HI-SCORE/NÍVEL e crédito em script. Mecânicas: evolução da nave Lv1-Lv5
// com power-ups "P", bomba especial, formações, chefões e fases variadas.

export const GAME_W = 420;
export const GAME_H = 640;

export interface HudState {
  score: number;
  lives: number; // vidas restantes na partida (máximo de 5, sem reposição)
  level: number; // fase atual
  power: number; // 1..5
  bombs: number;
}

export interface GameEvents {
  onHud: (hud: HudState) => void;
  onGameOver: (score: number, level: number) => void;
  onPauseToggle: () => void;
  onMuteToggle: () => void;
}

type EnemyKind = "fighter" | "heli" | "tank" | "ship" | "carrier" | "boss";
type ItemKind = "P" | "B" | "star" | "life";
type Phase = "stage" | "warning" | "boss" | "clear";

interface Enemy {
  kind: EnemyKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  t: number;
  fireT: number;
  seed: number;
  score: number;
  r: number; // raio de colisão
  flash: number;
  baseX: number;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dmg: number;
  big: boolean;
  style: number; // nível de armamento ao disparar: muda cor/largura do projétil
}

interface EBullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Item {
  kind: ItemKind;
  x: number;
  y: number;
  t: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  life: number;
  maxLife: number;
  color: string;
  big: boolean;
}

interface Theme {
  name: string;
  bossName: string;
  ground: string;
  ground2: string;
}

// Oito cenários próprios, um por fase. Ao completar a volta (fase 9 em
// diante) o cenário volta em outro horário — entardecer, noite, amanhecer —
// e com os elementos rearranjados, para nunca parecer a mesma fase.
const THEMES: Theme[] = [
  { name: "CIDADE", bossName: "BOMBARDEIRO GIGANTE", ground: "#4b5563", ground2: "#374151" },
  { name: "ALTO MAR", bossName: "ENCOURAÇADO", ground: "#0369a1", ground2: "#075985" },
  { name: "DESERTO", bossName: "FORTALEZA DO DESERTO", ground: "#d6a94f", ground2: "#c2923d" },
  { name: "FLORESTA E RIO", bossName: "HIDROAVIÃO GIGANTE", ground: "#1d4d24", ground2: "#14532d" },
  { name: "BASE MILITAR", bossName: "AERONAVE-MÃE", ground: "#3f4a3a", ground2: "#323d2f" },
  { name: "MONTANHAS DE NEVE", bossName: "BOMBARDEIRO POLAR", ground: "#e2e8f0", ground2: "#cbd5e1" },
  { name: "PORTO INDUSTRIAL", bossName: "ENCOURAÇADO DO PORTO", ground: "#475569", ground2: "#334155" },
  { name: "ILHA VULCÂNICA", bossName: "FORTALEZA DE LAVA", ground: "#292524", ground2: "#1c1917" },
];

// Total de vidas por partida: começa com 5, cada morte tira 1 e nada
// repõe vida (sem continue automático; "vida extra" vira bônus de pontos).
// Morreu 5 vezes, fim de jogo.
const MAX_LIVES = 5;

const STAGE_SECONDS = 46;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

if (
  typeof CanvasRenderingContext2D !== "undefined" &&
  typeof CanvasRenderingContext2D.prototype.roundRect !== "function"
) {
  CanvasRenderingContext2D.prototype.roundRect = function (
    this: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    this.rect(x, y, w, h);
  };
}

// ---- Sons (WebAudio, estilo chiptune 16-bit) ------------------------------

class Sfx {
  private ctx: AudioContext | null = null;
  muted = false;

  unlock(): void {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => undefined);
      }
    } catch {
      this.ctx = null;
    }
  }

  private tone(freqFrom: number, freqTo: number, dur: number, type: OscillatorType, gain: number, delay = 0): void {
    if (!this.ctx || this.muted) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqFrom, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t0 + dur);
      g.gain.setValueAtTime(gain, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      // áudio é opcional
    }
  }

  private noise(dur: number, gain: number, cutoff: number): void {
    if (!this.ctx || this.muted) return;
    try {
      const len = Math.floor(this.ctx.sampleRate * dur);
      const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = cutoff;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gain, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + dur);
      src.connect(filter).connect(g).connect(this.ctx.destination);
      src.start();
    } catch {
      // áudio é opcional
    }
  }

  shoot(): void { this.tone(1180, 420, 0.07, "square", 0.028); }
  enemyShoot(): void { this.tone(520, 300, 0.09, "square", 0.02); }
  hit(): void { this.noise(0.06, 0.05, 2400); }
  explosion(big = false): void {
    this.noise(big ? 0.9 : 0.38, big ? 0.34 : 0.18, big ? 420 : 850);
    this.tone(big ? 120 : 170, 36, big ? 0.8 : 0.32, "triangle", 0.18);
  }
  bomb(): void {
    this.noise(1.1, 0.4, 500);
    this.tone(90, 28, 1.0, "sawtooth", 0.22);
    [220, 330, 440].forEach((f, i) => this.tone(f, f * 1.5, 0.22, "square", 0.07, i * 0.09));
  }
  powerUp(): void {
    [659, 880, 1174, 1568].forEach((f, i) => this.tone(f, f, 0.12, "square", 0.07, i * 0.07));
  }
  star(): void { this.tone(1568, 2093, 0.1, "sine", 0.07); }
  warning(): void {
    [0, 0.42, 0.84].forEach((d) => {
      this.tone(392, 392, 0.18, "square", 0.09, d);
      this.tone(311, 311, 0.18, "square", 0.09, d + 0.2);
    });
  }
  extraLife(): void {
    [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, f, 0.15, "triangle", 0.1, i * 0.1));
  }
  stageClear(): void {
    [523, 659, 784, 1046, 784, 1046].forEach((f, i) => this.tone(f, f, 0.18, "square", 0.07, i * 0.13));
  }
  gameOver(): void {
    [440, 349, 262, 196].forEach((f, i) => this.tone(f, f * 0.94, 0.34, "triangle", 0.12, i * 0.3));
  }
}

// ---- Jogo -----------------------------------------------------------------

export class RiverRaidGame {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private events: GameEvents;
  private sfx = new Sfx();
  private raf = 0;
  private lastTime = 0;
  private destroyed = false;

  mode: "attract" | "playing" | "paused" | "over" = "attract";

  private scroll = 0;
  private time = 0;
  private enemies: Enemy[] = [];
  private bullets: Bullet[] = [];
  private ebullets: EBullet[] = [];
  private items: Item[] = [];
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private shake = 0;
  private bombFlash = 0;
  private bombRing = -1;
  private evolveFlash = 0; // clarão/anel ao evoluir a nave com power-up

  private phase: Phase = "stage";
  private stageTime = 0;
  private phaseTimer = 0;
  private spawnTimer = 0;
  private carrierTimer = 9;
  private boss: Enemy | null = null;

  // Jogador
  private px = GAME_W / 2;
  private py = GAME_H - 118;
  private pvx = 0;
  private score = 0;
  private hiScore = 0;
  private lives = MAX_LIVES;
  private power = 1;
  private bombs = 3;
  private level = 1;
  private nextLifeBonus = 50000;
  private fireCooldown = 0;
  private invuln = 0;
  private respawnTimer = 0;
  private overTimer = 0;
  private lastHud: HudState = { score: -1, lives: -1, level: -1, power: -1, bombs: -1 };

  private keys = new Set<string>();
  private firing = false;
  private touchFiring = false;
  private touchTarget: { x: number; y: number } | null = null;
  private steer = 0;

  constructor(canvas: HTMLCanvasElement, events: GameEvents) {
    this.canvas = canvas;
    this.events = events;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponível");
    this.ctx = ctx;
    this.bindInput();
    this.resetWorld();
    this.power = 3; // vitrine do menu igual à referência (NÍVEL 03)
    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (this.destroyed) return;
      const dt = clamp((now - this.lastTime) / 1000, 0, 0.05);
      this.lastTime = now;
      this.update(dt);
      this.render();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  setMuted(muted: boolean): void {
    this.sfx.muted = muted;
  }

  // Recorde vindo do ranking compartilhado / melhor local (HUD HI-SCORE).
  setHiScore(value: number): void {
    this.hiScore = Math.max(this.hiScore, Math.floor(value) || 0);
  }

  setFiring(firing: boolean): void {
    this.firing = firing;
    if (firing) this.sfx.unlock();
  }

  setSteer(dir: number): void {
    this.steer = dir;
  }

  startGame(): void {
    this.sfx.unlock();
    this.resetWorld();
    this.mode = "playing";
    this.banner(`FASE 1`, THEMES[0]!.name, "#22d3ee");
    this.emitHud(true);
  }

  setPaused(paused: boolean): void {
    if (paused && this.mode === "playing") this.mode = "paused";
    else if (!paused && this.mode === "paused") this.mode = "playing";
  }

  toAttract(): void {
    this.resetWorld();
    this.power = 3;
    this.mode = "attract";
  }

  useBomb(): void {
    if (this.mode !== "playing" || this.respawnTimer > 0 || this.overTimer > 0) return;
    if (this.bombs <= 0) {
      this.popup(this.px, this.py - 44, "SEM BOMBAS!", "#fca5a5");
      return;
    }
    this.sfx.unlock();
    this.bombs -= 1;
    this.bombFlash = 0.55;
    this.bombRing = 0;
    this.shake = 12;
    this.invuln = Math.max(this.invuln, 1.1);
    this.sfx.bomb();
    // Limpa os tiros inimigos virando pontos
    if (this.ebullets.length > 0) this.addScore(this.ebullets.length * 10);
    this.ebullets = [];
    for (const e of [...this.enemies]) {
      if (e.kind === "boss") {
        this.damageEnemy(e, 70);
      } else if (e.y > -30 && e.y < GAME_H + 30) {
        this.damageEnemy(e, 999);
      }
    }
    this.emitHud(true);
  }

  private resetWorld(): void {
    this.scroll = 0;
    this.enemies = [];
    this.bullets = [];
    this.ebullets = [];
    this.items = [];
    this.particles = [];
    this.popups = [];
    this.boss = null;
    this.phase = "stage";
    this.stageTime = 0;
    this.phaseTimer = 0;
    this.spawnTimer = 0.8;
    this.carrierTimer = 9;
    this.px = GAME_W / 2;
    this.py = GAME_H - 118;
    this.pvx = 0;
    this.score = 0;
    this.lives = MAX_LIVES;
    this.power = 1;
    this.bombs = 3;
    this.level = 1;
    this.nextLifeBonus = 50000;
    this.invuln = 0;
    this.respawnTimer = 0;
    this.overTimer = 0;
    this.shake = 0;
    this.bombFlash = 0;
    this.bombRing = -1;
    this.evolveFlash = 0;
  }

  private theme(): Theme {
    const base = THEMES[(this.level - 1) % THEMES.length] ?? THEMES[0]!;
    const cycle = Math.floor((this.level - 1) / THEMES.length);
    if (cycle === 0) return base;
    const suffix = [" · ENTARDECER", " · NOITE", " · AMANHECER"][(cycle - 1) % 3] ?? "";
    return { ...base, name: base.name + suffix };
  }

  // Desloca as sementes dos cenários a cada volta completa, para os
  // elementos (ilhas, prédios, árvores…) mudarem de lugar e de tipo.
  private seedOff(): number {
    return Math.floor((this.level - 1) / THEMES.length) * 791.9;
  }

  private difficulty(): number {
    return 1 + (this.level - 1) * 0.22;
  }

  // ---- Entrada ------------------------------------------------------------

  private onKeyDown = (e: KeyboardEvent): void => {
    const key = e.key.toLowerCase();
    if (["arrowleft", "arrowright", "arrowup", "arrowdown", " "].includes(key)) {
      if (this.mode === "playing" || this.mode === "paused") e.preventDefault();
    }
    if (e.repeat) return;
    if (key === "p" || key === "escape") {
      if (this.mode === "playing" || this.mode === "paused") this.events.onPauseToggle();
      return;
    }
    if (key === "m") {
      this.events.onMuteToggle();
      return;
    }
    if (key === "x" || key === "b") {
      this.useBomb();
      return;
    }
    this.keys.add(key);
    if (key === " " || key === "z") this.sfx.unlock();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.key.toLowerCase());
  };

  private bindInput(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);

    const toGame = (e: PointerEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * GAME_W,
        y: ((e.clientY - rect.top) / rect.height) * GAME_H,
      };
    };
    this.canvas.addEventListener("pointerdown", (e) => {
      if (this.mode !== "playing") return;
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ok */ }
      const p = toGame(e);
      this.touchTarget = { x: p.x, y: clamp(p.y - 56, 118, GAME_H - 54) };
      this.touchFiring = true; // arrastar pilota e atira, como no arcade
      this.sfx.unlock();
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.touchTarget || this.mode !== "playing") return;
      const p = toGame(e);
      this.touchTarget = { x: p.x, y: clamp(p.y - 56, 118, GAME_H - 54) };
    });
    const end = () => {
      this.touchTarget = null;
      this.touchFiring = false;
    };
    this.canvas.addEventListener("pointerup", end);
    this.canvas.addEventListener("pointercancel", end);
  }

  // ---- Spawns / formações ---------------------------------------------------

  private addEnemy(kind: EnemyKind, x: number, y: number, extra: Partial<Enemy> = {}): Enemy {
    const d = this.difficulty();
    const base: Record<EnemyKind, { hp: number; score: number; r: number }> = {
      fighter: { hp: 1, score: 100, r: 17 },
      heli: { hp: 4, score: 200, r: 20 },
      tank: { hp: 6, score: 300, r: 21 },
      ship: { hp: 14, score: 500, r: 34 },
      carrier: { hp: 7, score: 300, r: 21 },
      boss: { hp: Math.round(650 * d), score: 20000, r: 88 },
    };
    const b = base[kind];
    const e: Enemy = {
      kind, x, y, vx: 0, vy: 0,
      hp: b.hp, maxHp: b.hp, t: 0,
      fireT: 1 + Math.random() * 1.6,
      seed: Math.random(), score: b.score, r: b.r, flash: 0, baseX: x,
      ...extra,
    };
    this.enemies.push(e);
    return e;
  }

  private spawnFormation(): void {
    const roll = Math.random();
    const themeIdx = (this.level - 1) % THEMES.length;
    if (roll < 0.3) {
      // Formação em V de caças
      const cx = 80 + Math.random() * (GAME_W - 160);
      const n = 5;
      for (let i = 0; i < n; i++) {
        const off = i - (n - 1) / 2;
        this.addEnemy("fighter", cx + off * 46, -40 - Math.abs(off) * 34, {
          vy: 128 + this.level * 7,
          vx: off * 9,
        });
      }
    } else if (roll < 0.48) {
      // Fila de caças descendo em curva
      const fromLeft = Math.random() < 0.5;
      for (let i = 0; i < 6; i++) {
        this.addEnemy("fighter", fromLeft ? 46 : GAME_W - 46, -40 - i * 52, {
          vy: 118 + this.level * 6,
          vx: (fromLeft ? 1 : -1) * 34,
        });
      }
    } else if (roll < 0.66) {
      // Helicópteros dos dois lados
      const n = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) {
        const left = i % 2 === 0;
        this.addEnemy("heli", left ? -34 : GAME_W + 34, 90 + i * 74 + Math.random() * 30, {
          vx: (left ? 1 : -1) * (64 + Math.random() * 26),
          vy: 26,
        });
      }
    } else if (roll < 0.84) {
      // Tanques / navios conforme o cenário
      const n = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) {
        const x = 56 + Math.random() * (GAME_W - 112);
        if (themeIdx === 1 || themeIdx === 6) {
          this.addEnemy("ship", x, -70 - i * 130, { vy: 44 });
        } else {
          this.addEnemy("tank", x, -44 - i * 96, { vy: 62 });
        }
      }
    } else {
      // Caças rápidos cruzando
      const y = 70 + Math.random() * 130;
      const fromLeft = Math.random() < 0.5;
      for (let i = 0; i < 4; i++) {
        this.addEnemy("fighter", (fromLeft ? -36 : GAME_W + 36) + (fromLeft ? -1 : 1) * i * 52, y + i * 10, {
          vx: (fromLeft ? 1 : -1) * 205,
          vy: 66,
        });
      }
    }
  }

  private spawnCarrier(): void {
    const fromLeft = Math.random() < 0.5;
    this.addEnemy("carrier", fromLeft ? -36 : GAME_W + 36, 120 + Math.random() * 90, {
      vx: (fromLeft ? 1 : -1) * 74,
      vy: 20,
    });
  }

  private spawnBoss(): void {
    this.boss = this.addEnemy("boss", GAME_W / 2, -110, { vy: 46 });
    this.phase = "boss";
  }

  // ---- Atualização --------------------------------------------------------

  private update(dt: number): void {
    this.time += dt;
    this.updateParticles(dt);
    this.popups = this.popups.filter((p) => (p.life -= dt) > 0);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.bombFlash = Math.max(0, this.bombFlash - dt);
    this.evolveFlash = Math.max(0, this.evolveFlash - dt);
    if (this.bombRing >= 0) {
      this.bombRing += dt * 620;
      if (this.bombRing > 560) this.bombRing = -1;
    }

    if (this.mode === "attract") {
      this.scroll += 92 * dt;
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnTimer = 2.6;
        this.spawnFormation();
      }
      // Demonstração igual ao vídeo: caça grande no centro inferior,
      // balançando e atirando o leque ciano sobre a cidade.
      this.px = GAME_W / 2 + Math.sin(this.time * 0.72) * 44;
      this.pvx = Math.cos(this.time * 0.72) * 92;
      this.py = GAME_H - 398 + Math.sin(this.time * 1.7) * 8;
      this.fireCooldown -= dt;
      if (this.fireCooldown <= 0) {
        this.fireCooldown = 0.17;
        this.fireShots();
      }
      this.updateBullets(dt);
      this.updateEnemies(dt, false);
      this.enemies = this.enemies.filter((e) => e.y < GAME_H + 90 && e.x > -130 && e.x < GAME_W + 130);
      return;
    }
    if (this.mode !== "playing") return;

    if (this.overTimer > 0) {
      this.overTimer -= dt;
      this.scroll += 40 * dt;
      this.updateEnemies(dt, false);
      if (this.overTimer <= 0) {
        this.mode = "over";
        this.events.onGameOver(this.score, this.level);
      }
      return;
    }

    const scrollSpeed = this.phase === "boss" ? 52 : 96;
    this.scroll += scrollSpeed * dt;

    // Fases da partida
    if (this.phase === "stage") {
      this.stageTime += dt;
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.stageTime < STAGE_SECONDS - 2) {
        this.spawnTimer = Math.max(1.15, 2.15 - this.level * 0.14) * (0.8 + Math.random() * 0.45);
        this.spawnFormation();
      }
      this.carrierTimer -= dt;
      if (this.carrierTimer <= 0) {
        this.carrierTimer = 13 + Math.random() * 5;
        this.spawnCarrier();
      }
      if (this.stageTime >= STAGE_SECONDS) {
        this.phase = "warning";
        this.phaseTimer = 2.6;
        this.sfx.warning();
      }
    } else if (this.phase === "warning") {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) this.spawnBoss();
    } else if (this.phase === "clear") {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) this.nextStage();
    }

    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      this.updateEnemies(dt, true);
      this.updateBullets(dt);
      if (this.respawnTimer <= 0) this.respawn();
      this.emitHud(false);
      return;
    }

    this.updatePlayer(dt);
    this.updateEnemies(dt, true);
    this.updateBullets(dt);
    this.updateItems(dt);
    this.collide();
    this.emitHud(false);
  }

  private updatePlayer(dt: number): void {
    let dx = this.steer;
    let dy = 0;
    if (this.keys.has("arrowleft") || this.keys.has("a")) dx -= 1;
    if (this.keys.has("arrowright") || this.keys.has("d")) dx += 1;
    if (this.keys.has("arrowup") || this.keys.has("w")) dy -= 1;
    if (this.keys.has("arrowdown") || this.keys.has("s")) dy += 1;

    if (this.touchTarget) {
      const tx = this.touchTarget.x - this.px;
      const ty = this.touchTarget.y - this.py;
      this.pvx = clamp(tx * 11, -460, 460);
      this.px += this.pvx * dt;
      this.py += clamp(ty * 11, -460, 460) * dt;
    } else {
      const speed = 272;
      const norm = dx !== 0 && dy !== 0 ? 0.72 : 1;
      this.pvx = dx * speed * norm;
      this.px += this.pvx * dt;
      this.py += dy * speed * norm * dt;
    }
    this.px = clamp(this.px, 24, GAME_W - 24);
    this.py = clamp(this.py, 118, GAME_H - 56);
    this.invuln = Math.max(0, this.invuln - dt);

    // Tiro (evolui com o power-up)
    this.fireCooldown -= dt;
    const wantFire = this.firing || this.touchFiring || this.keys.has(" ") || this.keys.has("z");
    if (wantFire && this.fireCooldown <= 0) {
      this.fireCooldown = 0.115;
      this.fireShots();
      this.sfx.shoot();
    }
    // Aura da forma final (Lv5): faíscas douradas ao redor da nave
    if (this.power >= 5 && Math.random() < dt * 26) {
      const ang = Math.random() * Math.PI * 2;
      this.particles.push({
        x: this.px + Math.cos(ang) * 34, y: this.py + Math.sin(ang) * 26,
        vx: Math.cos(ang) * 26, vy: Math.sin(ang) * 26 + 40,
        life: 0.45, maxLife: 0.45, size: 3,
        color: Math.random() < 0.5 ? "#fde68a" : "#67e8f9", gravity: 0,
      });
    }
    // Rastro do motor
    if (Math.random() < dt * 40) {
      this.particles.push({
        x: this.px + (Math.random() * 2 - 1) * 5, y: this.py + 44,
        vx: (Math.random() * 2 - 1) * 14, vy: 130,
        life: 0.32, maxLife: 0.32, size: 3.4,
        color: Math.random() < 0.5 ? "rgba(56,189,248,0.85)" : "rgba(249,115,22,0.85)",
        gravity: 0,
      });
    }
  }

  private fireShots(): void {
    const speed = -680;
    const muzzles: { x: number; y: number }[] = [];
    const push = (x: number, y: number, vx: number, big = false, dmg = 1) => {
      this.bullets.push({ x, y, vx, vy: speed, dmg, big, style: this.power });
      muzzles.push({ x, y });
    };
    // As bocas de fogo acompanham a evolução visual da nave grande:
    // Lv1 cano central · Lv2 canhões das asas · Lv3 pods laterais ·
    // Lv4 asas armadas · Lv5 laser central + drones. Leque ciano.
    switch (this.power) {
      case 1:
        push(this.px, this.py - 48, 0);
        break;
      case 2:
        push(this.px - 19, this.py - 32, -26);
        push(this.px + 19, this.py - 32, 26);
        break;
      case 3:
        push(this.px, this.py - 52, 0, true, 1);
        push(this.px - 34, this.py - 22, -98);
        push(this.px + 34, this.py - 22, 98);
        break;
      case 4:
        push(this.px - 14, this.py - 44, -34, true, 1);
        push(this.px + 14, this.py - 44, 34, true, 1);
        push(this.px - 43, this.py - 20, -152);
        push(this.px + 43, this.py - 20, 152);
        break;
      default:
        push(this.px, this.py - 56, 0, true, 2);
        push(this.px - 20, this.py - 38, -58, true, 1);
        push(this.px + 20, this.py - 38, 58, true, 1);
        push(this.px - 55, this.py - 24, -118);
        push(this.px + 55, this.py - 24, 118);
        break;
    }
    // Clarão ciano de boca em cada cano que disparou
    for (const m of muzzles) {
      this.particles.push({
        x: m.x, y: m.y - 6, vx: 0, vy: -80,
        life: 0.09, maxLife: 0.09, size: this.power >= 4 ? 9.5 : 7.5,
        color: "#a5f3fc", gravity: 0,
      });
    }
  }

  private aimedShot(e: Enemy, speed: number, spread = 0): void {
    const ang = Math.atan2(this.py - e.y, this.px - e.x) + spread;
    this.ebullets.push({
      x: e.x, y: e.y + 8,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
    });
    this.sfx.enemyShoot();
  }

  private updateEnemies(dt: number, hostile: boolean): void {
    const d = this.difficulty();
    for (const e of this.enemies) {
      e.t += dt;
      e.flash = Math.max(0, e.flash - dt * 9);
      switch (e.kind) {
        case "fighter":
          e.x += e.vx * dt + Math.sin(e.t * 3.1 + e.seed * 9) * 26 * dt;
          e.y += e.vy * dt;
          break;
        case "heli":
        case "carrier": {
          e.x += e.vx * dt;
          e.y += e.vy * dt + Math.sin(e.t * 2.2 + e.seed * 7) * 15 * dt;
          if (e.x > 70 && e.x < GAME_W - 70 && Math.abs(e.vx) > 40) e.vx *= 1 - dt * 0.9;
          if (hostile && e.kind === "heli" && e.y > 30 && e.y < GAME_H - 190) {
            e.fireT -= dt;
            if (e.fireT <= 0) {
              e.fireT = (2.1 + Math.random() * 1.2) / d;
              this.aimedShot(e, 168 * Math.min(d, 1.5));
            }
          }
          break;
        }
        case "tank":
        case "ship": {
          e.y += e.vy * dt;
          if (hostile && e.y > 24 && e.y < GAME_H - 150) {
            e.fireT -= dt;
            if (e.fireT <= 0) {
              e.fireT = (e.kind === "ship" ? 2.4 : 2.7) / d + Math.random() * 0.7;
              this.aimedShot(e, 152 * Math.min(d, 1.45));
              if (e.kind === "ship" && this.level >= 2) {
                this.aimedShot(e, 152, 0.22);
                this.aimedShot(e, 152, -0.22);
              }
            }
          }
          break;
        }
        case "boss": {
          if (e.y < 166) {
            e.y += e.vy * dt;
          } else {
            e.x = GAME_W / 2 + Math.sin(e.t * 0.55) * 92;
            e.y = 166 + Math.sin(e.t * 1.15) * 16;
          }
          if (hostile && e.y > 40) {
            e.fireT -= dt;
            const enraged = e.hp < e.maxHp * 0.35;
            if (e.fireT <= 0) {
              e.fireT = enraged ? 0.62 : 0.95;
              const pattern = Math.floor(e.t / 3.4) % 3;
              if (pattern === 0) {
                // Leque mirado das torres
                for (const off of [-120, 0, 120]) {
                  const ang = Math.atan2(this.py - e.y, this.px - (e.x + off));
                  this.ebullets.push({
                    x: e.x + off, y: e.y + 30,
                    vx: Math.cos(ang) * 185, vy: Math.sin(ang) * 185,
                  });
                }
              } else if (pattern === 1) {
                // Anel radial
                const n = enraged ? 18 : 14;
                for (let i = 0; i < n; i++) {
                  const ang = (i / n) * Math.PI * 2 + e.t;
                  if (Math.sin(ang) < -0.55) continue;
                  this.ebullets.push({
                    x: e.x, y: e.y + 16,
                    vx: Math.cos(ang) * 128, vy: Math.sin(ang) * 128 + 42,
                  });
                }
              } else {
                // Rajada em espiral dupla
                for (const s of [-1, 1]) {
                  const ang = Math.PI / 2 + Math.sin(e.t * 4.2) * 0.62 * s;
                  this.ebullets.push({
                    x: e.x + s * 56, y: e.y + 34,
                    vx: Math.cos(ang) * 205, vy: Math.sin(ang) * 205,
                  });
                }
              }
              this.sfx.enemyShoot();
            }
            // Fumaça quando danificado
            if (e.hp < e.maxHp * 0.55 && Math.random() < dt * 14) {
              this.particles.push({
                x: e.x + (Math.random() * 2 - 1) * 80, y: e.y + (Math.random() * 2 - 1) * 26,
                vx: (Math.random() * 2 - 1) * 20, vy: -34,
                life: 0.9, maxLife: 0.9, size: 9,
                color: "rgba(51,65,85,0.75)", gravity: -30,
              });
            }
          }
          break;
        }
      }
    }
    this.enemies = this.enemies.filter(
      (e) => e.hp > 0 && e.y < GAME_H + 110 && e.x > -170 && e.x < GAME_W + 170,
    );
    if (this.boss && this.boss.hp <= 0) this.boss = null;
  }

  private updateBullets(dt: number): void {
    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    this.bullets = this.bullets.filter((b) => b.y > -24 && b.x > -24 && b.x < GAME_W + 24);
    for (const b of this.ebullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    this.ebullets = this.ebullets.filter(
      (b) => b.y > -24 && b.y < GAME_H + 24 && b.x > -24 && b.x < GAME_W + 24,
    );
  }

  private updateItems(dt: number): void {
    for (const it of this.items) {
      it.t += dt;
      it.y += 92 * dt;
      it.x += Math.sin(it.t * 3.4) * 34 * dt;
      // Ímã leve quando perto
      const dx = this.px - it.x;
      const dy = this.py - it.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 92 && dist > 1) {
        it.x += (dx / dist) * 190 * dt;
        it.y += (dy / dist) * 190 * dt;
      }
    }
    this.items = this.items.filter((it) => it.y < GAME_H + 40);
  }

  private collide(): void {
    // Balas do jogador x inimigos
    const surviving: Bullet[] = [];
    for (const b of this.bullets) {
      let consumed = false;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const rr = e.r + (b.big ? 6 : 4);
        const dx = b.x - e.x;
        const dy = b.y - e.y;
        const squash = e.kind === "boss" ? 0.52 : 0.88;
        if (dx * dx + (dy / squash) * (dy / squash) < rr * rr) {
          this.damageEnemy(e, b.dmg);
          consumed = true;
          break;
        }
      }
      if (!consumed) surviving.push(b);
    }
    this.bullets = surviving;

    if (this.invuln > 0 || this.respawnTimer > 0) {
      this.collectItems();
      return;
    }

    // Tiros inimigos x jogador (hitbox pequena, como nos shmups)
    for (const b of this.ebullets) {
      if (Math.hypot(b.x - this.px, b.y - this.py) < 11) {
        this.crash();
        return;
      }
    }
    // Colisão com inimigos
    for (const e of this.enemies) {
      if (e.kind === "tank" || e.kind === "ship") continue; // alvos de solo
      const rr = e.kind === "boss" ? 62 : e.r * 0.78;
      if (Math.hypot(e.x - this.px, (e.y - this.py) * 1.25) < rr + 10) {
        if (e.kind !== "boss") this.damageEnemy(e, 999);
        this.crash();
        return;
      }
    }
    this.collectItems();
  }

  private collectItems(): void {
    const kept: Item[] = [];
    for (const it of this.items) {
      if (Math.hypot(it.x - this.px, it.y - this.py) < 30) {
        this.collectItem(it);
      } else {
        kept.push(it);
      }
    }
    this.items = kept;
  }

  private collectItem(it: Item): void {
    switch (it.kind) {
      case "P":
        if (this.power < 5) {
          this.power += 1;
          this.evolveFlash = 1;
          this.burst(this.px, this.py, 34, ["#4ade80", "#a5f3fc", "#fde68a", "#ffffff"], 190);
          this.popup(this.px, this.py - 58, `POWER UP! NAVE LV ${this.power}`, "#4ade80", true);
          const forms = ["", "", "CANHÕES NAS ASAS!", "PODS LATERAIS!", "ASAS DE COMBATE!", "FORMA FINAL!"];
          this.popup(this.px, this.py - 30, forms[this.power] ?? "", "#a5f3fc");
        } else {
          this.addScore(5000);
          this.popup(this.px, this.py - 46, "+5000", "#fde68a");
        }
        this.sfx.powerUp();
        break;
      case "B":
        this.bombs = Math.min(6, this.bombs + 1);
        this.popup(this.px, this.py - 46, "+1 BOMBA", "#fca5a5");
        this.sfx.powerUp();
        break;
      case "star":
        this.addScore(500);
        this.popup(it.x, it.y - 14, "+500", "#fde68a");
        this.sfx.star();
        break;
      case "life":
        this.grantLifeBonus(this.px, this.py - 46);
        break;
    }
    this.burst(it.x, it.y, 12, ["#fde68a", "#ffffff", "#4ade80"], 120);
    this.emitHud(true);
  }

  private damageEnemy(e: Enemy, dmg: number): void {
    if (e.hp <= 0) return;
    e.hp -= dmg;
    e.flash = 1;
    if (e.kind === "boss") {
      this.sfx.hit();
      if (Math.random() < 0.4) {
        this.burst(e.x + (Math.random() * 2 - 1) * 70, e.y + (Math.random() * 2 - 1) * 24, 5,
          ["#f97316", "#fbbf24"], 130);
      }
    }
    if (e.hp > 0) {
      if (e.kind !== "boss" && Math.random() < 0.7) {
        this.burst(e.x, e.y, 3, ["#fbbf24", "#f97316", "#ffffff"], 120);
      }
      return;
    }

    const big = e.kind === "boss" || e.kind === "ship";
    // Bola de fogo laranja da explosão, como na referência
    this.particles.push({
      x: e.x, y: e.y, vx: 0, vy: 14, life: 0.3, maxLife: 0.3,
      size: big ? 40 : 23, color: "rgba(249,115,22,0.85)", gravity: 0,
    });
    this.particles.push({
      x: e.x, y: e.y, vx: 0, vy: 8, life: 0.22, maxLife: 0.22,
      size: big ? 24 : 13, color: "rgba(254,240,138,0.95)", gravity: 0,
    });
    this.burst(e.x, e.y, big ? 90 : 30, ["#f97316", "#fbbf24", "#ef4444", "#e5e7eb", "#334155"], big ? 260 : 175);
    this.sfx.explosion(big);
    if (big) this.shake = Math.min(13, this.shake + 9);
    this.addScore(e.score);
    this.popup(clamp(e.x, 46, GAME_W - 46), e.y - 16, `+${e.score}`, "#fde68a");

    // Drops
    if (e.kind === "carrier") {
      this.items.push({ kind: "P", x: e.x, y: e.y, t: 0 });
    } else if (e.kind === "boss") {
      this.items.push({ kind: "P", x: e.x - 44, y: e.y, t: 0 });
      this.items.push({ kind: "B", x: e.x + 44, y: e.y, t: 0 });
      this.onBossDown();
    } else {
      const roll = Math.random();
      if (roll < 0.16) this.items.push({ kind: "star", x: e.x, y: e.y, t: 0 });
      else if (roll < 0.185 && (e.kind === "tank" || e.kind === "ship")) {
        this.items.push({ kind: "B", x: e.x, y: e.y, t: 0 });
      } else if (roll < 0.192) {
        this.items.push({ kind: "life", x: e.x, y: e.y, t: 0 });
      }
    }
  }

  private onBossDown(): void {
    this.boss = null;
    this.ebullets = [];
    this.phase = "clear";
    this.phaseTimer = 3.2;
    const bonus = 5000 + this.bombs * 1000;
    this.addScore(bonus);
    this.banner("FASE COMPLETA!", `BÔNUS +${bonus}`, "#4ade80");
    this.sfx.stageClear();
    this.shake = 13;
  }

  private nextStage(): void {
    this.level += 1;
    this.phase = "stage";
    this.stageTime = 0;
    this.spawnTimer = 1.1;
    this.carrierTimer = 8;
    this.bombs = Math.min(6, this.bombs + 1);
    this.banner(`FASE ${this.level}`, this.theme().name, "#22d3ee");
    this.emitHud(true);
  }

  private addScore(pts: number): void {
    this.score += pts;
    this.hiScore = Math.max(this.hiScore, this.score);
    if (this.score >= this.nextLifeBonus) {
      this.nextLifeBonus += 50000;
      this.grantLifeBonus(GAME_W / 2, GAME_H * 0.42, true);
    }
  }

  // A partida tem no máximo 5 vidas no total e nada repõe vida: o item
  // de vida extra e o marco de pontuação viram bônus de pontos, com
  // aviso na tela.
  private grantLifeBonus(x: number, y: number, big = false): void {
    this.score += 5000;
    this.hiScore = Math.max(this.hiScore, this.score);
    this.popup(x, y, "BÔNUS +5000", "#fde68a", big);
    this.sfx.extraLife();
    this.emitHud(true);
  }

  private crash(): void {
    if (this.respawnTimer > 0 || this.overTimer > 0 || this.invuln > 0) return;
    this.burst(this.px, this.py, 60, ["#f97316", "#fbbf24", "#ef4444", "#e5e7eb"], 220);
    this.sfx.explosion(true);
    this.shake = 11;
    // Cada morte tira exatamente 1 das 5 vidas, visível no HUD.
    this.lives = Math.max(0, this.lives - 1);
    this.bullets = [];
    this.ebullets = [];
    this.power = Math.max(1, this.power - 2);
    this.emitHud(true);
    if (this.lives > 0) {
      this.popup(
        GAME_W / 2,
        GAME_H * 0.4,
        this.lives === 1 ? "ÚLTIMA VIDA!" : `RESTAM ${this.lives} VIDAS`,
        "#fca5a5",
        true,
      );
      this.respawnTimer = 1.3;
    } else {
      // Zerou as 5 vidas: fim de jogo de verdade, sem continue.
      this.overTimer = 1.6;
      this.popup(GAME_W / 2, GAME_H * 0.4, "FIM DE JOGO", "#fca5a5", true);
      this.sfx.gameOver();
    }
  }

  private respawn(): void {
    this.px = GAME_W / 2;
    this.py = GAME_H - 118;
    this.invuln = 2.6;
    this.bombs = Math.max(this.bombs, 2);
    this.emitHud(true);
  }

  private popup(x: number, y: number, text: string, color: string, big = false): void {
    this.popups.push({ x, y, text, life: big ? 1.9 : 0.95, maxLife: big ? 1.9 : 0.95, color, big });
  }

  private banner(title: string, sub: string, color: string): void {
    this.popup(GAME_W / 2, GAME_H * 0.36, title, color, true);
    this.popup(GAME_W / 2, GAME_H * 0.36 + 34, sub, "#f8fafc", true);
  }

  private burst(x: number, y: number, count: number, colors: string[], power: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.22 + Math.random() * 0.98) * power;
      const life = 0.32 + Math.random() * 0.8;
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 26,
        life, maxLife: life,
        size: 2 + Math.random() * 4.6,
        color: colors[Math.floor(Math.random() * colors.length)] ?? "#fbbf24",
        gravity: 150,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= 1 - dt * 1.5;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  private emitHud(force: boolean): void {
    const hud: HudState = {
      score: this.score,
      lives: Math.min(Math.max(0, this.lives), MAX_LIVES),
      level: this.level,
      power: this.power,
      bombs: this.bombs,
    };
    if (
      force ||
      hud.score !== this.lastHud.score ||
      hud.lives !== this.lastHud.lives ||
      hud.level !== this.lastHud.level ||
      hud.power !== this.lastHud.power ||
      hud.bombs !== this.lastHud.bombs
    ) {
      this.lastHud = hud;
      this.events.onHud(hud);
    }
  }

  // ---- Desenho ------------------------------------------------------------

  private render(): void {
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = GAME_W * dpr;
    const targetH = GAME_H * dpr;
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.shake > 0.2) {
      ctx.translate((Math.random() * 2 - 1) * this.shake, (Math.random() * 2 - 1) * this.shake);
    }

    this.drawBackground();
    // Alvos de solo primeiro, depois os aéreos
    for (const e of this.enemies) {
      if (e.kind === "tank" || e.kind === "ship") this.drawEnemy(e);
    }
    this.drawItems();
    for (const e of this.enemies) {
      if (e.kind !== "tank" && e.kind !== "ship") this.drawEnemy(e);
    }
    this.drawBullets();
    if (this.mode !== "over" && this.respawnTimer <= 0 && this.overTimer <= 0) {
      const blink = this.mode === "playing" && this.invuln > 0 && Math.floor(this.time * 10) % 2 === 0;
      if (!blink) this.drawPlayer();
      if (this.mode === "playing") {
        // Núcleo (hitbox) visível, como nos shmups
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(this.px, this.py, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(239,68,68,0.9)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(this.px, this.py, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    this.drawParticles();

    if (this.bombRing >= 0) {
      ctx.strokeStyle = "rgba(253,224,71,0.85)";
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(this.px, this.py, this.bombRing, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(this.px, this.py, Math.max(0, this.bombRing - 22), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (this.bombFlash > 0) {
      ctx.fillStyle = `rgba(255,246,200,${(this.bombFlash * 1.15).toFixed(3)})`;
      ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    }

    if (this.phase === "warning" && this.mode === "playing") this.drawWarning();
    if (this.boss && this.mode === "playing") this.drawBossBar();
    this.drawHud();
    this.drawPopups();
  }

  // HUD dentro da tela, igual ao vídeo: SCORE à esquerda, logo AERO RAID
  // com asas no topo centro, HI-SCORE à direita, barra de NÍVEL, vidas
  // como mini caças, bombas no canto inferior esquerdo e o crédito em
  // fonte script no canto inferior direito.
  private drawHud(): void {
    const ctx = this.ctx;
    const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(7, "0");

    // Véu escuro no topo para o HUD ler sobre a cidade clara
    const scrim = ctx.createLinearGradient(0, 0, 0, 104);
    scrim.addColorStop(0, "rgba(2,8,23,0.62)");
    scrim.addColorStop(1, "rgba(2,8,23,0)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, GAME_W, 104);

    ctx.textBaseline = "alphabetic";
    // SCORE (esquerda)
    ctx.textAlign = "left";
    ctx.font = "italic 800 17px 'Rajdhani', sans-serif";
    const scoreGrad = ctx.createLinearGradient(0, 6, 0, 24);
    scoreGrad.addColorStop(0, "#fef08a");
    scoreGrad.addColorStop(1, "#f97316");
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = "rgba(2,6,23,0.85)";
    ctx.strokeText("SCORE", 12, 23);
    ctx.fillStyle = scoreGrad;
    ctx.fillText("SCORE", 12, 23);
    ctx.font = "800 19px 'Rajdhani', sans-serif";
    ctx.strokeText(pad(this.score), 12, 44);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(pad(this.score), 12, 44);

    // HI-SCORE (direita, em pílula escura como na referência)
    ctx.fillStyle = "rgba(2,6,23,0.72)";
    ctx.beginPath();
    ctx.roundRect(GAME_W - 106, 7, 96, 40, 7);
    ctx.fill();
    ctx.strokeStyle = "rgba(125,211,252,0.45)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.font = "italic 800 12.5px 'Rajdhani', sans-serif";
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText("HI-SCORE", GAME_W - 18, 22);
    ctx.font = "800 16px 'Rajdhani', sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(pad(Math.max(this.hiScore, this.score)), GAME_W - 18, 41);
    ctx.font = "800 11.5px 'Rajdhani', sans-serif";
    ctx.fillStyle = "#7dd3fc";
    ctx.strokeStyle = "rgba(2,6,23,0.8)";
    ctx.lineWidth = 3;
    ctx.strokeText(`FASE ${this.level}`, GAME_W - 12, 62);
    ctx.fillText(`FASE ${this.level}`, GAME_W - 12, 62);

    // Logo AERO RAID com asas e brasão no centro
    ctx.font = "italic 800 25px 'Rajdhani', sans-serif";
    const aeroW = ctx.measureText("AERO").width;
    const raidW = ctx.measureText("RAID").width;
    const emblemW = 27;
    const totalW = aeroW + emblemW + raidW + 6;
    const startX = GAME_W / 2 - totalW / 2;
    const logoY = 37;
    // Asas douradas dos dois lados
    for (const dir of [-1, 1]) {
      const edgeX = dir < 0 ? startX - 3 : startX + totalW + 3;
      for (let i = 0; i < 3; i++) {
        const len = 25 - i * 4.5;
        const wy = logoY - 17 + i * 6;
        const wingGrad = ctx.createLinearGradient(edgeX, 0, edgeX + dir * len, 0);
        wingGrad.addColorStop(0, "#f59e0b");
        wingGrad.addColorStop(1, "#fde68a");
        ctx.fillStyle = wingGrad;
        ctx.beginPath();
        ctx.moveTo(edgeX, wy);
        ctx.lineTo(edgeX + dir * len, wy - 3.4);
        ctx.lineTo(edgeX + dir * (len - 5), wy + 2.6);
        ctx.lineTo(edgeX, wy + 4.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(120,53,15,0.65)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
    ctx.textAlign = "left";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(2,6,23,0.9)";
    const aeroGrad = ctx.createLinearGradient(0, logoY - 22, 0, logoY);
    aeroGrad.addColorStop(0, "#f8fafc");
    aeroGrad.addColorStop(0.55, "#7dd3fc");
    aeroGrad.addColorStop(1, "#1d4ed8");
    ctx.strokeText("AERO", startX, logoY);
    ctx.fillStyle = aeroGrad;
    ctx.fillText("AERO", startX, logoY);
    const raidX = startX + aeroW + emblemW + 6;
    const raidGrad = ctx.createLinearGradient(0, logoY - 22, 0, logoY);
    raidGrad.addColorStop(0, "#fef08a");
    raidGrad.addColorStop(0.5, "#f97316");
    raidGrad.addColorStop(1, "#b91c1c");
    ctx.strokeText("RAID", raidX, logoY);
    ctx.fillStyle = raidGrad;
    ctx.fillText("RAID", raidX, logoY);
    // Brasão dourado entre as palavras
    const cx = startX + aeroW + emblemW / 2 + 3;
    const shield = ctx.createLinearGradient(0, logoY - 26, 0, logoY + 2);
    shield.addColorStop(0, "#fde68a");
    shield.addColorStop(1, "#b45309");
    ctx.fillStyle = shield;
    ctx.beginPath();
    ctx.moveTo(cx, logoY - 26);
    ctx.lineTo(cx + 9, logoY - 21);
    ctx.lineTo(cx + 7.4, logoY - 7);
    ctx.quadraticCurveTo(cx + 4, logoY + 1, cx, logoY + 3);
    ctx.quadraticCurveTo(cx - 4, logoY + 1, cx - 7.4, logoY - 7);
    ctx.lineTo(cx - 9, logoY - 21);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(120,53,15,0.8)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? 5.4 : 2.3;
      const sx = cx + Math.cos(ang) * rad;
      const sy = logoY - 13 + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
    // Filete sob o logo
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(startX, logoY + 4, aeroW + emblemW / 2, 2.4);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(startX + aeroW + emblemW / 2, logoY + 4, raidW + emblemW / 2 + 6, 2.4);

    // NÍVEL (potência da nave) com barra de chevrons amarelos
    ctx.textAlign = "center";
    ctx.font = "800 13.5px 'Rajdhani', sans-serif";
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = "rgba(2,6,23,0.85)";
    ctx.strokeText(`NÍVEL 0${this.power}`, GAME_W / 2, 59);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(`NÍVEL 0${this.power}`, GAME_W / 2, 59);
    const barW = 154;
    const barX = GAME_W / 2 - barW / 2;
    const barY = 64;
    ctx.textAlign = "right";
    ctx.font = "800 12px 'Rajdhani', sans-serif";
    ctx.fillStyle = "#fde68a";
    ctx.strokeText(`Nv. ${this.power}`, barX - 6, barY + 9);
    ctx.fillText(`Nv. ${this.power}`, barX - 6, barY + 9);
    ctx.fillStyle = "rgba(2,6,23,0.78)";
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 10, 3);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 10, 3);
    ctx.clip();
    const filledW = (barW * this.power) / 5;
    const barGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    barGrad.addColorStop(0, "#facc15");
    barGrad.addColorStop(1, "#f97316");
    ctx.fillStyle = barGrad;
    ctx.fillRect(barX, barY, filledW, 10);
    ctx.fillStyle = "rgba(2,6,23,0.55)";
    for (let i = 1; i < 10; i++) {
      const sx = barX + (barW / 10) * i;
      ctx.beginPath();
      ctx.moveTo(sx, barY);
      ctx.lineTo(sx + 4, barY + 5);
      ctx.lineTo(sx, barY + 10);
      ctx.lineTo(sx - 2.4, barY + 10);
      ctx.lineTo(sx + 1.6, barY + 5);
      ctx.lineTo(sx - 2.4, barY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(253,224,71,0.65)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 10, 3);
    ctx.stroke();

    // Vidas como mini caças à esquerda, sob o SCORE (máximo de 5)
    const livesShown = Math.min(Math.max(this.lives, 0), MAX_LIVES);
    for (let i = 0; i < livesShown; i++) {
      this.drawMiniJet(21, 66 + i * 23, i === 0 ? "#ef4444" : "#38bdf8");
    }

    // Bombas no canto inferior esquerdo
    for (let i = 0; i < Math.min(this.bombs, 6); i++) {
      const bx = 17 + i * 21;
      const by = GAME_H - 17;
      ctx.fillStyle = "rgba(2,6,23,0.45)";
      ctx.beginPath();
      ctx.arc(bx, by, 10.5, 0, Math.PI * 2);
      ctx.fill();
      const bombGrad = ctx.createRadialGradient(bx - 3, by - 3, 1, bx, by, 8);
      bombGrad.addColorStop(0, "#64748b");
      bombGrad.addColorStop(1, "#0f172a");
      ctx.fillStyle = bombGrad;
      ctx.beginPath();
      ctx.arc(bx, by + 1, 7.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#94a3b8";
      ctx.fillRect(bx - 2.4, by - 9.4, 4.8, 3.6);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx, by - 9.4);
      ctx.quadraticCurveTo(bx + 4.4, by - 13, bx + 7, by - 10.6);
      ctx.stroke();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.arc(bx + 7.4, by - 10.4, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.bombs === 0) {
      ctx.textAlign = "left";
      ctx.font = "800 11px 'Rajdhani', sans-serif";
      ctx.fillStyle = "rgba(226,232,240,0.75)";
      ctx.strokeStyle = "rgba(2,6,23,0.8)";
      ctx.lineWidth = 3;
      ctx.strokeText("SEM BOMBAS", 12, GAME_H - 13);
      ctx.fillText("SEM BOMBAS", 12, GAME_H - 13);
    }

    // Crédito em script no canto inferior direito, com filete azul
    ctx.save();
    ctx.translate(GAME_W - 12, GAME_H - 16);
    ctx.rotate(-0.045);
    ctx.textAlign = "right";
    ctx.font = "700 19px 'Caveat', 'Brush Script MT', 'Segoe Script', cursive";
    ctx.shadowColor = "rgba(2,6,23,0.9)";
    ctx.shadowBlur = 5;
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.fillText("Desenvolvido por Anderson Palezi", 0, 0);
    ctx.shadowBlur = 0;
    const creditW = ctx.measureText("Desenvolvido por Anderson Palezi").width;
    ctx.strokeStyle = "rgba(56,189,248,0.95)";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-creditW + 8, 6);
    ctx.quadraticCurveTo(-creditW / 2, 11, -4, 4);
    ctx.stroke();
    ctx.restore();

    // Moldura interna azulada da tela
    ctx.strokeStyle = "rgba(56,189,248,0.4)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, GAME_W - 2, GAME_H - 2);
  }

  private drawMiniJet(x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "rgba(2,6,23,0.5)";
    ctx.beginPath();
    ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(2.6, -1);
    ctx.lineTo(8.6, 4.6);
    ctx.lineTo(8.6, 7.4);
    ctx.lineTo(2.8, 5.6);
    ctx.lineTo(2.2, 8.6);
    ctx.lineTo(-2.2, 8.6);
    ctx.lineTo(-2.8, 5.6);
    ctx.lineTo(-8.6, 7.4);
    ctx.lineTo(-8.6, 4.6);
    ctx.lineTo(-2.6, -1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(2,6,23,0.7)";
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = "#e0f2fe";
    ctx.beginPath();
    ctx.ellipse(0, -2.4, 1.7, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawWarning(): void {
    const ctx = this.ctx;
    const blink = Math.floor(this.time * 4) % 2 === 0;
    ctx.fillStyle = blink ? "rgba(185,28,28,0.88)" : "rgba(69,10,10,0.88)";
    ctx.fillRect(0, GAME_H * 0.38, GAME_W, 74);
    ctx.fillStyle = "#fbbf24";
    for (let x = -20; x < GAME_W + 20; x += 26) {
      ctx.save();
      ctx.translate(x, GAME_H * 0.38);
      ctx.rotate(0.6);
      ctx.fillRect(0, -8, 13, 16);
      ctx.restore();
      ctx.save();
      ctx.translate(x, GAME_H * 0.38 + 74);
      ctx.rotate(0.6);
      ctx.fillRect(0, -8, 13, 16);
      ctx.restore();
    }
    ctx.textAlign = "center";
    ctx.font = "22px 'Press Start 2P', monospace";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = 6;
    ctx.fillText("⚠ AVISO ⚠", GAME_W / 2, GAME_H * 0.38 + 36);
    ctx.font = "10px 'Press Start 2P', monospace";
    ctx.fillStyle = "#fde68a";
    ctx.fillText(this.theme().bossName, GAME_W / 2, GAME_H * 0.38 + 60);
    ctx.shadowBlur = 0;
  }

  private drawBossBar(): void {
    const boss = this.boss;
    if (!boss) return;
    const ctx = this.ctx;
    const w = GAME_W - 44;
    const frac = clamp(boss.hp / boss.maxHp, 0, 1);
    ctx.fillStyle = "rgba(2,6,23,0.72)";
    ctx.beginPath();
    ctx.roundRect(16, 88, w + 12, 30, 8);
    ctx.fill();
    ctx.font = "8px 'Press Start 2P', monospace";
    ctx.textAlign = "left";
    ctx.fillStyle = "#fca5a5";
    ctx.fillText(this.theme().bossName, 22, 100);
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.roundRect(22, 105, w, 8, 4);
    ctx.fill();
    const grad = ctx.createLinearGradient(22, 0, 22 + w, 0);
    grad.addColorStop(0, "#dc2626");
    grad.addColorStop(0.6, "#f97316");
    grad.addColorStop(1, "#fbbf24");
    ctx.fillStyle = grad;
    if (frac > 0) {
      ctx.beginPath();
      ctx.roundRect(22, 105, Math.max(6, w * frac), 8, 4);
      ctx.fill();
    }
  }

  // Cenários por fase (procedurais, rolando): cada fase tem o seu, e nas
  // voltas seguintes o mesmo lugar volta em outro horário (entardecer,
  // noite, amanhecer) com os elementos rearranjados pela semente.
  private drawBackground(): void {
    const idx = (this.level - 1) % THEMES.length;
    if (idx === 0) this.drawCity();
    else if (idx === 1) this.drawSea();
    else if (idx === 2) this.drawDesert();
    else if (idx === 3) this.drawForest();
    else if (idx === 4) this.drawBase();
    else if (idx === 5) this.drawSnow();
    else if (idx === 6) this.drawPort();
    else this.drawVolcano();
    this.drawTimeOfDay();
  }

  // Véu de horário nas voltas seguintes: entardecer alaranjado, noite
  // azulada com luzinhas acesas ou amanhecer rosado.
  private drawTimeOfDay(): void {
    const cycle = Math.floor((this.level - 1) / THEMES.length);
    if (cycle === 0) return;
    const ctx = this.ctx;
    const variant = (cycle - 1) % 3;
    const veil = ctx.createLinearGradient(0, 0, 0, GAME_H);
    if (variant === 0) {
      veil.addColorStop(0, "rgba(249,115,22,0.30)");
      veil.addColorStop(0.55, "rgba(190,24,93,0.16)");
      veil.addColorStop(1, "rgba(76,29,149,0.24)");
    } else if (variant === 1) {
      veil.addColorStop(0, "rgba(8,20,60,0.46)");
      veil.addColorStop(0.6, "rgba(10,25,70,0.36)");
      veil.addColorStop(1, "rgba(2,8,35,0.5)");
    } else {
      veil.addColorStop(0, "rgba(125,211,252,0.16)");
      veil.addColorStop(0.5, "rgba(251,207,232,0.18)");
      veil.addColorStop(1, "rgba(253,224,71,0.14)");
    }
    ctx.fillStyle = veil;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    if (variant === 1) {
      // Luzinhas acesas espalhadas pelo cenário à noite
      for (const { r, y } of this.rows(64)) {
        for (let k = 0; k < 5; k++) {
          const seed = r * 13.7 + k * 29.3 + this.seedOff();
          const x = hash(seed) * GAME_W;
          const yy = y - hash(seed * 1.7) * 52;
          ctx.fillStyle = "rgba(253,224,71,0.22)";
          ctx.beginPath(); ctx.arc(x, yy, 6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#fde68a";
          ctx.beginPath(); ctx.arc(x, yy, 1.9, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
  }

  private rows(cell: number): { r: number; y: number }[] {
    const out: { r: number; y: number }[] = [];
    const first = Math.floor(this.scroll / cell);
    for (let r = first; r < first + GAME_H / cell + 2; r++) {
      out.push({ r, y: GAME_H - (r * cell - this.scroll) });
    }
    return out;
  }

  // Sombras de nuvens deslizando sobre o cenário (profundidade de altitude).
  private drawCloudShadows(alpha = 0.14): void {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const span = GAME_H + 300;
      const cy = (((this.scroll * 0.32 + this.time * 11 + i * 263) % span) + span) % span - 150;
      const cxp = 70 + hash(i * 7.7 + this.seedOff()) * (GAME_W - 140) + Math.sin(this.time * 0.2 + i) * 16;
      ctx.fillStyle = `rgba(15,35,60,${alpha})`;
      ctx.beginPath();
      ctx.ellipse(cxp, cy, 118, 44, 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cxp + 52, cy + 18, 76, 32, 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawPalm(x: number, y: number, s: number, seed: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(10,24,14,0.3)";
    ctx.beginPath();
    ctx.ellipse(x + s * 0.5, y + s * 0.55, s * 0.95, s * 0.55, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#8a6a4a";
    ctx.lineWidth = Math.max(2, s * 0.22);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.7);
    ctx.quadraticCurveTo(x + s * 0.24, y, x + s * 0.42, y - s * 0.62);
    ctx.stroke();
    const topX = x + s * 0.42;
    const topY = y - s * 0.62;
    ctx.strokeStyle = "#2e7d46";
    ctx.lineWidth = Math.max(1.8, s * 0.2);
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + hash(seed + i) * 0.5;
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.quadraticCurveTo(
        topX + Math.cos(ang) * s * 0.85,
        topY + Math.sin(ang) * s * 0.5 - s * 0.34,
        topX + Math.cos(ang) * s * 1.3,
        topY + Math.sin(ang) * s * 0.78 + s * 0.22,
      );
      ctx.stroke();
    }
    ctx.fillStyle = "#6b4f2a";
    ctx.beginPath(); ctx.arc(topX - 2.4, topY + 2.6, s * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(topX + 2.6, topY + 3, s * 0.18, 0, Math.PI * 2); ctx.fill();
  }

  private drawPine(x: number, y: number, s: number, snowy: boolean): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(15,35,50,0.3)";
    ctx.beginPath();
    ctx.ellipse(x + s * 0.4, y + s * 0.5, s * 0.8, s * 0.42, 0.3, 0, Math.PI * 2);
    ctx.fill();
    const greens = ["#14532d", "#1d6b3a", "#27874a"];
    for (let i = 0; i < 3; i++) {
      const w = s * (1.05 - i * 0.26);
      const top = y - s * (0.55 + i * 0.52);
      const bottom = y + s * (0.62 - i * 0.5);
      ctx.fillStyle = greens[i] ?? "#1d6b3a";
      ctx.beginPath();
      ctx.moveTo(x - w, bottom);
      ctx.lineTo(x, top);
      ctx.lineTo(x + w, bottom);
      ctx.quadraticCurveTo(x, bottom - s * 0.22, x - w, bottom);
      ctx.closePath();
      ctx.fill();
      if (snowy) {
        ctx.fillStyle = "rgba(248,250,252,0.88)";
        ctx.beginPath();
        ctx.moveTo(x - w * 0.42, top + (bottom - top) * 0.42);
        ctx.lineTo(x, top);
        ctx.lineTo(x + w * 0.42, top + (bottom - top) * 0.42);
        ctx.quadraticCurveTo(x, top + (bottom - top) * 0.3, x - w * 0.42, top + (bottom - top) * 0.42);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  private drawCrate(x: number, y: number, size: number, color: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(x + 2.4, y + 3, size, size);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, size, size);
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 1.4;
    ctx.strokeRect(x, y, size, size);
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + size, y + size);
    ctx.moveTo(x + size, y); ctx.lineTo(x, y + size);
    ctx.stroke();
  }

  // Cidade detalhada vista de cima, como no vídeo: rio com ponte à
  // esquerda, avenidas com carros e faixas, ruas transversais com
  // faixas de pedestre, quarteirões com prédios de fachada de vidro azul
  // e telhados com detalhes, praças, estacionamentos e árvores.
  private drawCity(): void {
    const ctx = this.ctx;
    const avenues = [126, 238, 350];
    const avenueW = 40;
    const blockCols: [number, number][] = [
      [54, 102],
      [150, 214],
      [262, 326],
      [374, 428],
    ];
    const cell = 176;
    const streetH = 38;

    // Solo urbano / calçadas
    ctx.fillStyle = "#7a826e";
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    for (const { y } of this.rows(44)) ctx.fillRect(0, y, GAME_W, 1.6);

    // Rio à esquerda, com margem verde
    const riverEdge = (y: number) => 45 + Math.sin((y + this.scroll) * 0.016) * 6;
    ctx.fillStyle = "#2e6b34";
    ctx.beginPath();
    ctx.moveTo(-16, -16);
    for (let y = -16; y <= GAME_H + 16; y += 22) ctx.lineTo(riverEdge(y) + 8, y);
    ctx.lineTo(-16, GAME_H + 16);
    ctx.closePath();
    ctx.fill();
    const water = ctx.createLinearGradient(0, 0, 58, 0);
    water.addColorStop(0, "#075985");
    water.addColorStop(0.55, "#0284c7");
    water.addColorStop(1, "#38bdf8");
    ctx.fillStyle = water;
    ctx.beginPath();
    ctx.moveTo(-16, -16);
    for (let y = -16; y <= GAME_H + 16; y += 22) ctx.lineTo(riverEdge(y), y);
    ctx.lineTo(-16, GAME_H + 16);
    ctx.closePath();
    ctx.fill();
    // Reflexos na água
    ctx.strokeStyle = "rgba(224,242,254,0.55)";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (const { r, y } of this.rows(46)) {
      const x = 6 + hash(r * 7.1) * 24;
      const len = 10 + hash(r * 3.3) * 16;
      ctx.beginPath();
      ctx.moveTo(x, y - 14);
      ctx.lineTo(x + len, y - 14);
      ctx.stroke();
    }
    // Árvores na margem do rio
    for (const { r, y } of this.rows(58)) {
      if (hash(r * 5.9) < 0.22) continue;
      this.drawTree(riverEdge(y - 24) + 11, y - 24, 8.5 + hash(r * 2.7) * 4.5, r * 1.31);
    }

    // Quarteirões: prédios, praças e estacionamentos
    for (const { r, y } of this.rows(cell)) {
      const bandTop = y - cell;
      const blockH = cell - streetH;
      blockCols.forEach(([x0, x1], c) => {
        const w = x1 - x0;
        const seed = r * 17.3 + c * 7.9 + this.seedOff();
        const kind = hash(seed);
        // Calçada do quarteirão
        ctx.fillStyle = "#9aa38e";
        ctx.fillRect(x0 - 3, bandTop + 3, w + 6, blockH - 4);
        if (kind < 0.15) {
          // Praça verde com caminhos e árvores
          ctx.fillStyle = "#2f6b35";
          ctx.fillRect(x0 + 2, bandTop + 8, w - 4, blockH - 14);
          ctx.strokeStyle = "rgba(231,220,190,0.6)";
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(x0 + w / 2, bandTop + 8);
          ctx.lineTo(x0 + w / 2, bandTop + blockH - 6);
          ctx.moveTo(x0 + 2, bandTop + blockH / 2);
          ctx.lineTo(x0 + w - 2, bandTop + blockH / 2);
          ctx.stroke();
          for (let t = 0; t < 7; t++) {
            const tx = x0 + 9 + hash(seed + t * 11.7) * (w - 18);
            const ty = bandTop + 16 + hash(seed * 2 + t * 17.3) * (blockH - 32);
            this.drawTree(tx, ty, 8 + hash(seed + t * 3.1) * 5, seed + t);
          }
          return;
        }
        if (kind < 0.25) {
          // Estacionamento com vagas e carros parados
          ctx.fillStyle = "#41464d";
          ctx.fillRect(x0 + 2, bandTop + 8, w - 4, blockH - 14);
          ctx.strokeStyle = "rgba(248,250,252,0.5)";
          ctx.lineWidth = 1.6;
          for (let sx = x0 + 8; sx < x0 + w - 6; sx += 15) {
            ctx.beginPath();
            ctx.moveTo(sx, bandTop + 12);
            ctx.lineTo(sx, bandTop + 40);
            ctx.moveTo(sx, bandTop + blockH - 38);
            ctx.lineTo(sx, bandTop + blockH - 10);
            ctx.stroke();
          }
          const carColors = ["#dc2626", "#2563eb", "#f8fafc", "#f59e0b", "#6b7280"];
          for (let t = 0; t < 4; t++) {
            if (hash(seed + t * 13.9) < 0.3) continue;
            const cxp = x0 + 13 + Math.floor(hash(seed + t * 7.7) * 3) * 15;
            const cyp = t < 2 ? bandTop + 26 : bandTop + blockH - 24;
            this.drawCar(cxp, cyp, Math.PI, carColors[Math.floor(hash(seed + t) * carColors.length)] ?? "#dc2626", 0.92);
          }
          return;
        }
        // Prédio(s): às vezes dois menores empilhados
        if (hash(seed * 1.7) < 0.34) {
          const h1 = blockH * (0.42 + hash(seed * 2.3) * 0.14);
          this.drawBuilding(x0 + 3, bandTop + 7, w - 6, h1 - 8, seed);
          this.drawBuilding(x0 + 3, bandTop + h1 + 3, w - 6, blockH - h1 - 10, seed + 41.7);
        } else {
          this.drawBuilding(x0 + 3, bandTop + 7, w - 6, blockH - 14, seed);
        }
      });
    }

    // Ruas transversais + ponte sobre o rio
    for (const { y } of this.rows(cell)) {
      const streetTop = y - streetH;
      // Sombra da ponte na água
      ctx.fillStyle = "rgba(2,32,54,0.4)";
      ctx.fillRect(-16, y + 3, 72, 9);
      // Ponte (concreto claro, gradis)
      ctx.fillStyle = "#7d8590";
      ctx.fillRect(-16, streetTop, 74, streetH);
      ctx.fillStyle = "#9aa3ad";
      ctx.fillRect(-16, streetTop, 74, 4);
      ctx.fillRect(-16, y - 4, 74, 4);
      ctx.fillStyle = "#e5e7eb";
      for (let px = -8; px < 56; px += 11) {
        ctx.fillRect(px, streetTop + 1, 2.4, 5);
        ctx.fillRect(px, y - 6, 2.4, 5);
      }
      // Asfalto da rua
      ctx.fillStyle = "#343a40";
      ctx.fillRect(54, streetTop, GAME_W - 54 + 16, streetH);
      ctx.fillStyle = "#a8b09a";
      ctx.fillRect(54, streetTop - 3, GAME_W - 54 + 16, 3);
      ctx.fillRect(54, y, GAME_W - 54 + 16, 3);
      // Faixa central tracejada
      ctx.fillStyle = "rgba(248,250,252,0.85)";
      for (let x = 62; x < GAME_W + 20; x += 36) {
        ctx.fillRect(x, y - streetH / 2 - 1.6, 19, 3.2);
      }
      // Faixas de pedestre cruzando a rua ao lado das avenidas
      ctx.fillStyle = "rgba(248,250,252,0.62)";
      for (const ax of avenues) {
        for (const sideX of [ax - avenueW / 2 - 12, ax + avenueW / 2 + 3]) {
          for (let zy = streetTop + 4; zy < y - 6; zy += 8.5) {
            ctx.fillRect(sideX, zy, 9, 4.6);
          }
        }
      }
    }

    // Avenidas verticais com faixas
    for (const ax of avenues) {
      ctx.fillStyle = "#363c42";
      ctx.fillRect(ax - avenueW / 2, -16, avenueW, GAME_H + 32);
      ctx.fillStyle = "#a8b09a";
      ctx.fillRect(ax - avenueW / 2 - 3, -16, 3, GAME_H + 32);
      ctx.fillRect(ax + avenueW / 2, -16, 3, GAME_H + 32);
      // Linhas de faixa laterais
      ctx.fillStyle = "rgba(248,250,252,0.4)";
      const laneOff = this.scroll % 42;
      for (let y = -42 + laneOff; y < GAME_H + 42; y += 42) {
        ctx.fillRect(ax - 10, y, 2, 19);
        ctx.fillRect(ax + 8, y, 2, 19);
      }
      // Faixa central
      ctx.fillStyle = "rgba(248,250,252,0.92)";
      const centerOff = this.scroll % 48;
      for (let y = -48 + centerOff; y < GAME_H + 48; y += 48) {
        ctx.fillRect(ax - 2, y, 4, 24);
      }
      // Faixa de pedestres sobre a avenida antes de cada rua transversal
      ctx.fillStyle = "rgba(248,250,252,0.8)";
      for (const { y } of this.rows(cell)) {
        const zebraY = y - streetH - 15;
        for (let sx = ax - 17; sx < ax + 15; sx += 9.4) {
          ctx.fillRect(sx, zebraY, 5.6, 10.5);
        }
      }
    }

    // Carros nas avenidas (mão direita: descem rápido; contramão: devagar)
    const carColors = ["#dc2626", "#2563eb", "#f8fafc", "#f59e0b", "#10b981", "#6b7280", "#1f2937", "#eab308"];
    for (const ax of avenues) {
      const lanes = [
        { off: -10, factor: 0.6, angle: Math.PI },
        { off: 10, factor: 1.34, angle: 0 },
      ];
      for (const lane of lanes) {
        const spacing = 158;
        const total = this.scroll * lane.factor + (ax + lane.off) * 3.7;
        const firstK = Math.floor(total / spacing);
        for (let i = -1; i < 7; i++) {
          const k = firstK + i;
          const seed = k * 9.31 + ax * 0.17 + lane.off;
          if (hash(seed) < 0.32) continue;
          const yy = GAME_H - (k * spacing - total) + (hash(seed * 1.3) - 0.5) * 40;
          const color = carColors[Math.floor(hash(seed * 2.9) * carColors.length)] ?? "#dc2626";
          this.drawCar(ax + lane.off, yy, lane.angle, color, 1);
        }
      }
    }
    // Carros nas ruas transversais
    for (const { r, y } of this.rows(cell)) {
      const streetTop = y - streetH;
      if (hash(r * 5.13) > 0.24) {
        const raw = hash(r * 8.7) * 560 + this.time * 48;
        const x = (((raw % 560) + 560) % 560) - 70;
        this.drawCar(x, streetTop + 11, -Math.PI / 2, carColors[Math.floor(hash(r * 3.9) * carColors.length)] ?? "#2563eb", 1);
      }
      if (hash(r * 6.41) > 0.3) {
        const raw = hash(r * 4.3) * 560 - this.time * 42;
        const x = (((raw % 560) + 560) % 560) - 70;
        this.drawCar(x, streetTop + 31, Math.PI / 2, carColors[Math.floor(hash(r * 7.7) * carColors.length)] ?? "#f59e0b", 1);
      }
    }

    // Árvores e postes nas calçadas das avenidas
    for (const { r, y } of this.rows(88)) {
      for (const ax of avenues) {
        const seed = r * 3.17 + ax;
        if (hash(seed) < 0.5) {
          const side = hash(seed * 1.9) < 0.5 ? -1 : 1;
          this.drawTree(ax + side * (avenueW / 2 + 7), y - 34, 7.5 + hash(seed * 2.3) * 3.6, seed);
        }
        // Poste com brilho
        const lx = ax - avenueW / 2 - 4;
        ctx.fillStyle = "rgba(253,224,71,0.2)";
        ctx.beginPath();
        ctx.arc(lx, y - 70, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fde68a";
        ctx.beginPath();
        ctx.arc(lx, y - 70, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Sombras de nuvens deslizando + véu azulado de altitude
    for (let i = 0; i < 3; i++) {
      const span = GAME_H + 300;
      const cy = (((this.scroll * 0.32 + this.time * 11 + i * 263) % span) + span) % span - 150;
      const cxp = 70 + hash(i * 7.7) * (GAME_W - 140) + Math.sin(this.time * 0.2 + i) * 16;
      ctx.fillStyle = "rgba(15,35,60,0.14)";
      ctx.beginPath();
      ctx.ellipse(cxp, cy, 118, 44, 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cxp + 52, cy + 18, 76, 32, 0.24, 0, Math.PI * 2);
      ctx.fill();
    }
    const veil = ctx.createLinearGradient(0, 0, 0, GAME_H);
    veil.addColorStop(0, "rgba(30,80,150,0.15)");
    veil.addColorStop(0.45, "rgba(30,80,150,0)");
    veil.addColorStop(1, "rgba(120,70,20,0.07)");
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, GAME_W, GAME_H);
  }

  // Prédio visto de cima com fachada de vidro azul (sul e leste),
  // telhado com parapeito e detalhes: ar-condicionado, claraboia,
  // heliponto, painéis solares, caixa d'água e antena.
  private drawBuilding(x: number, y: number, w: number, h: number, seed: number): void {
    const ctx = this.ctx;
    if (w < 18 || h < 22) return;
    const facadeH = 17 + hash(seed * 3.3) * 13;
    const roofH = h - facadeH;
    // Sombra projetada
    ctx.fillStyle = "rgba(10,18,28,0.36)";
    ctx.beginPath();
    ctx.roundRect(x + 7, y + 9, w, h, 3);
    ctx.fill();
    // Fachada sul de vidro azul com janelas
    const facade = ctx.createLinearGradient(0, y + roofH, 0, y + h);
    facade.addColorStop(0, "#6f9cc0");
    facade.addColorStop(1, "#2c4a68");
    ctx.fillStyle = facade;
    ctx.fillRect(x, y + roofH, w, facadeH);
    const winCols = Math.max(2, Math.floor(w / 11));
    const winRows = facadeH > 19 ? 2 : 1;
    for (let wy = 0; wy < winRows; wy++) {
      for (let wx = 0; wx < winCols; wx++) {
        const lit = hash(seed * 13.1 + wx * 3.7 + wy * 7.3);
        ctx.fillStyle = lit < 0.24 ? "rgba(253,224,71,0.9)" : `rgba(186,230,253,${0.45 + lit * 0.5})`;
        ctx.fillRect(
          x + 4 + wx * ((w - 8) / winCols),
          y + roofH + 3 + wy * ((facadeH - 5) / winRows),
          Math.max(3.4, (w - 8) / winCols - 3),
          Math.max(2.8, (facadeH - 5) / winRows - 2.6),
        );
      }
    }
    // Fachada leste (tira lateral mais escura)
    ctx.fillStyle = "#3d607f";
    ctx.fillRect(x + w - 9, y, 9, roofH);
    ctx.fillStyle = "rgba(186,230,253,0.55)";
    for (let wy = 0; wy < Math.floor(roofH / 13); wy++) {
      if (hash(seed * 7.9 + wy * 3.1) < 0.35) continue;
      ctx.fillRect(x + w - 6.6, y + 5 + wy * 13, 4.4, 6);
    }
    // Telhado
    const roofColors = ["#93a5b5", "#7e93a8", "#a89a86", "#6f879c", "#96887a", "#8296a9"];
    const roofColor = roofColors[Math.floor(hash(seed * 5.7) * roofColors.length)] ?? "#9aa3ab";
    const roof = ctx.createLinearGradient(x, y, x + w, y + roofH);
    roof.addColorStop(0, roofColor);
    roof.addColorStop(1, "#6e7880");
    ctx.fillStyle = roof;
    ctx.fillRect(x, y, w - 9, roofH);
    // Textura e parapeito
    ctx.strokeStyle = "rgba(0,0,0,0.09)";
    ctx.lineWidth = 1;
    for (let ly = y + 13; ly < y + roofH - 4; ly += 13) {
      ctx.beginPath();
      ctx.moveTo(x + 3, ly);
      ctx.lineTo(x + w - 12, ly);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x + 2.4, y + 2.4, w - 13.8, roofH - 4.8);
    ctx.strokeStyle = "rgba(10,16,28,0.5)";
    ctx.lineWidth = 1.4;
    ctx.strokeRect(x, y, w, h);
    const innerW = w - 18;
    const innerH = roofH - 12;
    if (innerW < 14 || innerH < 14) return;
    // Heliponto ocasional
    if (hash(seed * 9.13) < 0.1 && innerW > 34 && innerH > 34) {
      const hx = x + w / 2 - 4;
      const hy = y + roofH / 2;
      ctx.strokeStyle = "rgba(253,224,71,0.9)";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(hx, hy, Math.min(innerW, innerH) / 2 - 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.font = "800 17px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("H", hx, hy + 6);
      return;
    }
    // Painéis solares
    if (hash(seed * 4.71) < 0.26 && innerW > 28 && innerH > 22) {
      const px = x + 7 + hash(seed * 2.2) * Math.max(1, innerW - 30);
      const py = y + 7 + hash(seed * 3.8) * Math.max(1, innerH - 24);
      ctx.fillStyle = "#1e3a5f";
      ctx.fillRect(px, py, 25, 16);
      ctx.strokeStyle = "rgba(125,211,252,0.65)";
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 4; gx++) {
        ctx.beginPath();
        ctx.moveTo(px + gx * 6.25, py);
        ctx.lineTo(px + gx * 6.25, py + 16);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(px, py + 8);
      ctx.lineTo(px + 25, py + 8);
      ctx.stroke();
    }
    // Claraboia de vidro
    if (hash(seed * 6.37) < 0.5 && innerW > 24) {
      const sx = x + 7 + hash(seed * 8.1) * Math.max(1, innerW - 26);
      const sy = y + 7 + hash(seed * 1.9) * Math.max(1, innerH - 20);
      const sky = ctx.createLinearGradient(sx, sy, sx + 18, sy + 12);
      sky.addColorStop(0, "#bae6fd");
      sky.addColorStop(1, "#0369a1");
      ctx.fillStyle = sky;
      ctx.fillRect(sx, sy, 18, 12);
      ctx.strokeStyle = "rgba(10,16,28,0.45)";
      ctx.strokeRect(sx, sy, 18, 12);
      ctx.beginPath();
      ctx.moveTo(sx + 9, sy);
      ctx.lineTo(sx + 9, sy + 12);
      ctx.stroke();
    }
    // Unidades de ar-condicionado com ventilador
    const acCount = 2 + Math.floor(hash(seed * 11.3) * 3);
    for (let i = 0; i < acCount; i++) {
      const axp = x + 6 + hash(seed + i * 19.7) * Math.max(1, innerW - 16);
      const ayp = y + 6 + hash(seed * 2 + i * 23.9) * Math.max(1, innerH - 14);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(axp + 2, ayp + 2.4, 13, 10);
      ctx.fillStyle = "#c3ccd4";
      ctx.fillRect(axp, ayp, 13, 10);
      ctx.strokeStyle = "rgba(10,16,28,0.4)";
      ctx.lineWidth = 1;
      ctx.strokeRect(axp, ayp, 13, 10);
      ctx.fillStyle = "#5b6770";
      ctx.beginPath();
      ctx.arc(axp + 6.5, ayp + 5, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // Caixa d'água
    if (hash(seed * 12.9) < 0.3 && innerW > 22) {
      const tx = x + 13 + hash(seed * 5.1) * Math.max(1, innerW - 20);
      const ty = y + 12 + hash(seed * 6.9) * Math.max(1, innerH - 18);
      ctx.fillStyle = "#8a6a4a";
      ctx.beginPath();
      ctx.ellipse(tx, ty, 8, 6.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#a97f57";
      ctx.beginPath();
      ctx.ellipse(tx - 1.6, ty - 1.8, 5.6, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Antena com luz piscante
    if (hash(seed * 14.7) < 0.22) {
      const anx = x + 9 + hash(seed * 3.3) * Math.max(1, innerW - 12);
      const any = y + 9 + hash(seed * 4.9) * Math.max(1, innerH - 12);
      ctx.strokeStyle = "rgba(30,41,59,0.8)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(anx - 5, any + 5);
      ctx.lineTo(anx, any);
      ctx.lineTo(anx + 5, any + 5);
      ctx.stroke();
      ctx.fillStyle = Math.floor(this.time * 1.6 + seed) % 2 === 0 ? "#ef4444" : "#7f1d1d";
      ctx.beginPath();
      ctx.arc(anx, any - 1.6, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawTree(x: number, y: number, r: number, seed: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(10,24,14,0.32)";
    ctx.beginPath();
    ctx.ellipse(x + r * 0.42, y + r * 0.5, r * 0.92, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5b4232";
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.6, r * 0.16), 0, Math.PI * 2);
    ctx.fill();
    const greens = ["#1d4d24", "#2f7a3d", "#3d9142", "#57a047"];
    for (let i = 0; i < 4; i++) {
      const ang = hash(seed + i * 7.7) * Math.PI * 2;
      const dist = i === 0 ? 0 : r * 0.42;
      ctx.fillStyle = greens[i] ?? "#2f7a3d";
      ctx.beginPath();
      ctx.arc(x + Math.cos(ang) * dist - r * 0.12, y + Math.sin(ang) * dist - r * 0.16, r * (i === 0 ? 0.86 : 0.58), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(190,242,160,0.5)";
    ctx.beginPath();
    ctx.arc(x - r * 0.34, y - r * 0.42, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Carro visto de cima; angle 0 aponta para baixo (sentido do rolamento).
  private drawCar(x: number, y: number, angle: number, color: string, scale: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    ctx.beginPath();
    ctx.roundRect(-5.4, -9.6, 13.4, 24.4, 4.4);
    ctx.fill();
    // Rodas
    ctx.fillStyle = "#111827";
    for (const [wx, wy] of [[-7.4, -7.6], [5.2, -7.6], [-7.4, 5.4], [5.2, 5.4]] as const) {
      ctx.fillRect(wx, wy, 2.6, 5);
    }
    // Carroceria
    const body = ctx.createLinearGradient(-6.5, 0, 6.5, 0);
    body.addColorStop(0, color);
    body.addColorStop(0.5, "#ffffff");
    body.addColorStop(1, color);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-6.5, -12, 13, 24, 4.2);
    ctx.fill();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.roundRect(-6.5, -12, 13, 24, 4.2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(10,16,28,0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();
    // Cabine / vidros / teto
    ctx.fillStyle = "#16283c";
    ctx.beginPath();
    ctx.roundRect(-5, -5.4, 10, 12.4, 3);
    ctx.fill();
    ctx.fillStyle = "rgba(186,230,253,0.85)";
    ctx.fillRect(-4.4, -5, 8.8, 2.6);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-4.6, -1.4, 9.2, 6.4, 2);
    ctx.fill();
    ctx.fillStyle = "rgba(186,230,253,0.7)";
    ctx.fillRect(-4.4, 5.6, 8.8, 2);
    // Faróis e lanternas
    ctx.fillStyle = "#fef9c3";
    ctx.beginPath();
    ctx.arc(-3.8, 11.2, 1.7, 0, Math.PI * 2);
    ctx.arc(3.8, 11.2, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(-5.2, -12.2, 3.2, 1.9);
    ctx.fillRect(2, -12.2, 3.2, 1.9);
    ctx.restore();
  }

  // Alto mar detalhado: águas profundas e rasas, espuma, ilhas com
  // palmeiras e cabanas, recifes, plataforma de petróleo, cargueiro com
  // contêineres deixando rastro e boias sinalizadoras piscando.
  private drawSea(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#0284c7");
    grad.addColorStop(0.55, "#0369a1");
    grad.addColorStop(1, "#0c4a6e");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Manchas de profundidade e águas rasas turquesa
    for (const { r, y } of this.rows(196)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 9.7 + k * 31.3 + so;
        const x = hash(seed) * GAME_W;
        const shallow = hash(seed * 1.9) < 0.42;
        ctx.fillStyle = shallow ? "rgba(45,212,191,0.20)" : "rgba(8,47,86,0.30)";
        ctx.beginPath();
        ctx.ellipse(x, y - hash(seed * 2.7) * 150, 66 + hash(seed * 3.1) * 70, 34 + hash(seed * 4.3) * 30, hash(seed) * 0.9, 0, Math.PI * 2);
        ctx.fill();
        if (shallow) {
          ctx.fillStyle = "rgba(153,246,228,0.16)";
          ctx.beginPath();
          ctx.ellipse(x, y - hash(seed * 2.7) * 150, 40, 20, hash(seed) * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Ondas e espuma
    ctx.lineCap = "round";
    for (const { r, y } of this.rows(50)) {
      for (let k = 0; k < 5; k++) {
        const seed = r * 9.3 + k * 23.7 + so;
        const x = hash(seed) * GAME_W;
        const len = 18 + hash(seed * 1.3) * 32;
        ctx.strokeStyle = `rgba(186,230,253,${0.34 + hash(seed * 2.1) * 0.3})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(x, y - hash(seed * 3.7) * 34, len / 2, Math.PI * 1.08, Math.PI * 1.92);
        ctx.stroke();
      }
    }
    // Correntezas: linhas longas e claras
    ctx.strokeStyle = "rgba(224,242,254,0.20)";
    ctx.lineWidth = 3;
    for (const { r, y } of this.rows(150)) {
      const x = 40 + hash(r * 6.3 + so) * (GAME_W - 80);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 26, y - 70, x - 8, y - 140);
      ctx.stroke();
    }
    // Ilhas com praia, palmeiras, cabana e pedras
    for (const { r, y } of this.rows(310)) {
      const seed = r * 4.7 + so;
      if (hash(seed) < 0.3) continue;
      const x = 72 + hash(seed * 1.7) * (GAME_W - 144);
      const rx = 62 + hash(seed * 2.3) * 30;
      const ry = rx * 0.62;
      // Espuma ao redor da praia
      ctx.strokeStyle = "rgba(240,249,255,0.75)";
      ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.ellipse(x, y, rx + 7, ry + 6, 0.24, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#e7c98a";
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0.24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#f3ddab";
      ctx.beginPath(); ctx.ellipse(x - rx * 0.18, y - ry * 0.2, rx * 0.72, ry * 0.66, 0.24, 0, Math.PI * 2); ctx.fill();
      const green = ctx.createRadialGradient(x - 12, y - 10, 6, x, y, rx * 0.82);
      green.addColorStop(0, "#3d9142");
      green.addColorStop(1, "#1d5c2e");
      ctx.fillStyle = green;
      ctx.beginPath(); ctx.ellipse(x, y, rx * 0.78, ry * 0.76, 0.24, 0, Math.PI * 2); ctx.fill();
      for (let t = 0; t < 6; t++) {
        const tx = x + (hash(seed + t * 13.1) * 2 - 1) * rx * 0.58;
        const ty = y + (hash(seed * 2 + t * 7.3) * 2 - 1) * ry * 0.52;
        if (t % 2 === 0) this.drawPalm(tx, ty, 11 + hash(seed + t) * 5, seed + t * 3.7);
        else this.drawTree(tx, ty, 9 + hash(seed + t * 2) * 4, seed + t);
      }
      // Cabana de praia
      if (hash(seed * 5.1) < 0.62) {
        const hx = x + rx * 0.34;
        const hy = y + ry * 0.3;
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.fillRect(hx - 12, hy - 6, 30, 22);
        ctx.fillStyle = "#a97f57";
        ctx.fillRect(hx - 14, hy - 9, 28, 20);
        ctx.fillStyle = "#8a5a33";
        ctx.beginPath();
        ctx.moveTo(hx - 17, hy - 8); ctx.lineTo(hx, hy - 21); ctx.lineTo(hx + 17, hy - 8);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#3f2d1c";
        ctx.fillRect(hx - 3.4, hy - 1, 7, 12);
      }
      // Pedras na beira
      for (let t = 0; t < 3; t++) {
        const px = x + (hash(seed * 3 + t * 17.9) * 2 - 1) * rx * 0.95;
        const py = y + (hash(seed * 4 + t * 11.3) * 2 - 1) * ry * 0.9;
        ctx.fillStyle = "#64748b";
        ctx.beginPath(); ctx.ellipse(px, py, 8, 5.4, 0.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#94a3b8";
        ctx.beginPath(); ctx.ellipse(px - 2, py - 1.6, 5, 3.2, 0.4, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Plataforma de petróleo ocasional
    for (const { r, y } of this.rows(540)) {
      const seed = r * 8.9 + so;
      if (hash(seed) < 0.42) continue;
      const x = hash(seed * 1.3) < 0.5 ? 66 : GAME_W - 66;
      ctx.strokeStyle = "rgba(240,249,255,0.5)";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y, 58, 40, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.fillRect(x - 46, y - 30, 100, 72);
      ctx.fillStyle = "#78716c";
      ctx.fillRect(x - 50, y - 36, 100, 72);
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 1.6;
      for (let gx = -50; gx <= 50; gx += 20) {
        ctx.beginPath(); ctx.moveTo(x + gx, y - 36); ctx.lineTo(x + gx, y + 36); ctx.stroke();
      }
      // Heliponto, torre e guindaste
      ctx.fillStyle = "#44403c";
      ctx.beginPath(); ctx.arc(x - 26, y - 14, 17, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fde68a";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x - 26, y - 14, 14, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 13px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("H", x - 26, y - 9);
      ctx.strokeStyle = "#b45309";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x + 30, y + 26); ctx.lineTo(x + 38, y - 30);
      ctx.moveTo(x + 44, y + 26); ctx.lineTo(x + 38, y - 30);
      ctx.stroke();
      ctx.strokeStyle = "#92400e";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x + 38, y - 30); ctx.lineTo(x + 62, y - 8); ctx.stroke();
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(x + 4, y + 12, 26, 15);
      ctx.fillStyle = "#2563eb";
      ctx.fillRect(x - 44, y + 14, 26, 15);
    }
    // Cargueiro de cenário com contêineres e rastro de espuma
    for (const { r, y } of this.rows(470)) {
      const seed = r * 7.1 + so;
      if (hash(seed) < 0.45) continue;
      const x = 84 + hash(seed * 1.9) * (GAME_W - 168);
      // Rastro em V
      ctx.strokeStyle = "rgba(240,249,255,0.55)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x - 16, y + 96); ctx.lineTo(x - 52, y + 190);
      ctx.moveTo(x + 16, y + 96); ctx.lineTo(x + 52, y + 190);
      ctx.stroke();
      ctx.fillStyle = "rgba(8,47,86,0.4)";
      ctx.beginPath(); ctx.ellipse(x + 8, y + 8, 34, 104, 0, 0, Math.PI * 2); ctx.fill();
      const hull = ctx.createLinearGradient(x - 27, 0, x + 27, 0);
      hull.addColorStop(0, "#7f1d1d");
      hull.addColorStop(0.5, "#b91c1c");
      hull.addColorStop(1, "#7f1d1d");
      ctx.fillStyle = hull;
      ctx.beginPath();
      ctx.moveTo(x, y - 104);
      ctx.quadraticCurveTo(x + 27, y - 62, x + 25, y + 78);
      ctx.quadraticCurveTo(x, y + 98, x - 25, y + 78);
      ctx.quadraticCurveTo(x - 27, y - 62, x, y - 104);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#57534e";
      ctx.fillRect(x - 21, y - 70, 42, 140);
      const boxColors = ["#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2"];
      for (let rowI = 0; rowI < 6; rowI++) {
        for (let colI = 0; colI < 2; colI++) {
          const cSeed = seed + rowI * 7.7 + colI * 13.3;
          if (hash(cSeed) < 0.14) continue;
          ctx.fillStyle = boxColors[Math.floor(hash(cSeed * 1.7) * boxColors.length)] ?? "#2563eb";
          ctx.fillRect(x - 19 + colI * 20, y - 66 + rowI * 21, 18, 18);
          ctx.strokeStyle = "rgba(0,0,0,0.35)";
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 19 + colI * 20, y - 66 + rowI * 21, 18, 18);
        }
      }
      ctx.fillStyle = "#e7e5e4";
      ctx.fillRect(x - 15, y + 58, 30, 22);
      ctx.fillStyle = "#0ea5e9";
      ctx.fillRect(x - 12, y + 63, 24, 5);
    }
    // Boias sinalizadoras piscando
    for (const { r, y } of this.rows(138)) {
      const seed = r * 11.3 + so;
      const x = 34 + hash(seed) * (GAME_W - 68);
      const yy = y - hash(seed * 1.9) * 90;
      ctx.strokeStyle = "rgba(240,249,255,0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, yy, 11 + Math.sin(this.time * 2.4 + seed) * 2, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#dc2626";
      ctx.beginPath(); ctx.arc(x, yy, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x - 7, yy - 2, 14, 4);
      const blink = Math.floor(this.time * 1.8 + seed) % 2 === 0;
      ctx.fillStyle = blink ? "#fde68a" : "#92400e";
      ctx.beginPath(); ctx.arc(x, yy - 8, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    this.drawCloudShadows(0.12);
  }

  // Deserto detalhado: dunas em camadas, paredes de cânion nas bordas,
  // oásis com palmeiras, estrada sinuosa com caminhões, pirâmides, ruínas
  // com colunas, acampamento com tendas, cactos e pedras.
  private drawDesert(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#e8c06a");
    grad.addColorStop(0.55, "#dfae52");
    grad.addColorStop(1, "#cfa14e");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Manchas de areia
    for (const { r, y } of this.rows(170)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 8.3 + k * 27.1 + so;
        ctx.fillStyle = hash(seed) < 0.5 ? "rgba(255,240,200,0.20)" : "rgba(180,128,52,0.20)";
        ctx.beginPath();
        ctx.ellipse(hash(seed * 1.7) * GAME_W, y - hash(seed * 2.9) * 130, 74, 30, hash(seed) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Dunas com crista iluminada e sombra
    for (const { r, y } of this.rows(74)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 6.1 + k * 19.3 + so;
        const x = hash(seed) * GAME_W;
        const rad = 36 + hash(seed * 1.9) * 34;
        ctx.strokeStyle = "rgba(146,100,32,0.55)";
        ctx.lineWidth = 3.4;
        ctx.beginPath(); ctx.arc(x, y, rad, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
        ctx.strokeStyle = "rgba(255,240,200,0.7)";
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(x, y - 4.4, rad, Math.PI * 1.14, Math.PI * 1.86); ctx.stroke();
      }
    }
    // Estrada sinuosa pelo meio do deserto
    const roadX = (y: number) => GAME_W / 2 + Math.sin((y + this.scroll) * 0.0085) * 52;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#8a7350";
    ctx.lineWidth = 52;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 26) {
      if (y === -30) ctx.moveTo(roadX(y), y);
      else ctx.lineTo(roadX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#6b5a43";
    ctx.lineWidth = 44;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 26) {
      if (y === -30) ctx.moveTo(roadX(y), y);
      else ctx.lineTo(roadX(y), y);
    }
    ctx.stroke();
    // Faixa central tracejada acompanhando a curva
    ctx.fillStyle = "#fde68a";
    for (const { y } of this.rows(46)) {
      ctx.save();
      ctx.translate(roadX(y - 22), y - 22);
      ctx.rotate(Math.cos((y - 22 + this.scroll) * 0.0085) * 0.44);
      ctx.fillRect(-2, -11, 4, 22);
      ctx.restore();
    }
    // Caminhões e carros na estrada
    const truckColors = ["#b45309", "#475569", "#166534", "#991b1b"];
    for (const { r, y } of this.rows(216)) {
      const seed = r * 9.1 + so;
      if (hash(seed) < 0.3) continue;
      const yy = y - hash(seed * 1.7) * 120;
      const lane = hash(seed * 2.3) < 0.5 ? -11 : 11;
      this.drawCar(roadX(yy) + lane, yy, lane < 0 ? Math.PI : 0,
        truckColors[Math.floor(hash(seed * 3.1) * truckColors.length)] ?? "#b45309", 1.3);
    }
    // Paredes de cânion nas duas bordas, com estratos de rocha
    for (const side of [-1, 1]) {
      for (const { r, y } of this.rows(92)) {
        const seed = r * 5.3 + side * 17.7 + so;
        const w = 30 + hash(seed) * 30;
        const x0 = side < 0 ? -16 : GAME_W + 16 - w;
        const rock = ctx.createLinearGradient(x0, 0, x0 + w, 0);
        rock.addColorStop(0, side < 0 ? "#9a5b33" : "#7c4525");
        rock.addColorStop(0.6, "#b06c3c");
        rock.addColorStop(1, side < 0 ? "#7c4525" : "#9a5b33");
        ctx.fillStyle = rock;
        ctx.beginPath();
        ctx.moveTo(x0, y - 92);
        ctx.lineTo(x0 + w * (0.7 + hash(seed * 1.9) * 0.5), y - 70);
        ctx.lineTo(x0 + w * (0.55 + hash(seed * 2.7) * 0.5), y - 34);
        ctx.lineTo(x0 + w * (0.75 + hash(seed * 3.9) * 0.45), y);
        ctx.lineTo(x0, y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(70,38,18,0.5)";
        ctx.lineWidth = 2;
        for (let sLine = 1; sLine < 4; sLine++) {
          ctx.beginPath();
          ctx.moveTo(x0, y - sLine * 23);
          ctx.lineTo(x0 + w * 0.92, y - sLine * 23 + (hash(seed + sLine) - 0.5) * 9);
          ctx.stroke();
        }
        ctx.fillStyle = "rgba(255,226,180,0.35)";
        ctx.fillRect(side < 0 ? x0 + w - 4 : x0, y - 92, 4, 92);
      }
    }
    // Oásis com lago e palmeiras
    for (const { r, y } of this.rows(400)) {
      const seed = r * 6.7 + so;
      if (hash(seed) < 0.38) continue;
      const x = hash(seed * 1.7) < 0.5 ? 96 + hash(seed * 2.3) * 40 : GAME_W - 96 - hash(seed * 2.3) * 40;
      ctx.fillStyle = "#2f7a3d";
      ctx.beginPath(); ctx.ellipse(x, y, 62, 42, 0.2, 0, Math.PI * 2); ctx.fill();
      const water = ctx.createRadialGradient(x - 10, y - 8, 4, x, y, 46);
      water.addColorStop(0, "#7dd3fc");
      water.addColorStop(1, "#0369a1");
      ctx.fillStyle = water;
      ctx.beginPath(); ctx.ellipse(x, y, 44, 29, 0.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(224,242,254,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(x, y, 30, 18, 0.2, Math.PI * 1.1, Math.PI * 1.75); ctx.stroke();
      for (let t = 0; t < 5; t++) {
        const ang = (t / 5) * Math.PI * 2 + hash(seed + t) * 0.6;
        this.drawPalm(x + Math.cos(ang) * 52, y + Math.sin(ang) * 36, 12 + hash(seed + t * 2) * 4, seed + t * 5.1);
      }
    }
    // Pirâmides
    for (const { r, y } of this.rows(440)) {
      const seed = r * 5.9 + so;
      if (hash(seed) < 0.42) continue;
      const x = 92 + hash(seed * 1.7) * (GAME_W - 184);
      ctx.fillStyle = "rgba(90,58,20,0.35)";
      ctx.beginPath();
      ctx.moveTo(x - 54, y + 14); ctx.lineTo(x + 72, y + 14); ctx.lineTo(x + 8, y - 46);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#e2bc72";
      ctx.beginPath();
      ctx.moveTo(x - 62, y + 36); ctx.lineTo(x, y - 46); ctx.lineTo(x, y + 36);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#b98d45";
      ctx.beginPath();
      ctx.moveTo(x + 62, y + 36); ctx.lineTo(x, y - 46); ctx.lineTo(x, y + 36);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(120,84,32,0.45)";
      ctx.lineWidth = 1.4;
      for (let sLine = 1; sLine < 5; sLine++) {
        const t = sLine / 5;
        ctx.beginPath();
        ctx.moveTo(x - 62 + 62 * t, y + 36 - 82 * t);
        ctx.lineTo(x + 62 - 62 * t, y + 36 - 82 * t);
        ctx.stroke();
      }
    }
    // Ruínas com colunas caídas
    for (const { r, y } of this.rows(286)) {
      const seed = r * 7.7 + so;
      if (hash(seed) < 0.45) continue;
      const x = hash(seed * 1.9) < 0.5 ? 84 : GAME_W - 84;
      ctx.fillStyle = "rgba(120,90,50,0.4)";
      ctx.beginPath(); ctx.ellipse(x, y, 52, 34, 0.15, 0, Math.PI * 2); ctx.fill();
      for (let c = 0; c < 4; c++) {
        const cx = x - 36 + c * 24;
        const broken = hash(seed + c * 3.3) < 0.4;
        ctx.fillStyle = "#d8c49a";
        ctx.beginPath(); ctx.arc(cx, y - 16, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#c3ab7c";
        ctx.beginPath(); ctx.arc(cx, y - 16, 5, 0, Math.PI * 2); ctx.fill();
        if (!broken) {
          ctx.fillStyle = "#e6d3a8";
          ctx.fillRect(cx - 7, y - 8, 14, 34);
          ctx.fillStyle = "rgba(120,90,50,0.5)";
          ctx.fillRect(cx + 2, y - 8, 5, 34);
        }
      }
      ctx.fillStyle = "#d8c49a";
      ctx.fillRect(x - 44, y + 28, 88, 10);
    }
    // Acampamento: tendas, caixas e antena
    for (const { r, y } of this.rows(330)) {
      const seed = r * 8.1 + so;
      if (hash(seed) < 0.5) continue;
      const x = hash(seed * 1.7) < 0.5 ? 92 : GAME_W - 92;
      for (let t = 0; t < 3; t++) {
        const tx = x + (t - 1) * 34;
        const ty = y + (hash(seed + t * 7.1) - 0.5) * 30;
        ctx.fillStyle = "rgba(90,58,20,0.35)";
        ctx.beginPath();
        ctx.moveTo(tx - 15, ty + 13); ctx.lineTo(tx + 19, ty + 13); ctx.lineTo(tx + 2, ty - 12);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = t === 1 ? "#4d5b3a" : "#6b7a4a";
        ctx.beginPath();
        ctx.moveTo(tx - 16, ty + 12); ctx.lineTo(tx, ty - 15); ctx.lineTo(tx + 16, ty + 12);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#2c3620";
        ctx.beginPath();
        ctx.moveTo(tx - 5, ty + 12); ctx.lineTo(tx, ty - 2); ctx.lineTo(tx + 5, ty + 12);
        ctx.closePath(); ctx.fill();
      }
      this.drawCrate(x - 8, y + 24, 15, "#8a6a4a");
      this.drawCrate(x + 10, y + 26, 12, "#75603f");
    }
    // Cactos, arbustos secos e pedras
    for (const { r, y } of this.rows(84)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 11.7 + k * 29.1 + so;
        const x = 44 + hash(seed) * (GAME_W - 88);
        const yy = y - hash(seed * 1.9) * 62;
        const kind = hash(seed * 2.7);
        if (kind < 0.42) {
          ctx.fillStyle = "rgba(90,58,20,0.3)";
          ctx.beginPath(); ctx.ellipse(x + 5, yy + 12, 12, 5, 0.3, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#2e7d46";
          ctx.beginPath(); ctx.roundRect(x - 3.4, yy - 14, 7.4, 26, 3.4); ctx.fill();
          ctx.beginPath(); ctx.roundRect(x - 11.4, yy - 7, 6, 12, 3); ctx.fill();
          ctx.beginPath(); ctx.roundRect(x + 6, yy - 11, 6, 14, 3); ctx.fill();
          ctx.fillStyle = "#f9a8d4";
          ctx.beginPath(); ctx.arc(x, yy - 15, 2.6, 0, Math.PI * 2); ctx.fill();
        } else if (kind < 0.72) {
          ctx.strokeStyle = "#a98a4f";
          ctx.lineWidth = 1.8;
          for (let b = 0; b < 6; b++) {
            const ang = -Math.PI / 2 + (b - 2.5) * 0.42;
            ctx.beginPath();
            ctx.moveTo(x, yy + 6);
            ctx.lineTo(x + Math.cos(ang) * 13, yy + 6 + Math.sin(ang) * 13);
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = "#9a7b52";
          ctx.beginPath(); ctx.ellipse(x, yy, 11, 7, 0.4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#b8935f";
          ctx.beginPath(); ctx.ellipse(x - 3, yy - 2, 7, 4.5, 0.4, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    this.drawCloudShadows(0.1);
  }

  // Floresta e rio: copa densa de árvores, rio sinuoso com corredeiras,
  // pontes de madeira, clareiras com cabana e fogueira, cachoeira e troncos.
  private drawForest(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#27632f");
    grad.addColorStop(0.55, "#1d5228");
    grad.addColorStop(1, "#173f20");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Manchas de mata em tons diferentes
    for (const { r, y } of this.rows(150)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 7.9 + k * 23.7 + so;
        ctx.fillStyle = hash(seed) < 0.5 ? "rgba(74,160,74,0.20)" : "rgba(10,46,20,0.28)";
        ctx.beginPath();
        ctx.ellipse(hash(seed * 1.7) * GAME_W, y - hash(seed * 2.9) * 120, 78, 40, hash(seed) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Rio sinuoso pelo meio
    const riverX = (y: number) => GAME_W / 2 + Math.sin((y + this.scroll) * 0.0092) * 58;
    const riverHalf = 47;
    ctx.lineCap = "round";
    // Margens de areia e grama clara
    ctx.strokeStyle = "#8fae5f";
    ctx.lineWidth = riverHalf * 2 + 22;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(riverX(y), y);
      else ctx.lineTo(riverX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#c9b380";
    ctx.lineWidth = riverHalf * 2 + 9;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(riverX(y), y);
      else ctx.lineTo(riverX(y), y);
    }
    ctx.stroke();
    const water = ctx.createLinearGradient(GAME_W / 2 - 90, 0, GAME_W / 2 + 90, 0);
    water.addColorStop(0, "#0e7490");
    water.addColorStop(0.5, "#0891b2");
    water.addColorStop(1, "#155e75");
    ctx.strokeStyle = water;
    ctx.lineWidth = riverHalf * 2;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(riverX(y), y);
      else ctx.lineTo(riverX(y), y);
    }
    ctx.stroke();
    // Corredeiras: espuma e reflexos seguindo a curva
    for (const { r, y } of this.rows(56)) {
      const seed = r * 9.7 + so;
      const yy = y - 26;
      const x = riverX(yy) + (hash(seed) * 2 - 1) * 30;
      ctx.strokeStyle = `rgba(224,242,254,${0.4 + hash(seed * 1.9) * 0.35})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(x, yy, 11 + hash(seed * 2.7) * 12, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      if (hash(seed * 3.9) < 0.4) {
        // Pedra no meio do rio com espuma ao redor
        const px = riverX(yy) + (hash(seed * 4.7) * 2 - 1) * 26;
        ctx.strokeStyle = "rgba(240,249,255,0.8)";
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.ellipse(px, yy + 8, 15, 8, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#6b7280";
        ctx.beginPath(); ctx.ellipse(px, yy, 11, 7.4, 0.3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#9ca3af";
        ctx.beginPath(); ctx.ellipse(px - 3, yy - 2, 6.4, 4, 0.3, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Troncos boiando
    for (const { r, y } of this.rows(240)) {
      const seed = r * 12.3 + so;
      if (hash(seed) < 0.4) continue;
      const yy = y - hash(seed * 1.7) * 140;
      const x = riverX(yy) + (hash(seed * 2.3) * 2 - 1) * 24;
      ctx.save();
      ctx.translate(x, yy);
      ctx.rotate((hash(seed * 3.1) - 0.5) * 0.9);
      ctx.fillStyle = "#6b4a2f";
      ctx.beginPath(); ctx.roundRect(-5, -24, 10, 48, 5); ctx.fill();
      ctx.fillStyle = "#c9a876";
      ctx.beginPath(); ctx.ellipse(0, -24, 5, 3.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(0, 24, 5, 3.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(60,38,20,0.6)";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-1.6, -20); ctx.lineTo(-1.6, 20); ctx.stroke();
      ctx.restore();
    }
    // Copa das árvores dos dois lados do rio
    for (const { r, y } of this.rows(54)) {
      for (let k = 0; k < 7; k++) {
        const seed = r * 13.1 + k * 17.9 + so;
        const yy = y - hash(seed * 1.9) * 44;
        const x = 16 + hash(seed) * (GAME_W - 32);
        if (Math.abs(x - riverX(yy)) < riverHalf + 16) continue;
        if (hash(seed * 2.7) < 0.24) this.drawPine(x, yy, 13 + hash(seed * 3.3) * 6, false);
        else this.drawTree(x, yy, 12 + hash(seed * 3.3) * 7, seed);
      }
    }
    // Pontes de madeira sobre o rio
    for (const { r, y } of this.rows(330)) {
      const seed = r * 6.1 + so;
      if (hash(seed) < 0.3) continue;
      const cx = riverX(y);
      ctx.fillStyle = "rgba(8,40,50,0.4)";
      ctx.fillRect(cx - riverHalf - 26, y + 6, (riverHalf + 26) * 2, 10);
      ctx.fillStyle = "#8a6a4a";
      ctx.fillRect(cx - riverHalf - 30, y - 15, (riverHalf + 30) * 2, 30);
      ctx.strokeStyle = "rgba(70,48,26,0.65)";
      ctx.lineWidth = 1.6;
      for (let px = cx - riverHalf - 30; px < cx + riverHalf + 30; px += 13) {
        ctx.beginPath(); ctx.moveTo(px, y - 15); ctx.lineTo(px, y + 15); ctx.stroke();
      }
      ctx.fillStyle = "#6b4a2f";
      ctx.fillRect(cx - riverHalf - 30, y - 19, (riverHalf + 30) * 2, 5);
      ctx.fillRect(cx - riverHalf - 30, y + 14, (riverHalf + 30) * 2, 5);
      ctx.fillStyle = "#54381f";
      for (let px = cx - riverHalf - 24; px < cx + riverHalf + 26; px += 26) {
        ctx.fillRect(px, y - 21, 4.4, 9);
        ctx.fillRect(px, y + 12, 4.4, 9);
      }
    }
    // Clareiras com cabana, fogueira e pilha de lenha
    for (const { r, y } of this.rows(380)) {
      const seed = r * 7.3 + so;
      if (hash(seed) < 0.42) continue;
      const x = hash(seed * 1.7) < 0.5 ? 74 : GAME_W - 74;
      ctx.fillStyle = "#7fa653";
      ctx.beginPath(); ctx.ellipse(x, y, 56, 44, 0.15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#a98a5f";
      ctx.beginPath(); ctx.ellipse(x, y + 16, 34, 18, 0.15, 0, Math.PI * 2); ctx.fill();
      // Cabana de troncos
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.fillRect(x - 24, y - 22, 52, 40);
      ctx.fillStyle = "#7a5636";
      ctx.fillRect(x - 27, y - 26, 52, 40);
      ctx.strokeStyle = "rgba(50,32,16,0.55)";
      ctx.lineWidth = 1.6;
      for (let ly = y - 19; ly < y + 12; ly += 7) {
        ctx.beginPath(); ctx.moveTo(x - 27, ly); ctx.lineTo(x + 25, ly); ctx.stroke();
      }
      ctx.fillStyle = "#4a3320";
      ctx.beginPath();
      ctx.moveTo(x - 32, y - 24); ctx.lineTo(x - 1, y - 44); ctx.lineTo(x + 30, y - 24);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#2c1e10";
      ctx.fillRect(x - 6, y - 8, 12, 22);
      ctx.fillStyle = "#fde68a";
      ctx.fillRect(x + 10, y - 14, 9, 9);
      // Fogueira com fumaça subindo
      const fx = x + 30;
      const fy = y + 24;
      ctx.fillStyle = "#57534e";
      for (let sIdx = 0; sIdx < 6; sIdx++) {
        const ang = (sIdx / 6) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(fx + Math.cos(ang) * 9, fy + Math.sin(ang) * 6, 3.4, 0, Math.PI * 2); ctx.fill();
      }
      const flick = 0.8 + Math.sin(this.time * 9 + seed) * 0.25;
      ctx.fillStyle = "#f97316";
      ctx.beginPath(); ctx.ellipse(fx, fy - 2, 5.4 * flick, 8 * flick, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath(); ctx.ellipse(fx, fy - 1, 2.8 * flick, 4.6 * flick, 0, 0, Math.PI * 2); ctx.fill();
      for (let sIdx = 0; sIdx < 3; sIdx++) {
        const t = (this.time * 0.24 + sIdx / 3 + hash(seed + sIdx)) % 1;
        ctx.fillStyle = `rgba(226,232,240,${0.34 * (1 - t)})`;
        ctx.beginPath();
        ctx.arc(fx + t * 16, fy - 12 - t * 42, 4 + t * 9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Cachoeira caindo de um penhasco para o rio
    for (const { r, y } of this.rows(560)) {
      const seed = r * 9.3 + so;
      if (hash(seed) < 0.45) continue;
      const side = hash(seed * 1.7) < 0.5 ? -1 : 1;
      const cx = riverX(y) + side * (riverHalf + 34);
      ctx.fillStyle = "#5b6672";
      ctx.beginPath();
      ctx.moveTo(cx - 40, y + 52); ctx.lineTo(cx - 26, y - 58); ctx.lineTo(cx + 30, y - 66); ctx.lineTo(cx + 42, y + 52);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#77828f";
      ctx.beginPath();
      ctx.moveTo(cx - 26, y - 58); ctx.lineTo(cx + 30, y - 66); ctx.lineTo(cx + 16, y - 30); ctx.lineTo(cx - 14, y - 26);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#2f7a3d";
      ctx.beginPath(); ctx.ellipse(cx, y - 62, 34, 12, 0.06, 0, Math.PI * 2); ctx.fill();
      const falls = ctx.createLinearGradient(0, y - 58, 0, y + 52);
      falls.addColorStop(0, "rgba(224,242,254,0.95)");
      falls.addColorStop(1, "rgba(125,211,252,0.75)");
      ctx.fillStyle = falls;
      ctx.fillRect(cx - 11, y - 58, 22, 110);
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = 2;
      for (let fx = -7; fx <= 7; fx += 7) {
        ctx.beginPath();
        ctx.moveTo(cx + fx, y - 54);
        ctx.lineTo(cx + fx + Math.sin(this.time * 6 + fx) * 2, y + 48);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(240,249,255,0.85)";
      ctx.beginPath(); ctx.ellipse(cx, y + 56, 30, 11, 0, 0, Math.PI * 2); ctx.fill();
    }
    this.drawCloudShadows(0.13);
  }

  // Base militar detalhada: pátio de concreto, pista central com luzes,
  // hangares, radar girando, tanques de combustível, caixas e barris,
  // caças estacionados, torre de vigia e marcações no chão.
  private drawBase(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#4b5a42");
    grad.addColorStop(1, "#39462f");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Camuflagem do terreno
    for (const { r, y } of this.rows(140)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 8.7 + k * 21.9 + so;
        ctx.fillStyle = hash(seed) < 0.5 ? "rgba(90,110,70,0.35)" : "rgba(52,66,42,0.4)";
        ctx.beginPath();
        ctx.ellipse(hash(seed * 1.7) * GAME_W, y - hash(seed * 2.9) * 110, 66, 32, hash(seed) * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Placas de concreto do pátio
    ctx.strokeStyle = "rgba(0,0,0,0.22)";
    ctx.lineWidth = 2;
    const cell = 84;
    for (const { y } of this.rows(cell)) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(GAME_W, y); ctx.stroke();
    }
    for (let x = 0; x <= GAME_W; x += cell) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, GAME_H); ctx.stroke();
    }
    // Hangares nas laterais
    for (const { r, y } of this.rows(168)) {
      for (let k = 0; k < 2; k++) {
        const seed = r * 7.9 + k * 31.7 + so;
        const x = k === 0 ? 14 + hash(seed) * 26 : GAME_W - 106 - hash(seed) * 26;
        if (hash(seed * 1.9) < 0.22) continue;
        ctx.fillStyle = "rgba(0,0,0,0.32)";
        ctx.fillRect(x + 5, y - 122, 94, 108);
        const hangar = ctx.createLinearGradient(x, 0, x + 92, 0);
        hangar.addColorStop(0, "#5b6b52");
        hangar.addColorStop(0.5, "#84966f");
        hangar.addColorStop(1, "#4c5a44");
        ctx.fillStyle = hangar;
        ctx.beginPath(); ctx.roundRect(x, y - 128, 92, 108, 16); ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.4)";
        ctx.lineWidth = 1.6;
        for (let s = 1; s < 5; s++) {
          ctx.beginPath();
          ctx.moveTo(x + s * 18.4, y - 126);
          ctx.lineTo(x + s * 18.4, y - 22);
          ctx.stroke();
        }
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.beginPath(); ctx.roundRect(x + 3, y - 125, 86, 102, 14); ctx.stroke();
        // Porta do hangar com número
        ctx.fillStyle = "#2c3628";
        ctx.fillRect(x + 24, y - 56, 44, 34);
        ctx.strokeStyle = "rgba(248,250,252,0.35)";
        for (let s = 1; s < 4; s++) {
          ctx.beginPath(); ctx.moveTo(x + 24, y - 56 + s * 8.5); ctx.lineTo(x + 68, y - 56 + s * 8.5); ctx.stroke();
        }
        ctx.fillStyle = "rgba(248,250,252,0.85)";
        ctx.font = "800 15px 'Rajdhani', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(1 + Math.floor(hash(seed * 2.7) * 9)), x + 46, y - 64);
      }
    }
    // Radar girando, tanques de combustível e torre de vigia
    for (const { r, y } of this.rows(420)) {
      const seed = r * 9.7 + so;
      const side = hash(seed) < 0.5 ? 0 : 1;
      const x = side === 0 ? 62 : GAME_W - 62;
      if (hash(seed * 1.7) < 0.75) {
        ctx.fillStyle = "#6b7280";
        ctx.beginPath(); ctx.arc(x, y, 30, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#4b5563";
        ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(74,222,128,0.55)";
        ctx.lineWidth = 1.4;
        for (const rad of [8, 16, 23]) {
          ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
        }
        const sweep = this.time * 1.7 + seed;
        const sweepGrad = ctx.createConicGradient?.(sweep, x, y);
        if (sweepGrad) {
          sweepGrad.addColorStop(0, "rgba(74,222,128,0.55)");
          sweepGrad.addColorStop(0.16, "rgba(74,222,128,0)");
          sweepGrad.addColorStop(1, "rgba(74,222,128,0)");
          ctx.fillStyle = sweepGrad;
          ctx.beginPath(); ctx.arc(x, y, 23, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = "#d1d5db";
        ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#374151";
        ctx.fillRect(x - 5, y + 26, 10, 14);
      }
      // Tanques de combustível do outro lado
      const tx = side === 0 ? GAME_W - 62 : 62;
      for (let t = 0; t < 2; t++) {
        const ty = y - 24 + t * 52;
        ctx.fillStyle = "rgba(0,0,0,0.3)";
        ctx.beginPath(); ctx.ellipse(tx + 4, ty + 5, 27, 24, 0, 0, Math.PI * 2); ctx.fill();
        const tank = ctx.createRadialGradient(tx - 8, ty - 8, 4, tx, ty, 27);
        tank.addColorStop(0, "#cbd5e1");
        tank.addColorStop(0.7, "#8fa3b8");
        tank.addColorStop(1, "#5b6b7d");
        ctx.fillStyle = tank;
        ctx.beginPath(); ctx.arc(tx, ty, 25, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(15,23,42,0.45)";
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(tx, ty, 25, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(tx, ty, 15, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#dc2626";
        ctx.fillRect(tx - 25, ty - 3, 50, 6);
        ctx.fillStyle = "#ffffff";
        ctx.font = "800 9px 'Rajdhani', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("FUEL", tx, ty + 3.4);
      }
    }
    // Caixas, barris e caças estacionados no pátio
    for (const { r, y } of this.rows(210)) {
      const seed = r * 11.1 + so;
      for (let k = 0; k < 2; k++) {
        const x = k === 0 ? 34 + hash(seed + k * 7) * 60 : GAME_W - 94 + hash(seed + k * 7) * 60;
        const yy = y - hash(seed * 1.9 + k) * 130;
        if (hash(seed * 2.3 + k) < 0.45) {
          this.drawCrate(x, yy, 19, "#6b7a4a");
          this.drawCrate(x + 15, yy + 13, 15, "#5b6b42");
          this.drawCrate(x + 3, yy - 13, 13, "#7c8c5a");
        } else {
          for (let b = 0; b < 3; b++) {
            const bx = x + b * 17;
            ctx.fillStyle = b === 1 ? "#b45309" : "#4d5b3a";
            ctx.beginPath(); ctx.arc(bx, yy, 8, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = "rgba(0,0,0,0.45)";
            ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.arc(bx, yy, 5.4, 0, Math.PI * 2); ctx.stroke();
          }
        }
      }
      if (hash(seed * 3.7) < 0.55) {
        const px = hash(seed * 4.3) < 0.5 ? 66 : GAME_W - 66;
        const py = y - 60 - hash(seed * 5.1) * 60;
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.beginPath(); ctx.ellipse(px + 5, py + 8, 34, 30, 0, 0, Math.PI * 2); ctx.fill();
        this.jetBody(px, py, 0.92, true,
          { wing: "#6b7a8d", wingDark: "#475569", fusA: "#e2e8f0", fusB: "#94a3b8", accent: "#dc2626" }, 0);
      }
    }
    // Pista central com marcações e luzes
    ctx.fillStyle = "#33383d";
    ctx.fillRect(GAME_W / 2 - 46, -16, 92, GAME_H + 32);
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    for (const { y } of this.rows(120)) ctx.fillRect(GAME_W / 2 - 46, y, 92, 3);
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(GAME_W / 2 - 46, -16, 4, GAME_H + 32);
    ctx.fillRect(GAME_W / 2 + 42, -16, 4, GAME_H + 32);
    ctx.fillStyle = "#fbbf24";
    ctx.fillRect(GAME_W / 2 - 52, -16, 2.4, GAME_H + 32);
    ctx.fillRect(GAME_W / 2 + 50, -16, 2.4, GAME_H + 32);
    const off = this.scroll % 64;
    ctx.fillStyle = "#f8fafc";
    for (let y = -64 + off; y < GAME_H + 64; y += 64) {
      ctx.fillRect(GAME_W / 2 - 4, y, 8, 36);
    }
    // Números da pista pintados no asfalto
    for (const { r, y } of this.rows(360)) {
      ctx.save();
      ctx.translate(GAME_W / 2, y - 120);
      ctx.rotate(Math.PI);
      ctx.fillStyle = "rgba(248,250,252,0.8)";
      ctx.font = "800 30px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(String(9 + Math.floor(hash(r * 3.3 + so) * 27)).padStart(2, "0"), 0, 10);
      ctx.restore();
    }
    const blink = Math.floor(this.time * 2.4) % 2 === 0;
    for (let y = -30 + (this.scroll % 58); y < GAME_H + 30; y += 58) {
      ctx.fillStyle = blink ? "rgba(251,191,36,0.35)" : "rgba(251,191,36,0.08)";
      ctx.beginPath(); ctx.arc(GAME_W / 2 - 58, y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(GAME_W / 2 + 58, y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = blink ? "#fbbf24" : "#92400e";
      ctx.beginPath(); ctx.arc(GAME_W / 2 - 58, y, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(GAME_W / 2 + 58, y, 4, 0, Math.PI * 2); ctx.fill();
    }
    this.drawCloudShadows(0.11);
  }

  // Montanhas de neve: campos brancos com brilho, pinheiros nevados, lago
  // congelado com rachaduras, cabanas com fumaça, estrada com marcas de
  // pneu e picos rochosos nas bordas.
  private drawSnow(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#f1f5f9");
    grad.addColorStop(0.55, "#e2e8f0");
    grad.addColorStop(1, "#cbd5e1");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Dunas de neve e sombras azuladas
    for (const { r, y } of this.rows(120)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 8.9 + k * 25.3 + so;
        ctx.fillStyle = hash(seed) < 0.5 ? "rgba(255,255,255,0.65)" : "rgba(148,184,220,0.28)";
        ctx.beginPath();
        ctx.ellipse(hash(seed * 1.7) * GAME_W, y - hash(seed * 2.9) * 90, 76, 28, hash(seed) * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Brilhos na neve
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    for (const { r, y } of this.rows(44)) {
      for (let k = 0; k < 6; k++) {
        const seed = r * 13.7 + k * 19.1 + so;
        if (Math.sin(this.time * 2.6 + seed * 9) < 0.35) continue;
        ctx.beginPath();
        ctx.arc(hash(seed) * GAME_W, y - hash(seed * 1.9) * 38, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Estrada sinuosa com marcas de pneu na neve
    const roadX = (y: number) => GAME_W / 2 + Math.sin((y + this.scroll) * 0.0078 + 1.4) * 56;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#aebfd2";
    ctx.lineWidth = 54;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 26) {
      if (y === -30) ctx.moveTo(roadX(y), y);
      else ctx.lineTo(roadX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#8fa5bd";
    ctx.lineWidth = 45;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 26) {
      if (y === -30) ctx.moveTo(roadX(y), y);
      else ctx.lineTo(roadX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(71,95,120,0.65)";
    ctx.lineWidth = 5;
    for (const laneOff of [-12, 12]) {
      ctx.beginPath();
      for (let y = -30; y <= GAME_H + 30; y += 26) {
        if (y === -30) ctx.moveTo(roadX(y) + laneOff, y);
        else ctx.lineTo(roadX(y) + laneOff, y);
      }
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(248,250,252,0.9)";
    for (const { y } of this.rows(48)) {
      ctx.save();
      ctx.translate(roadX(y - 24), y - 24);
      ctx.rotate(Math.cos((y - 24 + this.scroll) * 0.0078 + 1.4) * 0.44);
      ctx.fillRect(-2, -11, 4, 22);
      ctx.restore();
    }
    // Veículos na estrada nevada
    const carColors = ["#dc2626", "#2563eb", "#f59e0b", "#475569"];
    for (const { r, y } of this.rows(250)) {
      const seed = r * 9.9 + so;
      if (hash(seed) < 0.35) continue;
      const yy = y - hash(seed * 1.7) * 130;
      const lane = hash(seed * 2.3) < 0.5 ? -12 : 12;
      this.drawCar(roadX(yy) + lane, yy, lane < 0 ? Math.PI : 0,
        carColors[Math.floor(hash(seed * 3.1) * carColors.length)] ?? "#dc2626", 1.12);
    }
    // Picos rochosos nevados nas bordas
    for (const side of [-1, 1]) {
      for (const { r, y } of this.rows(300)) {
        const seed = r * 6.3 + side * 21.7 + so;
        if (hash(seed) < 0.24) continue;
        const cx = side < 0 ? 6 + hash(seed * 1.7) * 30 : GAME_W - 6 - hash(seed * 1.7) * 30;
        const w = 104 + hash(seed * 2.3) * 44;
        const h = 168 + hash(seed * 3.1) * 60;
        ctx.fillStyle = "rgba(100,130,165,0.4)";
        ctx.beginPath();
        ctx.moveTo(cx - w / 2 + 10, y + 12); ctx.lineTo(cx + 12, y - h + 12); ctx.lineTo(cx + w / 2 + 12, y + 12);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#7d8ea3";
        ctx.beginPath();
        ctx.moveTo(cx - w / 2, y); ctx.lineTo(cx, y - h); ctx.lineTo(cx, y);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#5b6b7d";
        ctx.beginPath();
        ctx.moveTo(cx + w / 2, y); ctx.lineTo(cx, y - h); ctx.lineTo(cx, y);
        ctx.closePath(); ctx.fill();
        // Capa de neve no topo
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.moveTo(cx - w * 0.19, y - h * 0.62);
        ctx.lineTo(cx, y - h);
        ctx.lineTo(cx + w * 0.19, y - h * 0.62);
        ctx.lineTo(cx + w * 0.07, y - h * 0.7);
        ctx.lineTo(cx, y - h * 0.58);
        ctx.lineTo(cx - w * 0.08, y - h * 0.72);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = "rgba(51,65,85,0.4)";
        ctx.lineWidth = 1.6;
        for (let sLine = 1; sLine < 4; sLine++) {
          const t = sLine / 4;
          ctx.beginPath();
          ctx.moveTo(cx - (w / 2) * (1 - t), y - h * t);
          ctx.lineTo(cx + (w / 2) * (1 - t) * 0.7, y - h * t + 8);
          ctx.stroke();
        }
      }
    }
    // Lago congelado com rachaduras
    for (const { r, y } of this.rows(420)) {
      const seed = r * 7.7 + so;
      if (hash(seed) < 0.4) continue;
      const x = hash(seed * 1.7) < 0.5 ? 96 : GAME_W - 96;
      const ice = ctx.createRadialGradient(x - 14, y - 12, 6, x, y, 74);
      ice.addColorStop(0, "#e0f2fe");
      ice.addColorStop(0.7, "#bae6fd");
      ice.addColorStop(1, "#7dd3fc");
      ctx.fillStyle = ice;
      ctx.beginPath(); ctx.ellipse(x, y, 72, 48, 0.18, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(x, y, 72, 48, 0.18, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(56,130,180,0.65)";
      ctx.lineWidth = 1.6;
      for (let c = 0; c < 6; c++) {
        const ang = hash(seed + c * 7.3) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * 34, y + Math.sin(ang) * 22);
        ctx.lineTo(x + Math.cos(ang + 0.5) * 58, y + Math.sin(ang + 0.5) * 38);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath(); ctx.ellipse(x - 22, y - 14, 26, 10, 0.3, 0, Math.PI * 2); ctx.fill();
    }
    // Cabanas com telhado nevado e fumaça
    for (const { r, y } of this.rows(350)) {
      const seed = r * 8.3 + so;
      if (hash(seed) < 0.45) continue;
      const x = hash(seed * 1.7) < 0.5 ? 82 : GAME_W - 82;
      ctx.fillStyle = "rgba(100,130,165,0.4)";
      ctx.fillRect(x - 26, y - 18, 56, 42);
      ctx.fillStyle = "#7a5636";
      ctx.fillRect(x - 29, y - 22, 56, 42);
      ctx.strokeStyle = "rgba(50,32,16,0.5)";
      ctx.lineWidth = 1.6;
      for (let ly = y - 15; ly < y + 18; ly += 7) {
        ctx.beginPath(); ctx.moveTo(x - 29, ly); ctx.lineTo(x + 27, ly); ctx.stroke();
      }
      ctx.fillStyle = "#f8fafc";
      ctx.beginPath();
      ctx.moveTo(x - 34, y - 20); ctx.lineTo(x - 1, y - 44); ctx.lineTo(x + 32, y - 20);
      ctx.lineTo(x + 24, y - 20); ctx.lineTo(x - 1, y - 36); ctx.lineTo(x - 26, y - 20);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.fillRect(x - 18, y - 8, 10, 10);
      ctx.fillRect(x + 9, y - 8, 10, 10);
      ctx.fillStyle = "#2c1e10";
      ctx.fillRect(x - 5, y - 2, 11, 22);
      // Chaminé e fumaça
      ctx.fillStyle = "#8a5a44";
      ctx.fillRect(x + 14, y - 42, 9, 16);
      for (let sIdx = 0; sIdx < 3; sIdx++) {
        const t = (this.time * 0.2 + sIdx / 3 + hash(seed + sIdx)) % 1;
        ctx.fillStyle = `rgba(248,250,252,${0.55 * (1 - t)})`;
        ctx.beginPath();
        ctx.arc(x + 18 + t * 18, y - 48 - t * 40, 4.4 + t * 9, 0, Math.PI * 2);
        ctx.fill();
      }
      // Pilha de lenha
      for (let log = 0; log < 4; log++) {
        ctx.fillStyle = "#6b4a2f";
        ctx.beginPath(); ctx.arc(x - 38, y + 8 + log * 7, 4.6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#c9a876";
        ctx.beginPath(); ctx.arc(x - 38, y + 8 + log * 7, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Pinheiros nevados espalhados (longe da estrada)
    for (const { r, y } of this.rows(62)) {
      for (let k = 0; k < 6; k++) {
        const seed = r * 14.3 + k * 17.3 + so;
        const yy = y - hash(seed * 1.9) * 50;
        const x = 18 + hash(seed) * (GAME_W - 36);
        if (Math.abs(x - roadX(yy)) < 48) continue;
        this.drawPine(x, yy, 12 + hash(seed * 2.7) * 7, true);
      }
    }
    this.drawCloudShadows(0.09);
  }

  // Porto industrial: cais de concreto, pilhas de contêineres coloridos,
  // guindastes, galpões, canal de água com navio atracado, farol e boias.
  private drawPort(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    // Canal de água à direita
    const water = ctx.createLinearGradient(GAME_W - 118, 0, GAME_W, 0);
    water.addColorStop(0, "#0e7490");
    water.addColorStop(1, "#164e63");
    ctx.fillStyle = water;
    ctx.fillRect(GAME_W - 118, -16, 134, GAME_H + 32);
    ctx.strokeStyle = "rgba(186,230,253,0.45)";
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    for (const { r, y } of this.rows(58)) {
      const seed = r * 9.3 + so;
      const x = GAME_W - 104 + hash(seed) * 86;
      ctx.beginPath();
      ctx.arc(x, y - hash(seed * 1.9) * 36, 12 + hash(seed * 2.7) * 10, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
    // Cais de concreto
    const dock = ctx.createLinearGradient(0, 0, GAME_W - 118, 0);
    dock.addColorStop(0, "#6b7280");
    dock.addColorStop(1, "#565e6a");
    ctx.fillStyle = dock;
    ctx.fillRect(-16, -16, GAME_W - 102, GAME_H + 32);
    ctx.strokeStyle = "rgba(0,0,0,0.24)";
    ctx.lineWidth = 2;
    for (const { y } of this.rows(76)) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(GAME_W - 118, y); ctx.stroke();
    }
    for (let x = 0; x <= GAME_W - 118; x += 76) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, GAME_H); ctx.stroke();
    }
    // Borda do cais com faixa de segurança e cabeços de amarração
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(GAME_W - 126, -16, 8, GAME_H + 32);
    ctx.fillStyle = "#1f2937";
    for (let y = -20 + (this.scroll % 40); y < GAME_H + 20; y += 40) {
      ctx.save();
      ctx.translate(GAME_W - 122, y);
      ctx.rotate(0.7);
      ctx.fillRect(-3, -11, 6, 22);
      ctx.restore();
    }
    for (const { y } of this.rows(118)) {
      ctx.fillStyle = "#374151";
      ctx.beginPath(); ctx.arc(GAME_W - 134, y - 40, 6.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#9ca3af";
      ctx.beginPath(); ctx.arc(GAME_W - 136, y - 42, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    // Navio atracado no canal, com contêineres e cordas de amarração
    for (const { r, y } of this.rows(520)) {
      const seed = r * 7.9 + so;
      if (hash(seed) < 0.3) continue;
      const x = GAME_W - 58;
      ctx.strokeStyle = "rgba(240,249,255,0.5)";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y, 44, 150, 0, 0, Math.PI * 2); ctx.stroke();
      const hull = ctx.createLinearGradient(x - 34, 0, x + 34, 0);
      hull.addColorStop(0, "#1e3a5f");
      hull.addColorStop(0.5, "#2c5282");
      hull.addColorStop(1, "#16283c");
      ctx.fillStyle = hull;
      ctx.beginPath();
      ctx.moveTo(x, y - 148);
      ctx.quadraticCurveTo(x + 34, y - 96, x + 32, y + 118);
      ctx.quadraticCurveTo(x, y + 142, x - 32, y + 118);
      ctx.quadraticCurveTo(x - 34, y - 96, x, y - 148);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#475569";
      ctx.fillRect(x - 27, y - 104, 54, 208);
      const boxColors = ["#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2", "#db2777"];
      for (let rowI = 0; rowI < 9; rowI++) {
        for (let colI = 0; colI < 3; colI++) {
          const cSeed = seed + rowI * 7.7 + colI * 13.3;
          if (hash(cSeed) < 0.12) continue;
          ctx.fillStyle = boxColors[Math.floor(hash(cSeed * 1.7) * boxColors.length)] ?? "#2563eb";
          ctx.fillRect(x - 25 + colI * 17.4, y - 100 + rowI * 21.4, 16, 19);
          ctx.strokeStyle = "rgba(0,0,0,0.35)";
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 25 + colI * 17.4, y - 100 + rowI * 21.4, 16, 19);
        }
      }
      ctx.fillStyle = "#e7e5e4";
      ctx.fillRect(x - 19, y + 92, 38, 26);
      ctx.fillStyle = "#0ea5e9";
      ctx.fillRect(x - 15, y + 98, 30, 6);
      // Cordas até os cabeços do cais
      ctx.strokeStyle = "rgba(231,220,190,0.8)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 30, y - 110); ctx.lineTo(GAME_W - 134, y - 150);
      ctx.moveTo(x - 30, y + 110); ctx.lineTo(GAME_W - 134, y + 150);
      ctx.stroke();
    }
    // Pilhas de contêineres no cais
    const boxColors = ["#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2", "#0f766e"];
    for (const { r, y } of this.rows(132)) {
      for (let k = 0; k < 2; k++) {
        const seed = r * 12.7 + k * 29.9 + so;
        if (hash(seed) < 0.2) continue;
        const x = k === 0 ? 16 + hash(seed * 1.7) * 30 : 168 + hash(seed * 1.7) * 44;
        const yy = y - 108;
        const stacks = 2 + Math.floor(hash(seed * 2.3) * 2);
        for (let st = 0; st < stacks; st++) {
          const levels = 1 + Math.floor(hash(seed + st * 7.1) * 3);
          for (let lv = 0; lv < levels; lv++) {
            const cSeed = seed + st * 11.3 + lv * 5.7;
            const bx = x + st * 8 + lv * 3.4;
            const by = yy + st * 46 - lv * 5;
            ctx.fillStyle = "rgba(0,0,0,0.3)";
            ctx.fillRect(bx + 3, by + 4, 64, 40);
            ctx.fillStyle = boxColors[Math.floor(hash(cSeed * 1.9) * boxColors.length)] ?? "#2563eb";
            ctx.fillRect(bx, by, 64, 40);
            ctx.strokeStyle = "rgba(0,0,0,0.4)";
            ctx.lineWidth = 1.4;
            ctx.strokeRect(bx, by, 64, 40);
            ctx.strokeStyle = "rgba(255,255,255,0.28)";
            ctx.lineWidth = 1.2;
            for (let rib = 1; rib < 6; rib++) {
              ctx.beginPath();
              ctx.moveTo(bx + rib * 10.6, by + 2);
              ctx.lineTo(bx + rib * 10.6, by + 38);
              ctx.stroke();
            }
          }
        }
      }
    }
    // Galpões do porto
    for (const { r, y } of this.rows(330)) {
      const seed = r * 8.9 + so;
      if (hash(seed) < 0.42) continue;
      const x = 18 + hash(seed * 1.7) * 40;
      ctx.fillStyle = "rgba(0,0,0,0.32)";
      ctx.fillRect(x + 5, y - 116, 128, 104);
      const roof = ctx.createLinearGradient(x, 0, x + 128, 0);
      roof.addColorStop(0, "#7c8c9c");
      roof.addColorStop(0.5, "#a7b6c4");
      roof.addColorStop(1, "#64748b");
      ctx.fillStyle = roof;
      ctx.fillRect(x, y - 122, 128, 104);
      ctx.strokeStyle = "rgba(15,23,42,0.4)";
      ctx.lineWidth = 1.6;
      for (let s = 1; s < 7; s++) {
        ctx.beginPath(); ctx.moveTo(x + s * 18.3, y - 122); ctx.lineTo(x + s * 18.3, y - 18); ctx.stroke();
      }
      ctx.strokeStyle = "rgba(255,255,255,0.3)";
      ctx.strokeRect(x + 3, y - 119, 122, 98);
      ctx.fillStyle = "#334155";
      ctx.fillRect(x + 40, y - 52, 48, 34);
      ctx.strokeStyle = "rgba(248,250,252,0.35)";
      for (let s = 1; s < 4; s++) {
        ctx.beginPath(); ctx.moveTo(x + 40, y - 52 + s * 8.5); ctx.lineTo(x + 88, y - 52 + s * 8.5); ctx.stroke();
      }
      ctx.fillStyle = "rgba(248,250,252,0.9)";
      ctx.font = "800 14px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`ARMAZÉM ${1 + Math.floor(hash(seed * 2.9) * 8)}`, x + 64, y - 92);
    }
    // Guindastes sobre o cais e o navio
    for (const { r, y } of this.rows(430)) {
      const seed = r * 10.3 + so;
      if (hash(seed) < 0.34) continue;
      const baseX = GAME_W - 168;
      const topY = y - 150;
      ctx.strokeStyle = "#b45309";
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(baseX - 22, y); ctx.lineTo(baseX, topY);
      ctx.moveTo(baseX + 22, y); ctx.lineTo(baseX, topY);
      ctx.stroke();
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(baseX - 78, topY + 16); ctx.lineTo(baseX + 108, topY - 8);
      ctx.stroke();
      ctx.strokeStyle = "rgba(146,64,14,0.7)";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(baseX, topY); ctx.lineTo(baseX + 108, topY - 8);
      ctx.moveTo(baseX, topY); ctx.lineTo(baseX - 78, topY + 16);
      ctx.stroke();
      // Cabo com contêiner pendurado balançando
      const sway = Math.sin(this.time * 0.9 + seed) * 9;
      const hookX = baseX + 66 + sway;
      ctx.strokeStyle = "rgba(30,41,59,0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(baseX + 66, topY - 2); ctx.lineTo(hookX, topY + 62); ctx.stroke();
      ctx.fillStyle = boxColors[Math.floor(hash(seed * 3.7) * boxColors.length)] ?? "#16a34a";
      ctx.fillRect(hookX - 24, topY + 62, 48, 30);
      ctx.strokeStyle = "rgba(0,0,0,0.4)";
      ctx.strokeRect(hookX - 24, topY + 62, 48, 30);
      ctx.fillStyle = "#78350f";
      ctx.beginPath(); ctx.arc(baseX, topY, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.fillRect(baseX - 30, y - 16, 60, 14);
      ctx.fillStyle = "#1f2937";
      ctx.font = "800 10px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("GUINDASTE", baseX, y - 5.4);
    }
    // Empilhadeiras e caminhões circulando no cais
    for (const { r, y } of this.rows(196)) {
      const seed = r * 13.9 + so;
      if (hash(seed) < 0.3) continue;
      const x = 52 + hash(seed * 1.7) * 190;
      const yy = y - hash(seed * 2.3) * 110;
      this.drawCar(x, yy, hash(seed * 3.1) < 0.5 ? 0 : Math.PI,
        boxColors[Math.floor(hash(seed * 4.3) * boxColors.length)] ?? "#f59e0b", 1.18);
    }
    // Farol no quebra-mar
    for (const { r, y } of this.rows(600)) {
      const seed = r * 11.7 + so;
      if (hash(seed) < 0.4) continue;
      const x = GAME_W - 34;
      ctx.fillStyle = "#57534e";
      ctx.beginPath(); ctx.ellipse(x, y, 30, 20, 0.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(240,249,255,0.7)";
      ctx.beginPath(); ctx.ellipse(x, y + 8, 34, 12, 0.2, 0, Math.PI); ctx.fill();
      for (let band = 0; band < 4; band++) {
        ctx.fillStyle = band % 2 === 0 ? "#dc2626" : "#f8fafc";
        ctx.beginPath();
        ctx.ellipse(x, y - band * 13, 13 - band * 1.6, 8.4 - band, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#1f2937";
      ctx.beginPath(); ctx.arc(x, y - 56, 8, 0, Math.PI * 2); ctx.fill();
      const blink = Math.floor(this.time * 1.4 + seed) % 2 === 0;
      ctx.fillStyle = blink ? "#fde68a" : "#92400e";
      ctx.beginPath(); ctx.arc(x, y - 56, 4.6, 0, Math.PI * 2); ctx.fill();
      if (blink) {
        ctx.fillStyle = "rgba(253,224,71,0.2)";
        ctx.beginPath(); ctx.arc(x, y - 56, 17, 0, Math.PI * 2); ctx.fill();
      }
    }
    this.drawCloudShadows(0.12);
  }

  // Ilha vulcânica: rocha escura, rio de lava brilhante, cones vulcânicos
  // com fumaça, lagos de lava, árvores mortas, cinzas e brasas no ar.
  private drawVolcano(): void {
    const ctx = this.ctx;
    const so = this.seedOff();
    const grad = ctx.createLinearGradient(0, 0, GAME_W, GAME_H);
    grad.addColorStop(0, "#3a3436");
    grad.addColorStop(0.55, "#2b2628");
    grad.addColorStop(1, "#1f1b1d");
    ctx.fillStyle = grad;
    ctx.fillRect(-16, -16, GAME_W + 32, GAME_H + 32);
    // Placas de basalto e cinzas
    for (const { r, y } of this.rows(130)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 8.1 + k * 23.3 + so;
        ctx.fillStyle = hash(seed) < 0.5 ? "rgba(120,113,108,0.22)" : "rgba(12,10,12,0.36)";
        ctx.beginPath();
        ctx.ellipse(hash(seed * 1.7) * GAME_W, y - hash(seed * 2.9) * 100, 72, 34, hash(seed) * 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = "rgba(0,0,0,0.4)";
    ctx.lineWidth = 1.8;
    for (const { r, y } of this.rows(96)) {
      const seed = r * 10.7 + so;
      ctx.beginPath();
      ctx.moveTo(hash(seed) * 160, y);
      ctx.lineTo(120 + hash(seed * 1.9) * 180, y - 40);
      ctx.lineTo(280 + hash(seed * 2.7) * 140, y - 74);
      ctx.stroke();
    }
    // Rio de lava sinuoso com brilho
    const lavaX = (y: number) => GAME_W / 2 + Math.sin((y + this.scroll) * 0.0086 + 2.6) * 62;
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(249,115,22,0.30)";
    ctx.lineWidth = 74;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(lavaX(y), y);
      else ctx.lineTo(lavaX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "#7c2d12";
    ctx.lineWidth = 52;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(lavaX(y), y);
      else ctx.lineTo(lavaX(y), y);
    }
    ctx.stroke();
    const lava = ctx.createLinearGradient(GAME_W / 2 - 80, 0, GAME_W / 2 + 80, 0);
    lava.addColorStop(0, "#dc2626");
    lava.addColorStop(0.5, "#f97316");
    lava.addColorStop(1, "#b91c1c");
    ctx.strokeStyle = lava;
    ctx.lineWidth = 42;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(lavaX(y), y);
      else ctx.lineTo(lavaX(y), y);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(253,224,71,0.85)";
    ctx.lineWidth = 15;
    ctx.beginPath();
    for (let y = -30; y <= GAME_H + 30; y += 24) {
      if (y === -30) ctx.moveTo(lavaX(y), y);
      else ctx.lineTo(lavaX(y), y);
    }
    ctx.stroke();
    // Crosta escura e bolhas sobre a lava
    for (const { r, y } of this.rows(64)) {
      const seed = r * 11.9 + so;
      const yy = y - 30;
      const x = lavaX(yy) + (hash(seed) * 2 - 1) * 15;
      ctx.fillStyle = "rgba(41,32,30,0.88)";
      ctx.beginPath();
      ctx.ellipse(x, yy, 13 + hash(seed * 1.9) * 11, 7 + hash(seed * 2.7) * 5, hash(seed) * 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(251,146,60,0.8)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(x, yy, 13 + hash(seed * 1.9) * 11, 7 + hash(seed * 2.7) * 5, hash(seed) * 0.8, 0, Math.PI * 2);
      ctx.stroke();
      if (hash(seed * 3.9) < 0.55) {
        const bx = lavaX(yy) + (hash(seed * 4.7) * 2 - 1) * 13;
        const pulse = 0.75 + Math.sin(this.time * 3.4 + seed * 7) * 0.3;
        ctx.fillStyle = "#fde68a";
        ctx.beginPath(); ctx.arc(bx, yy - 18, 4.4 * pulse, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "rgba(249,115,22,0.5)";
        ctx.beginPath(); ctx.arc(bx, yy - 18, 8.4 * pulse, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Cones vulcânicos com cratera e fumaça
    for (const { r, y } of this.rows(400)) {
      const seed = r * 7.1 + so;
      if (hash(seed) < 0.3) continue;
      const x = hash(seed * 1.7) < 0.5 ? 78 : GAME_W - 78;
      const w = 128 + hash(seed * 2.3) * 30;
      const h = 132 + hash(seed * 3.1) * 34;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.moveTo(x - w / 2 + 10, y + 12); ctx.lineTo(x + 12, y - h + 12); ctx.lineTo(x + w / 2 + 12, y + 12);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#4a4045";
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y); ctx.lineTo(x - 16, y - h); ctx.lineTo(x, y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#332c30";
      ctx.beginPath();
      ctx.moveTo(x + w / 2, y); ctx.lineTo(x + 16, y - h); ctx.lineTo(x, y);
      ctx.closePath(); ctx.fill();
      // Escorridos de lava pelas encostas
      ctx.strokeStyle = "rgba(249,115,22,0.9)";
      ctx.lineWidth = 4.4;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + dir * 8, y - h + 8);
        ctx.quadraticCurveTo(x + dir * w * 0.3, y - h * 0.45, x + dir * w * 0.42, y - 4);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(253,224,71,0.9)";
      ctx.lineWidth = 1.8;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(x + dir * 8, y - h + 8);
        ctx.quadraticCurveTo(x + dir * w * 0.3, y - h * 0.45, x + dir * w * 0.42, y - 4);
        ctx.stroke();
      }
      // Cratera incandescente
      ctx.fillStyle = "#1c1917";
      ctx.beginPath(); ctx.ellipse(x, y - h, 21, 9.4, 0, 0, Math.PI * 2); ctx.fill();
      const glow = 0.8 + Math.sin(this.time * 2.8 + seed) * 0.2;
      ctx.fillStyle = `rgba(249,115,22,${0.75 * glow})`;
      ctx.beginPath(); ctx.ellipse(x, y - h, 15, 6.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath(); ctx.ellipse(x, y - h, 7.4, 3.2, 0, 0, Math.PI * 2); ctx.fill();
      // Fumaça subindo da cratera
      for (let sIdx = 0; sIdx < 4; sIdx++) {
        const t = (this.time * 0.16 + sIdx / 4 + hash(seed + sIdx)) % 1;
        ctx.fillStyle = `rgba(168,162,158,${0.4 * (1 - t)})`;
        ctx.beginPath();
        ctx.arc(x + t * 34, y - h - 12 - t * 66, 7 + t * 17, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Lagos de lava laterais
    for (const { r, y } of this.rows(310)) {
      const seed = r * 9.1 + so;
      if (hash(seed) < 0.46) continue;
      const x = hash(seed * 1.7) < 0.5 ? 66 : GAME_W - 66;
      ctx.fillStyle = "rgba(249,115,22,0.3)";
      ctx.beginPath(); ctx.ellipse(x, y, 54, 36, 0.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#7c2d12";
      ctx.beginPath(); ctx.ellipse(x, y, 46, 30, 0.2, 0, Math.PI * 2); ctx.fill();
      const pool = ctx.createRadialGradient(x - 8, y - 6, 4, x, y, 42);
      pool.addColorStop(0, "#fde68a");
      pool.addColorStop(0.45, "#f97316");
      pool.addColorStop(1, "#dc2626");
      ctx.fillStyle = pool;
      ctx.beginPath(); ctx.ellipse(x, y, 39, 24, 0.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(41,32,30,0.85)";
      for (let c = 0; c < 3; c++) {
        ctx.beginPath();
        ctx.ellipse(x + (hash(seed + c * 7.7) * 2 - 1) * 24, y + (hash(seed * 2 + c * 5.3) * 2 - 1) * 13, 9, 5, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Árvores mortas, pedras de obsidiana e brasas
    for (const { r, y } of this.rows(96)) {
      for (let k = 0; k < 3; k++) {
        const seed = r * 12.9 + k * 27.7 + so;
        const yy = y - hash(seed * 1.9) * 70;
        const x = 24 + hash(seed) * (GAME_W - 48);
        if (Math.abs(x - lavaX(yy)) < 44) continue;
        const kind = hash(seed * 2.7);
        if (kind < 0.44) {
          ctx.strokeStyle = "#1c1917";
          ctx.lineWidth = 3.4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(x, yy + 14);
          ctx.quadraticCurveTo(x + 3, yy, x - 2, yy - 18);
          ctx.stroke();
          ctx.lineWidth = 2.2;
          for (let b = 0; b < 4; b++) {
            const by = yy - 4 - b * 5;
            const dir = b % 2 === 0 ? -1 : 1;
            ctx.beginPath();
            ctx.moveTo(x, by);
            ctx.quadraticCurveTo(x + dir * 9, by - 5, x + dir * (13 + hash(seed + b) * 6), by - 12);
            ctx.stroke();
          }
        } else if (kind < 0.74) {
          ctx.fillStyle = "#17151a";
          ctx.beginPath();
          ctx.moveTo(x - 10, yy + 8); ctx.lineTo(x - 2, yy - 16); ctx.lineTo(x + 5, yy - 6); ctx.lineTo(x + 11, yy + 8);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = "rgba(167,139,250,0.5)";
          ctx.beginPath();
          ctx.moveTo(x - 2, yy - 16); ctx.lineTo(x + 5, yy - 6); ctx.lineTo(x + 1, yy + 8); ctx.lineTo(x - 4, yy - 2);
          ctx.closePath(); ctx.fill();
        } else {
          ctx.fillStyle = "#57534e";
          ctx.beginPath(); ctx.ellipse(x, yy, 12, 7.4, 0.4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#78716c";
          ctx.beginPath(); ctx.ellipse(x - 3, yy - 2, 7.4, 4.6, 0.4, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    // Brasas flutuando
    for (const { r, y } of this.rows(52)) {
      for (let k = 0; k < 4; k++) {
        const seed = r * 15.1 + k * 21.7 + so;
        const drift = Math.sin(this.time * 1.8 + seed * 8) * 7;
        ctx.fillStyle = `rgba(251,146,60,${0.45 + hash(seed) * 0.45})`;
        ctx.beginPath();
        ctx.arc(hash(seed * 1.7) * GAME_W + drift, y - hash(seed * 2.3) * 44, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    this.drawCloudShadows(0.16);
  }

  // ---- Sprites --------------------------------------------------------------

  private drawEnemy(e: Enemy): void {
    if (e.y < -170 || e.y > GAME_H + 170) return;
    switch (e.kind) {
      case "fighter": this.drawFighter(e); break;
      case "heli": this.drawHeli(e, false); break;
      case "carrier": this.drawHeli(e, true); break;
      case "tank": this.drawTank(e); break;
      case "ship": this.drawShip(e); break;
      case "boss": this.drawBoss(e); break;
    }
    if (e.flash > 0.55 && e.kind !== "boss") {
      const ctx = this.ctx;
      ctx.globalAlpha = (e.flash - 0.55) * 1.6;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r * 0.95, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // Sprite de caça desenhado em canvas no espírito 16-bit: asas em delta
  // sombreadas, painéis, canopy de vidro, cauda e turbinas. `detail`
  // controla o armamento visível (mísseis/canhões) e `wingSpan` a envergadura.
  private jetBody(
    x: number, y: number, scale: number, flip: boolean,
    colors: { wing: string; wingDark: string; fusA: string; fusB: string; accent: string },
    bank: number,
    opts: { wingSpan?: number; missiles?: boolean; trim?: string; canopy?: [string, string, string] } = {},
  ): void {
    const ctx = this.ctx;
    const span = opts.wingSpan ?? 30;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale * (flip ? -1 : 1));
    ctx.rotate(bank);
    // Asas em delta com gradiente (luz de cima, como nos sprites da época)
    const wingGrad = ctx.createLinearGradient(0, -8, 0, 22);
    wingGrad.addColorStop(0, colors.fusB);
    wingGrad.addColorStop(0.35, colors.wing);
    wingGrad.addColorStop(1, colors.wingDark);
    ctx.fillStyle = wingGrad;
    ctx.beginPath();
    ctx.moveTo(-4, -6);
    ctx.lineTo(-span, 13);
    ctx.lineTo(-span + 1, 20);
    ctx.lineTo(-5, 13);
    ctx.closePath();
    ctx.moveTo(4, -6);
    ctx.lineTo(span, 13);
    ctx.lineTo(span - 1, 20);
    ctx.lineTo(5, 13);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(10,16,28,0.65)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    // Pontas das asas na cor de destaque + linhas de painel
    ctx.fillStyle = colors.accent;
    ctx.beginPath();
    ctx.moveTo(-span, 13); ctx.lineTo(-span + 7, 9.8); ctx.lineTo(-span + 7, 15.6); ctx.lineTo(-span + 1, 20);
    ctx.closePath();
    ctx.moveTo(span, 13); ctx.lineTo(span - 7, 9.8); ctx.lineTo(span - 7, 15.6); ctx.lineTo(span - 1, 20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(10,16,28,0.35)";
    ctx.lineWidth = 1;
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * 7, 0);
      ctx.lineTo(dir * (span - 6), 15);
      ctx.moveTo(dir * 7, 8);
      ctx.lineTo(dir * (span - 8), 18);
      ctx.stroke();
    }
    if (opts.trim) {
      ctx.strokeStyle = opts.trim;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-span + 2, 19);
      ctx.lineTo(-6, 12.5);
      ctx.moveTo(span - 2, 19);
      ctx.lineTo(6, 12.5);
      ctx.stroke();
    }
    // Faixas de destaque nas asas (vermelhas no caça da referência)
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(-5.4, -3.4);
    ctx.lineTo(-span + 3, 12.4);
    ctx.moveTo(5.4, -3.4);
    ctx.lineTo(span - 3, 12.4);
    ctx.stroke();
    // Mísseis sob as asas
    if (opts.missiles !== false) {
      for (const mx of [-19, 19]) {
        if (Math.abs(mx) > span - 6) continue;
        ctx.fillStyle = "#e5e7eb";
        ctx.beginPath(); ctx.roundRect(mx - 2.4, 2, 4.8, 15, 2.4); ctx.fill();
        ctx.strokeStyle = "rgba(10,16,28,0.4)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = colors.accent;
        ctx.fillRect(mx - 2.4, 13, 4.8, 4);
        ctx.beginPath();
        ctx.moveTo(mx - 2.4, 3); ctx.lineTo(mx, -2); ctx.lineTo(mx + 2.4, 3);
        ctx.closePath();
        ctx.fillStyle = "#f8fafc";
        ctx.fill();
      }
    }
    // Estabilizadores / cauda
    ctx.fillStyle = colors.wing;
    ctx.beginPath();
    ctx.moveTo(-4, 15); ctx.lineTo(-16, 26); ctx.lineTo(-15, 29); ctx.lineTo(-4, 21);
    ctx.closePath();
    ctx.moveTo(4, 15); ctx.lineTo(16, 26); ctx.lineTo(15, 29); ctx.lineTo(4, 21);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(10,16,28,0.5)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = colors.accent;
    ctx.fillRect(-16, 25, 5, 4);
    ctx.fillRect(11, 25, 5, 4);
    // Entradas de ar laterais
    ctx.fillStyle = colors.wingDark;
    ctx.beginPath(); ctx.roundRect(-11, -2, 5, 15, 2); ctx.fill();
    ctx.beginPath(); ctx.roundRect(6, -2, 5, 15, 2); ctx.fill();
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(-10, -1, 3, 5);
    ctx.fillRect(7, -1, 3, 5);
    // Fuselagem com sombreamento cilíndrico
    const fus = ctx.createLinearGradient(-9, 0, 9, 0);
    fus.addColorStop(0, colors.fusA);
    fus.addColorStop(0.38, colors.fusB);
    fus.addColorStop(0.62, colors.fusB);
    fus.addColorStop(1, colors.fusA);
    ctx.fillStyle = fus;
    ctx.beginPath();
    ctx.moveTo(0, -32);
    ctx.quadraticCurveTo(8.5, -15, 8, 4);
    ctx.lineTo(6, 24);
    ctx.lineTo(-6, 24);
    ctx.lineTo(-8, 4);
    ctx.quadraticCurveTo(-8.5, -15, 0, -32);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(10,16,28,0.6)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    // Nariz / faixa central
    ctx.fillStyle = colors.accent;
    ctx.beginPath();
    ctx.moveTo(0, -32);
    ctx.quadraticCurveTo(3.4, -24, 2.6, -17);
    ctx.lineTo(-2.6, -17);
    ctx.quadraticCurveTo(-3.4, -24, 0, -32);
    ctx.closePath();
    ctx.fill();
    // Canopy de vidro com brilho (verde-azulado no caça do jogador)
    const canopyColors = opts.canopy ?? ["#ecfeff", "#38bdf8", "#0c4a6e"];
    const canopy = ctx.createLinearGradient(0, -18, 0, 8);
    canopy.addColorStop(0, canopyColors[0]);
    canopy.addColorStop(0.45, canopyColors[1]);
    canopy.addColorStop(1, canopyColors[2]);
    ctx.fillStyle = canopy;
    ctx.beginPath();
    ctx.ellipse(0, -5, 4.9, 12.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(10,16,28,0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.ellipse(-1.7, -12, 1.5, 5.2, 0.2, 0, Math.PI * 2);
    ctx.fill();
    // Painéis da fuselagem
    ctx.strokeStyle = "rgba(10,16,28,0.28)";
    ctx.beginPath();
    ctx.moveTo(-6.5, 10); ctx.lineTo(6.5, 10);
    ctx.moveTo(-6, 17); ctx.lineTo(6, 17);
    ctx.stroke();
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(-6.8, -8);
    ctx.lineTo(-5.6, 19);
    ctx.moveTo(6.8, -8);
    ctx.lineTo(5.6, 19);
    ctx.stroke();
    // Bocais das turbinas
    ctx.fillStyle = "#111827";
    ctx.beginPath(); ctx.roundRect(-5.4, 21, 4.4, 5, 1.4); ctx.fill();
    ctx.beginPath(); ctx.roundRect(1, 21, 4.4, 5, 1.4); ctx.fill();
    ctx.fillStyle = "#f97316";
    ctx.beginPath(); ctx.ellipse(-3.2, 24.4, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(3.2, 24.4, 1.6, 1.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // A nave do jogador EVOLUI com o nível de armamento (power 1..5):
  // Lv1 caça simples · Lv2 canhões nas asas · Lv3 pods laterais ·
  // Lv4 asas maiores armadas, pintura de combate · Lv5 forma final com
  // dois drones flutuantes, detalhes dourados e aura.
  private drawPlayer(): void {
    const ctx = this.ctx;
    const lv = this.power;
    const bank = clamp(this.pvx / 460, -1, 1) * 0.3;
    const bob = Math.sin(this.time * 5.2) * 1.1;
    const px = this.px;
    const py = this.py + bob;

    // Sombra projetada (cresce com a nave)
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.beginPath();
    ctx.ellipse(px + 19, py + 34, 36 + lv * 4.4, 26 + lv * 2.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Aura da forma final
    if (lv >= 5) {
      const pulse = 0.5 + Math.sin(this.time * 7) * 0.18;
      const aura = ctx.createRadialGradient(px, py, 10, px, py, 74);
      aura.addColorStop(0, `rgba(103,232,249,${0.34 * pulse + 0.16})`);
      aura.addColorStop(0.65, `rgba(251,191,36,${0.2 * pulse})`);
      aura.addColorStop(1, "rgba(251,191,36,0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.ellipse(px, py, 74, 62, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(165,243,252,${0.55 * pulse + 0.25})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(px, py, 60 + Math.sin(this.time * 7) * 3.4, 50, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pós-queimadores: duas chamas longas laranja com núcleo azul/branco,
    // como no caça grande do vídeo. Crescem com o nível da nave.
    const flick = Math.sin(this.time * 46) * 4.6 + Math.sin(this.time * 71) * 2.6;
    const flameLen = 34 + lv * 4.2 + flick;
    const engineY = py + 34 + lv * 1.6;
    for (const off of [-5.4, 5.4]) {
      // Brilho do motor
      const glow = ctx.createRadialGradient(px + off, engineY, 1, px + off, engineY, 17);
      glow.addColorStop(0, "rgba(165,243,252,0.85)");
      glow.addColorStop(0.45, "rgba(249,115,22,0.5)");
      glow.addColorStop(1, "rgba(249,115,22,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px + off, engineY, 17, 0, Math.PI * 2);
      ctx.fill();
      // Chama externa laranja longa
      const outer = ctx.createLinearGradient(0, engineY, 0, engineY + flameLen + 10);
      outer.addColorStop(0, "rgba(255,255,255,0.98)");
      outer.addColorStop(0.18, "rgba(254,240,138,0.98)");
      outer.addColorStop(0.48, "rgba(249,115,22,0.95)");
      outer.addColorStop(0.8, "rgba(220,38,38,0.55)");
      outer.addColorStop(1, "rgba(37,99,235,0)");
      ctx.fillStyle = outer;
      ctx.beginPath();
      ctx.moveTo(px + off - 7, engineY - 2);
      ctx.quadraticCurveTo(px + off - 3.4, engineY + flameLen * 0.55, px + off, engineY + flameLen + 8);
      ctx.quadraticCurveTo(px + off + 3.4, engineY + flameLen * 0.55, px + off + 7, engineY - 2);
      ctx.closePath();
      ctx.fill();
      // Núcleo azul/branco curto na saída da turbina
      const coreLen = flameLen * 0.52;
      const core = ctx.createLinearGradient(0, engineY, 0, engineY + coreLen);
      core.addColorStop(0, "rgba(255,255,255,0.98)");
      core.addColorStop(0.4, "rgba(103,232,249,0.95)");
      core.addColorStop(1, "rgba(37,99,235,0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.moveTo(px + off - 3, engineY - 1);
      ctx.quadraticCurveTo(px + off, engineY + coreLen * 0.7, px + off, engineY + coreLen);
      ctx.quadraticCurveTo(px + off, engineY + coreLen * 0.7, px + off + 3, engineY - 1);
      ctx.closePath();
      ctx.fill();
    }

    // Drones flutuantes da forma final (atrás da nave, um de cada lado)
    if (lv >= 5) {
      for (const dir of [-1, 1]) {
        const dx = px + dir * 55;
        const dy = py + 8 + Math.sin(this.time * 4.4 + dir * 1.7) * 4.6;
        this.drawDrone(dx, dy, dir);
      }
    }

    // Corpo: tamanho, envergadura e pintura evoluem com o nível
    // Cinza-azulado com detalhes vermelhos em todos os níveis, como na
    // referência; a evolução aparece no tamanho, armamento e acabamento.
    const palettes = [
      { wing: "#7e97b2", wingDark: "#4c637c", fusA: "#4a5f75", fusB: "#cfdfec", accent: "#dc2626" },
      { wing: "#7ba3c4", wingDark: "#4a6a88", fusA: "#43617c", fusB: "#dcebf6", accent: "#dc2626" },
      { wing: "#6f9fc2", wingDark: "#3f6282", fusA: "#38536c", fusB: "#e2f0fa", accent: "#e11d48" },
      { wing: "#64748b", wingDark: "#334155", fusA: "#2c3a4a", fusB: "#cbd5e1", accent: "#dc2626" },
      { wing: "#d7e5f2", wingDark: "#7d97ad", fusA: "#52657a", fusB: "#ffffff", accent: "#dc2626" },
    ];
    const pal = palettes[lv - 1] ?? palettes[0]!;
    const scale = 1.36 + lv * 0.07;
    const span = 29 + lv * 2.7;
    this.jetBody(px, py, scale, false, pal, bank, {
      wingSpan: span,
      missiles: lv >= 3,
      trim: lv >= 4 ? (lv >= 5 ? "#fbbf24" : "#f97316") : undefined,
      canopy: ["#ccfbf1", "#14b8a6", "#134e4a"],
    });

    // Armamento visível por nível (sobre o corpo, alinhado aos tiros)
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(bank);
    if (lv === 2 || lv === 4) {
      // Canhões nas asas: canos escuros apontando para frente
      const cx = lv === 2 ? 19 : 14;
      const cy = lv === 2 ? -32 : -44;
      for (const dir of [-1, 1]) {
        ctx.fillStyle = "#1f2937";
        ctx.beginPath(); ctx.roundRect(dir * cx - 2.2, cy, 4.4, 15, 2); ctx.fill();
        ctx.fillStyle = "#fbbf24";
        ctx.fillRect(dir * cx - 2.2, cy + 3, 4.4, 2.6);
        ctx.fillStyle = "#475569";
        ctx.beginPath(); ctx.roundRect(dir * cx - 4, cy + 11, 8, 8, 2.4); ctx.fill();
      }
    }
    if (lv === 3 || lv === 4) {
      // Pods laterais acoplados às asas, com cano próprio
      const podX = lv === 3 ? 34 : 43;
      const podY = lv === 3 ? -22 : -20;
      for (const dir of [-1, 1]) {
        const podGrad = ctx.createLinearGradient(dir * podX - 7, 0, dir * podX + 7, 0);
        podGrad.addColorStop(0, "#334155");
        podGrad.addColorStop(0.5, "#94a3b8");
        podGrad.addColorStop(1, "#334155");
        ctx.fillStyle = podGrad;
        ctx.beginPath(); ctx.roundRect(dir * podX - 7.5, podY + 2, 15, 32, 7); ctx.fill();
        ctx.strokeStyle = "rgba(10,16,28,0.6)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = lv === 4 ? "#dc2626" : "#0891b2";
        ctx.fillRect(dir * podX - 7.5, podY + 21, 15, 5);
        ctx.fillStyle = "#111827";
        ctx.beginPath(); ctx.roundRect(dir * podX - 1.9, podY - 6, 3.8, 11, 1.8); ctx.fill();
        // Chaminha do pod
        ctx.fillStyle = "rgba(251,146,60,0.9)";
        ctx.beginPath();
        ctx.moveTo(dir * podX - 3.6, podY + 34);
        ctx.lineTo(dir * podX, podY + 44 + flick * 0.5);
        ctx.lineTo(dir * podX + 3.6, podY + 34);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (lv >= 4) {
      // Mísseis extras nas pontas das asas
      for (const dir of [-1, 1]) {
        ctx.fillStyle = "#f1f5f9";
        ctx.beginPath(); ctx.roundRect(dir * (span * scale - 8) - 2.6, -4, 5.2, 17, 2.6); ctx.fill();
        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.moveTo(dir * (span * scale - 8) - 2.6, -3);
        ctx.lineTo(dir * (span * scale - 8), -9);
        ctx.lineTo(dir * (span * scale - 8) + 2.6, -3);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    // Luzes de navegação nas pontas das asas
    const blink = Math.floor(this.time * 3) % 2 === 0;
    const tipX = span * scale;
    ctx.fillStyle = blink ? "#ef4444" : "#7f1d1d";
    ctx.beginPath(); ctx.arc(px - tipX, py + 22, 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = blink ? "#22c55e" : "#14532d";
    ctx.beginPath(); ctx.arc(px + tipX, py + 22, 3.4, 0, Math.PI * 2); ctx.fill();

    // Clarão + anel de evolução ao pegar o power-up
    if (this.evolveFlash > 0) {
      const t = 1 - this.evolveFlash;
      ctx.strokeStyle = `rgba(74,222,128,${(this.evolveFlash * 0.9).toFixed(3)})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(px, py, 34 + t * 74, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(165,243,252,${(this.evolveFlash * 0.7).toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(px, py, 22 + t * 54, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,255,255,${(this.evolveFlash * 0.4).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(px, py, 56, 48, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Drone "option" da forma final: mini-caça que acompanha e atira junto.
  private drawDrone(x: number, y: number, dir: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(x + 8, y + 16, 15, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    // Chama do drone
    const flick = Math.sin(this.time * 52 + dir * 3) * 2.4;
    const grad = ctx.createLinearGradient(0, y + 12, 0, y + 26 + flick);
    grad.addColorStop(0, "rgba(165,243,252,0.95)");
    grad.addColorStop(1, "rgba(37,99,235,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x - 3.4, y + 12);
    ctx.lineTo(x, y + 26 + flick);
    ctx.lineTo(x + 3.4, y + 12);
    ctx.closePath();
    ctx.fill();
    this.jetBody(x, y, 0.6, false, {
      wing: "#b9cbdd", wingDark: "#64748b", fusA: "#52657a", fusB: "#ffffff", accent: "#dc2626",
    }, Math.sin(this.time * 4.4 + dir * 1.7) * 0.14, {
      wingSpan: 27, missiles: false, trim: "#fbbf24",
      canopy: ["#ccfbf1", "#14b8a6", "#134e4a"],
    });
    // Olho/sensor brilhante
    ctx.fillStyle = "#67e8f9";
    ctx.beginPath(); ctx.arc(x, y - 8, 2.6, 0, Math.PI * 2); ctx.fill();
  }

  private drawFighter(e: Enemy): void {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.ellipse(e.x + 11, e.y + 17, 22, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    // Formação vermelha, como os inimigos do vídeo
    const palettes = [
      { wing: "#b91c1c", wingDark: "#7f1d1d", fusA: "#991b1b", fusB: "#f87171", accent: "#fbbf24" },
      { wing: "#991b1b", wingDark: "#450a0a", fusA: "#7f1d1d", fusB: "#ef4444", accent: "#f8fafc" },
      { wing: "#c2410c", wingDark: "#7c2d12", fusA: "#9a3412", fusB: "#fb923c", accent: "#dc2626" },
    ];
    const pal = palettes[Math.floor(e.seed * 13) % palettes.length] ?? palettes[0]!;
    const flick = Math.sin(e.t * 48 + e.seed * 40) * 3;
    const flameGrad = ctx.createLinearGradient(0, e.y - 24, 0, e.y - 40 - flick);
    flameGrad.addColorStop(0, "rgba(254,240,138,0.9)");
    flameGrad.addColorStop(1, "rgba(249,115,22,0)");
    ctx.fillStyle = flameGrad;
    ctx.beginPath();
    ctx.moveTo(e.x - 5, e.y - 23);
    ctx.lineTo(e.x, e.y - 40 - flick);
    ctx.lineTo(e.x + 5, e.y - 23);
    ctx.closePath();
    ctx.fill();
    this.jetBody(e.x, e.y, 1.04, true, pal, Math.sin(e.t * 3.1 + e.seed * 9) * 0.12, {
      wingSpan: 29,
      canopy: ["#fecaca", "#b91c1c", "#450a0a"],
    });
  }

  private drawHeli(e: Enemy, carrier: boolean): void {
    const ctx = this.ctx;
    const dir = e.vx >= 0 ? 1 : -1;
    const bob = Math.sin(e.t * 3.4 + e.seed * 7) * 2.5;
    ctx.save();
    ctx.translate(e.x, e.y + bob);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse(9, 20, 26, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.scale(dir, 1);
    // Cauda
    ctx.fillStyle = carrier ? "#991b1b" : "#3f6212";
    ctx.beginPath();
    ctx.moveTo(-10, -3);
    ctx.lineTo(-38, -7);
    ctx.lineTo(-38, 3);
    ctx.lineTo(-10, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-42, -13, 6, 18);
    ctx.fillStyle = carrier ? "#fbbf24" : "#facc15";
    ctx.fillRect(-42, -13, 6, 5);
    // Corpo
    const body = ctx.createLinearGradient(0, -15, 0, 15);
    if (carrier) {
      body.addColorStop(0, "#f87171");
      body.addColorStop(1, "#b91c1c");
    } else {
      body.addColorStop(0, "#65a30d");
      body.addColorStop(1, "#3f6212");
    }
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(2, 0, 24, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(15,23,42,0.4)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Cabine
    const glass = ctx.createLinearGradient(0, -11, 0, 8);
    glass.addColorStop(0, "#cffafe");
    glass.addColorStop(1, "#0369a1");
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.ellipse(14, -2, 10, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = carrier ? "#ffffff" : "#facc15";
    ctx.fillRect(-8, 9, 20, 5);
    if (carrier) {
      ctx.fillStyle = "#dc2626";
      ctx.font = "bold 13px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("P", 2, 6);
    }
    // Patins
    ctx.strokeStyle = "#1f2937";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-14, 19);
    ctx.lineTo(20, 19);
    ctx.stroke();
    // Rotor de cauda
    const tailSpin = Math.abs(Math.sin(e.t * 55 + e.seed * 30));
    ctx.strokeStyle = "rgba(241,245,249,0.85)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-39, -4 - 9 * tailSpin);
    ctx.lineTo(-39, -4 + 9 * tailSpin);
    ctx.stroke();
    // Disco translúcido do rotor principal (borrão de giro 16-bit)
    ctx.fillStyle = "rgba(226,232,240,0.16)";
    ctx.beginPath();
    ctx.ellipse(0, -17, 40, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(226,232,240,0.35)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // Rotor principal
    const spin = Math.abs(Math.sin(e.t * 42 + e.seed * 20));
    ctx.strokeStyle = "rgba(241,245,249,0.92)";
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(-36 * spin - 5, -17);
    ctx.lineTo(36 * spin + 5, -17);
    ctx.stroke();
    ctx.fillStyle = "#111827";
    ctx.fillRect(-3, -19, 6, 6);
    ctx.restore();
  }

  private drawTank(e: Enemy): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.beginPath(); ctx.roundRect(-19, -20, 42, 46, 7); ctx.fill();
    // Lagartas
    ctx.fillStyle = "#292524";
    ctx.beginPath(); ctx.roundRect(-21, -24, 12, 48, 5); ctx.fill();
    ctx.beginPath(); ctx.roundRect(9, -24, 12, 48, 5); ctx.fill();
    ctx.fillStyle = "#44403c";
    const treadOff = (this.scroll + e.seed * 40) % 9;
    for (let y = -24 + treadOff; y < 24; y += 9) {
      ctx.fillRect(-20, y, 10, 4);
      ctx.fillRect(10, y, 10, 4);
    }
    // Casco camuflado
    const hull = ctx.createLinearGradient(-14, 0, 14, 0);
    hull.addColorStop(0, "#4d5b35");
    hull.addColorStop(0.5, "#6b7c46");
    hull.addColorStop(1, "#43512d");
    ctx.fillStyle = hull;
    ctx.beginPath(); ctx.roundRect(-14, -22, 28, 44, 6); ctx.fill();
    ctx.fillStyle = "rgba(38,51,24,0.65)";
    ctx.beginPath(); ctx.ellipse(-6, -12, 7, 5, 0.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(7, 12, 8, 5, -0.4, 0, Math.PI * 2); ctx.fill();
    // Torre girando para o jogador
    const ang = Math.atan2(this.py - e.y, this.px - e.x);
    ctx.save();
    ctx.rotate(ang);
    ctx.fillStyle = "#374151";
    ctx.fillRect(4, -3, 30, 6);
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(30, -4.4, 7, 8.8);
    ctx.restore();
    ctx.fillStyle = "#55663c";
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(15,23,42,0.45)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = "#2f3d20";
    ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#facc15";
    ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  private drawShip(e: Enemy): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(e.x, e.y);
    // Esteira
    ctx.strokeStyle = "rgba(224,242,254,0.65)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-14, -52);
    ctx.quadraticCurveTo(-30, -78, -22, -104);
    ctx.moveTo(14, -52);
    ctx.quadraticCurveTo(30, -78, 22, -104);
    ctx.stroke();
    // Casco
    const hull = ctx.createLinearGradient(-26, 0, 26, 0);
    hull.addColorStop(0, "#475569");
    hull.addColorStop(0.5, "#94a3b8");
    hull.addColorStop(1, "#475569");
    ctx.fillStyle = hull;
    ctx.beginPath();
    ctx.moveTo(0, 62);
    ctx.quadraticCurveTo(26, 34, 24, -18);
    ctx.lineTo(18, -54);
    ctx.lineTo(-18, -54);
    ctx.lineTo(-24, -18);
    ctx.quadraticCurveTo(-26, 34, 0, 62);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(15,23,42,0.5)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = "#b91c1c";
    ctx.beginPath();
    ctx.moveTo(-19, 34);
    ctx.quadraticCurveTo(0, 52, 19, 34);
    ctx.lineTo(14, 22);
    ctx.lineTo(-14, 22);
    ctx.closePath();
    ctx.fill();
    // Convés e superestrutura
    ctx.fillStyle = "#64748b";
    ctx.beginPath(); ctx.roundRect(-15, -46, 30, 78, 6); ctx.fill();
    ctx.fillStyle = "#cbd5e1";
    ctx.beginPath(); ctx.roundRect(-11, -16, 22, 26, 4); ctx.fill();
    ctx.fillStyle = "#0ea5e9";
    ctx.fillRect(-8, -8, 16, 5);
    // Torres
    for (const ty of [40, -36]) {
      const ang = Math.atan2(this.py - (e.y + ty), this.px - e.x);
      ctx.save();
      ctx.translate(0, ty);
      ctx.rotate(ang);
      ctx.fillStyle = "#1f2937";
      ctx.fillRect(2, -7, 26, 4.4);
      ctx.fillRect(2, 2.6, 26, 4.4);
      ctx.restore();
      ctx.fillStyle = "#7d8ea3";
      ctx.beginPath(); ctx.arc(0, ty, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(15,23,42,0.45)";
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawBoss(e: Enemy): void {
    const ctx = this.ctx;
    const idx = (this.level - 1) % THEMES.length;
    const flash = e.flash > 0.4;
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    ctx.beginPath();
    ctx.ellipse(18, 34, 128, 44, 0, 0, Math.PI * 2);
    ctx.fill();

    if (idx === 1 || idx === 6) {
      // Encouraçado gigante
      const hull = ctx.createLinearGradient(-52, 0, 52, 0);
      hull.addColorStop(0, flash ? "#fca5a5" : "#3f4c5c");
      hull.addColorStop(0.5, flash ? "#fecaca" : "#8fa3b8");
      hull.addColorStop(1, flash ? "#fca5a5" : "#3f4c5c");
      ctx.fillStyle = hull;
      ctx.beginPath();
      ctx.moveTo(0, 96);
      ctx.quadraticCurveTo(52, 52, 46, -30);
      ctx.lineTo(34, -86);
      ctx.lineTo(-34, -86);
      ctx.lineTo(-46, -30);
      ctx.quadraticCurveTo(-52, 52, 0, 96);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(15,23,42,0.55)";
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = flash ? "#ffffff" : "#5b6b7d";
      ctx.beginPath(); ctx.roundRect(-30, -72, 60, 128, 10); ctx.fill();
      ctx.fillStyle = "#cbd5e1";
      ctx.beginPath(); ctx.roundRect(-20, -26, 40, 44, 6); ctx.fill();
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(-15, -14, 30, 8);
      for (const ty of [58, -52]) this.drawTurret(0, ty, 17, e);
      for (const tx of [-38, 38]) this.drawTurret(tx, 6, 12, e);
    } else if (idx === 2 || idx === 7) {
      // Fortaleza tanque colossal
      ctx.fillStyle = "#292524";
      ctx.beginPath(); ctx.roundRect(-118, -52, 34, 112, 10); ctx.fill();
      ctx.beginPath(); ctx.roundRect(84, -52, 34, 112, 10); ctx.fill();
      ctx.fillStyle = "#44403c";
      const off = this.scroll % 14;
      for (let y = -52 + off; y < 60; y += 14) {
        ctx.fillRect(-115, y, 28, 7);
        ctx.fillRect(87, y, 28, 7);
      }
      const hull = ctx.createLinearGradient(-92, 0, 92, 0);
      hull.addColorStop(0, flash ? "#fca5a5" : idx === 7 ? "#3f3f46" : "#6b5a33");
      hull.addColorStop(0.5, flash ? "#fecaca" : idx === 7 ? "#71717a" : "#a8894e");
      hull.addColorStop(1, flash ? "#fca5a5" : idx === 7 ? "#3f3f46" : "#6b5a33");
      ctx.fillStyle = hull;
      ctx.beginPath(); ctx.roundRect(-92, -56, 184, 116, 18); ctx.fill();
      ctx.strokeStyle = "rgba(41,32,12,0.6)";
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.fillStyle = "rgba(77,64,32,0.7)";
      ctx.beginPath(); ctx.ellipse(-48, -26, 30, 16, 0.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(52, 30, 34, 17, -0.3, 0, Math.PI * 2); ctx.fill();
      this.drawTurret(0, 2, 34, e);
      for (const tx of [-64, 64]) this.drawTurret(tx, -30, 15, e);
    } else {
      // Bombardeiro / aeronave-mãe
      const wing = ctx.createLinearGradient(0, -30, 0, 52);
      wing.addColorStop(0, flash ? "#fecaca" : "#7d8ea3");
      wing.addColorStop(1, flash ? "#f87171" : "#475569");
      ctx.fillStyle = wing;
      ctx.beginPath();
      ctx.moveTo(-16, -18);
      ctx.lineTo(-142, 34);
      ctx.lineTo(-138, 54);
      ctx.lineTo(-16, 34);
      ctx.closePath();
      ctx.moveTo(16, -18);
      ctx.lineTo(142, 34);
      ctx.lineTo(138, 54);
      ctx.lineTo(16, 34);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(15,23,42,0.5)";
      ctx.lineWidth = 2;
      ctx.stroke();
      // Motores
      for (const mx of [-104, -58, 58, 104]) {
        const my = 26 - Math.abs(mx) * 0.08;
        ctx.fillStyle = "#334155";
        ctx.beginPath(); ctx.roundRect(mx - 10, my - 24, 20, 46, 9); ctx.fill();
        ctx.fillStyle = "#111827";
        ctx.beginPath(); ctx.ellipse(mx, my + 20, 8, 5, 0, 0, Math.PI * 2); ctx.fill();
        const flame = 9 + Math.random() * 8;
        ctx.fillStyle = "rgba(251,146,60,0.85)";
        ctx.beginPath();
        ctx.moveTo(mx - 5, my + 24);
        ctx.lineTo(mx, my + 26 + flame);
        ctx.lineTo(mx + 5, my + 24);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#e5e7eb";
        ctx.beginPath(); ctx.arc(mx, my - 20, 5, 0, Math.PI * 2); ctx.fill();
      }
      // Fuselagem apontando para baixo (de frente para o jogador)
      const fus = ctx.createLinearGradient(-26, 0, 26, 0);
      fus.addColorStop(0, flash ? "#f87171" : "#52657a");
      fus.addColorStop(0.5, flash ? "#fecaca" : "#dbe5f0");
      fus.addColorStop(1, flash ? "#f87171" : "#52657a");
      ctx.fillStyle = fus;
      ctx.beginPath();
      ctx.moveTo(0, 78);
      ctx.quadraticCurveTo(27, 38, 24, -18);
      ctx.lineTo(16, -62);
      ctx.lineTo(-16, -62);
      ctx.lineTo(-24, -18);
      ctx.quadraticCurveTo(-27, 38, 0, 78);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const accentByTheme = ["#dc2626", "#dc2626", "#dc2626", "#16a34a", "#7c3aed", "#38bdf8", "#dc2626", "#f97316"];
      ctx.fillStyle = accentByTheme[idx] ?? "#dc2626";
      ctx.fillRect(-24, -6, 48, 10);
      const canopy = ctx.createLinearGradient(0, 18, 0, 62);
      canopy.addColorStop(0, "#cffafe");
      canopy.addColorStop(1, "#075985");
      ctx.fillStyle = canopy;
      ctx.beginPath();
      ctx.ellipse(0, 40, 13, 24, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const tx of [-120, 120]) this.drawTurret(tx, 40, 13, e);
      this.drawTurret(0, -34, 16, e);
    }
    ctx.restore();
  }

  private drawTurret(x: number, y: number, r: number, boss: Enemy): void {
    const ctx = this.ctx;
    const ang = Math.atan2(this.py - (boss.y + y), this.px - (boss.x + x));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(r * 0.4, -r * 0.42, r * 1.7, r * 0.3);
    ctx.fillRect(r * 0.4, r * 0.12, r * 1.7, r * 0.3);
    ctx.restore();
    ctx.fillStyle = "#64748b";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "rgba(15,23,42,0.55)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath(); ctx.arc(x, y, r * 0.38, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fde68a";
    ctx.beginPath(); ctx.arc(x, y, r * 0.17, 0, Math.PI * 2); ctx.fill();
  }

  private drawItems(): void {
    const ctx = this.ctx;
    for (const it of this.items) {
      const bob = Math.sin(it.t * 6) * 3;
      ctx.save();
      ctx.translate(it.x, it.y + bob);
      // Brilho pulsante
      const glow = 17 + Math.sin(it.t * 7) * 4;
      ctx.fillStyle = "rgba(253,224,71,0.28)";
      ctx.beginPath(); ctx.arc(0, 0, glow, 0, Math.PI * 2); ctx.fill();
      if (it.kind === "star") {
        ctx.fillStyle = "#fbbf24";
        ctx.strokeStyle = "#b45309";
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 5;
          const rad = i % 2 === 0 ? 14 : 6.2;
          const px = Math.cos(ang) * rad;
          const py = Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const colors: Record<string, [string, string]> = {
          P: ["#22c55e", "#14532d"],
          B: ["#ef4444", "#7f1d1d"],
          life: ["#38bdf8", "#075985"],
        };
        const [main, dark] = colors[it.kind] ?? ["#fbbf24", "#92400e"];
        const grad = ctx.createLinearGradient(0, -15, 0, 15);
        grad.addColorStop(0, main);
        grad.addColorStop(1, dark);
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.roundRect(-15, -15, 30, 30, 7); ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        if (it.kind === "life") {
          ctx.font = "15px sans-serif";
          ctx.fillText("✈", 0, 6);
        } else {
          ctx.font = "11px 'Press Start 2P', monospace";
          ctx.fillText(it.kind, 0, 5);
        }
      }
      ctx.restore();
    }
  }

  // Tiros do jogador como no vídeo: feixes ciano alongados e brilhantes
  // em leque, com halo azul, corpo ciano e núcleo branco. No Lv5 o tiro
  // central vira um laser bem largo. Tiros inimigos: esferas magenta.
  private drawBullets(): void {
    const ctx = this.ctx;
    for (const b of this.bullets) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(Math.atan2(b.vy, b.vx) + Math.PI / 2);
      const laser = b.style >= 5 && b.big && b.vx === 0;
      const len = laser ? 52 : b.big ? 42 : 34;
      const w = laser ? 12 : b.big ? 8 : 5.6;
      // Halo ciano difuso
      const halo = ctx.createLinearGradient(0, -len / 2 - 6, 0, len / 2 + 8);
      halo.addColorStop(0, "rgba(165,243,252,0.55)");
      halo.addColorStop(0.5, "rgba(34,211,238,0.38)");
      halo.addColorStop(1, "rgba(37,99,235,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.roundRect(-w * 1.05, -len / 2 - 6, w * 2.1, len + 14, w);
      ctx.fill();
      // Corpo alongado com ponta afiada e rastro que afina
      const grad = ctx.createLinearGradient(0, -len / 2, 0, len / 2 + 8);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.3, "#67e8f9");
      grad.addColorStop(0.72, "#0284c7");
      grad.addColorStop(1, "rgba(37,99,235,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -len / 2 - 5);
      ctx.quadraticCurveTo(w / 2, -len / 4, w / 2, len / 4);
      ctx.quadraticCurveTo(w / 2, len / 2, 0, len / 2 + 8);
      ctx.quadraticCurveTo(-w / 2, len / 2, -w / 2, len / 4);
      ctx.quadraticCurveTo(-w / 2, -len / 4, 0, -len / 2 - 5);
      ctx.closePath();
      ctx.fill();
      // Núcleo branco quente
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.roundRect(-w * 0.2, -len / 2, w * 0.4, len * 0.78, w * 0.2);
      ctx.fill();
      ctx.restore();
    }
    // Tiros inimigos: esferas rosas/magenta bem visíveis, com halo,
    // núcleo branco e pulsação — leitura clara como na referência.
    for (const b of this.ebullets) {
      const pulse = 1 + Math.sin(this.time * 11 + b.x * 0.05) * 0.14;
      ctx.save();
      ctx.fillStyle = "rgba(217,70,239,0.34)";
      ctx.beginPath(); ctx.arc(b.x, b.y, 12 * pulse, 0, Math.PI * 2); ctx.fill();
      const grad = ctx.createRadialGradient(b.x - 2.2, b.y - 2.2, 1, b.x, b.y, 8 * pulse);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.36, "#f0abfc");
      grad.addColorStop(0.76, "#d946ef");
      grad.addColorStop(1, "#a21caf");
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(b.x, b.y, 7.8 * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(74,4,78,0.75)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(b.x - 2.3, b.y - 2.3, 2.7, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  private drawParticles(): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.45 + (p.life / p.maxLife) * 0.75), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawPopups(): void {
    const ctx = this.ctx;
    ctx.textAlign = "center";
    for (const p of this.popups) {
      const age = p.maxLife - p.life;
      const rise = p.big ? 0 : age * 30;
      ctx.globalAlpha = clamp(p.life / 0.45, 0, 1);
      ctx.font = p.big
        ? `${p.text.length > 13 ? 15 : 19}px 'Press Start 2P', monospace`
        : "11px 'Press Start 2P', monospace";
      ctx.shadowColor = "rgba(0,0,0,0.9)";
      ctx.shadowBlur = 6;
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y - rise);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }
}
