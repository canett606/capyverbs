import { DuelAuthority, DuelError } from "../../shared/duel";
import { buildDuelQuestions } from "../../shared/questions";
import type { PublicSnapshot } from "../../shared/duel";
import type { VariantMode } from "../../shared/types";

export type GuestAsk =
  | { kind: "join"; userId: string; nickname: string; capybara: string; code: string }
  | { kind: "ready"; userId: string; roomId: string }
  | { kind: "configure"; userId: string; roomId: string; seconds: number; variantMode: VariantMode }
  | { kind: "submit"; userId: string; roomId: string; round: number; answer: string }
  | { kind: "advance"; userId: string; roomId: string }
  | { kind: "rematch"; userId: string; roomId: string; seed: number }
  | { kind: "snapshot"; userId: string; roomId: string };

export type ClientMsg = GuestAsk & { req: string };

export type HostMsg =
  | { kind: "result"; req: string; ok: true; data: unknown }
  | { kind: "result"; req: string; ok: false; error: string }
  | { kind: "snap"; snap: PublicSnapshot };

export class HostTable {
  readonly authority: DuelAuthority;
  private links: Array<{ userId: string | null; send: (msg: HostMsg) => void }> = [];
  private known = new Set<string>();

  constructor(
    readonly userId: string,
    now: () => number = () => Date.now(),
    random: () => number = Math.random,
  ) {
    this.authority = new DuelAuthority(now, random, (seed, mode) => buildDuelQuestions(seed, mode, 10));
  }

  attach(send: (msg: HostMsg) => void, listen: (handler: (msg: ClientMsg) => void) => void): void {
    const link = { userId: null as string | null, send };
    this.links.push(link);
    listen((msg) => {
      try {
        if (msg.kind === "join") link.userId = msg.userId;
        const data = this.apply(msg);
        link.send({ kind: "result", req: msg.req, ok: true, data });
        this.push();
      } catch (error) {
        const message = error instanceof DuelError || error instanceof Error ? error.message : "No se pudo completar el duelo";
        link.send({ kind: "result", req: msg.req, ok: false, error: message });
      }
    });
  }

  note(roomId: string): void {
    this.known.add(roomId);
  }

  push(): void {
    for (const link of this.links) {
      if (!link.userId) continue;
      for (const roomId of this.known) {
        try {
          link.send({ kind: "snap", snap: this.authority.snapshot(link.userId, roomId) });
        } catch {
          // Esa sala no es de este jugador.
        }
      }
    }
  }

  private apply(msg: ClientMsg): unknown {
    if (msg.kind === "join") {
      const joined = this.authority.join({
        userId: msg.userId,
        ip: "peer",
        code: msg.code,
        nickname: msg.nickname,
        capybara: msg.capybara,
      });
      this.known.add(joined.roomId);
      return joined;
    }
    if (msg.kind === "ready") return this.authority.ready({ userId: msg.userId, roomId: msg.roomId });
    if (msg.kind === "configure") {
      return this.authority.configure({
        userId: msg.userId,
        roomId: msg.roomId,
        seconds: msg.seconds,
        variantMode: msg.variantMode,
      });
    }
    if (msg.kind === "submit") {
      return this.authority.submit({ userId: msg.userId, roomId: msg.roomId, round: msg.round, answer: msg.answer });
    }
    if (msg.kind === "advance") return this.authority.advance({ userId: msg.userId, roomId: msg.roomId });
    if (msg.kind === "rematch") {
      const next = this.authority.rematch({ userId: msg.userId, roomId: msg.roomId, seed: msg.seed });
      if (next?.roomId) this.known.add(next.roomId);
      return next;
    }
    return this.authority.snapshot(msg.userId, msg.roomId);
  }
}

export class GuestLink {
  private waiters = new Map<string, { resolve: (data: unknown) => void; reject: (error: Error) => void }>();
  onSnap: ((snap: PublicSnapshot) => void) | null = null;

  constructor(private sendRaw: (msg: ClientMsg) => void, listen: (handler: (msg: HostMsg) => void) => void) {
    listen((msg) => {
      if (msg.kind === "snap") {
        this.onSnap?.(msg.snap);
        return;
      }
      const waiter = this.waiters.get(msg.req);
      if (!waiter) return;
      this.waiters.delete(msg.req);
      if (msg.ok) waiter.resolve(msg.data);
      else waiter.reject(new Error(msg.error));
    });
  }

  request(body: GuestAsk): Promise<unknown> {
    const req = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(req);
        reject(new Error("La sala no responde. Quien creó el código tiene que seguir en el duelo."));
      }, 8000);
      this.waiters.set(req, {
        resolve: (data) => {
          clearTimeout(timer);
          resolve(data);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.sendRaw({ ...body, req } as ClientMsg);
    });
  }
}
