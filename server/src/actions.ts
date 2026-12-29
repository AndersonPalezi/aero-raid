// Actions do River Raid Rank: ranking compartilhado e persistente.
// Qualquer jogador pode ver o top 10 e enviar a pontuação ao fim da partida,
// identificado pelo nome/apelido que informou antes de jogar.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, count, desc, eq, gt, or, and, lt } from "drizzle-orm";
import * as schema from "./schema";

const rankingEntry = z.object({
  id: z.number(),
  name: z.string(),
  score: z.number(),
  level: z.number(),
  createdAt: z.string(),
});

async function topTen(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.scores)
    .orderBy(desc(schema.scores.score), asc(schema.scores.id))
    .limit(10);
  const [totalRow] = await db.select({ value: count() }).from(schema.scores);
  return {
    entries: rows.map((row) => ({
      id: row.id,
      name: row.playerName,
      score: row.score,
      level: row.level,
      createdAt: row.createdAt.toISOString(),
    })),
    total: totalRow?.value ?? 0,
  };
}

export const Actions = {
  listRanking: defineAction({
    description: "Lista o top 10 do ranking do River Raid e o total de partidas registradas.",
    request: z.object({}),
    response: z.object({
      entries: z.array(rankingEntry),
      total: z.number(),
    }),
    async handler(ctx) {
      return topTen(ctx);
    },
  }),

  submitScore: defineAction({
    description:
      "Salva a pontuação de uma partida finalizada no ranking e devolve a posição do jogador e o top 10 atualizado.",
    request: z.object({
      name: z.string().trim().min(1, "Informe um nome ou apelido.").max(24),
      score: z.number().int().min(0).max(10_000_000),
      level: z.number().int().min(1).max(999),
    }),
    response: z.object({
      id: z.number(),
      position: z.number(),
      entries: z.array(rankingEntry),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.scores)
        .values({ playerName: args.name, score: args.score, level: args.level })
        .returning();
      if (!inserted) {
        throw new Error("Não foi possível salvar a pontuação.");
      }
      // Posição: quantas pontuações estão à frente (empate favorece quem chegou antes).
      const [aheadRow] = await db
        .select({ value: count() })
        .from(schema.scores)
        .where(
          or(
            gt(schema.scores.score, inserted.score),
            and(eq(schema.scores.score, inserted.score), lt(schema.scores.id, inserted.id)),
          ),
        );
      const ranking = await topTen(ctx);
      ctx.invalidateQueries();
      return {
        id: inserted.id,
        position: (aheadRow?.value ?? 0) + 1,
        entries: ranking.entries,
        total: ranking.total,
      };
    },
  }),
} satisfies ActionsModule;
