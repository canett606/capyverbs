import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { VariantMode } from "../../shared/types";
import { GuestLink, HostTable, type GuestAsk } from "./table";

export interface DuelMember {
  userId: string;
  nickname: string;
  capybara: string;
  ready: boolean;
  score: number;
  isYou: boolean;
}

export interface DuelSnap {
  roomId: string;
  code: string;
  status: "lobby" | "countdown" | "playing" | "finished" | "expired";
  variantMode: "sheet" | "standard";
  seconds: number;
  serverNow: number;
  deadline: number | null;
  countdownEnds: number | null;
  current: number;
  members: DuelMember[];
  youAnswered: boolean;
  opponentAnswered: boolean;
  prompt: {
    kind: "choice" | "write";
    text: string;
    help?: string;
    placeholder?: string;
    options?: { id: string; label: string }[];
  } | null;
  revealed: null | { display: string; results: { userId: string; correct: boolean; points: number }[] };
  winner: string | "tie" | null;
  nextRoomId: string | null;
  youAreHost: boolean;
}

let client: SupabaseClient | null = null;
let hostTable: HostTable | null = null;
let guestLink: GuestLink | null = null;

function cloud(): boolean {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
}

export function duelConfigured(): boolean {
  return true;
}

function playerId(): string {
  const key = "capyverbs-duel-id";
  const saved = localStorage.getItem(key);
  if (saved) return saved;
  const next = crypto.randomUUID();
  localStorage.setItem(key, next);
  return next;
}

async function asGuest<T>(body: GuestAsk): Promise<T> {
  if (!guestLink) throw new Error("No estás en una sala. Entra otra vez con el código.");
  return guestLink.request(body) as Promise<T>;
}

function supabase(): SupabaseClient {
  if (!cloud()) throw new Error("Configurar conexión online");
  if (!client) {
    client = createClient(import.meta.env.VITE_SUPABASE_URL!, import.meta.env.VITE_SUPABASE_ANON_KEY!, {
      auth: { persistSession: true, autoRefreshToken: true },
    });
  }
  return client;
}

export async function ensureAnon(): Promise<void> {
  const sb = supabase();
  const existing = await sb.auth.getSession();
  if (existing.data.session) return;
  const { error } = await sb.auth.signInAnonymously();
  if (error) throw new Error("No se pudo abrir la sesión anónima. Activa Anonymous sign-ins en Supabase.");
}

async function invoke(action: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  await ensureAnon();
  const { data, error } = await supabase().functions.invoke("duel", { body: { action, ...payload } });
  if (error) {
    const context = error as { context?: Response; message?: string };
    let detail = context.message ?? "Error de duelo";
    if (context.context) {
      try {
        const body = await context.context.clone().json();
        if (body?.error) detail = String(body.error);
      } catch {
        detail = context.message ?? detail;
      }
    }
    throw new Error(detail);
  }
  if (data && typeof data === "object" && "error" in data && data.error) throw new Error(String(data.error));
  return (data ?? {}) as Record<string, unknown>;
}

export async function createRoom(input: { nickname: string; capybara: string; variantMode: string; seconds: number }) {
  if (cloud()) return invoke("create", input) as Promise<{ roomId: string; code: string }>;
  const me = playerId();
  const table = new HostTable(me);
  const mode: VariantMode = input.variantMode === "standard" ? "standard" : "sheet";
  const created = table.authority.create({
    userId: me,
    ip: "local",
    nickname: input.nickname,
    capybara: input.capybara,
    variantMode: mode,
    seconds: input.seconds,
    seed: Date.now() % 1_000_000_000,
  });
  table.note(created.roomId);
  const { openHost } = await import("./peer");
  await openHost(created.code, (send, listen) => table.attach(send, listen));
  hostTable = table;
  guestLink = null;
  return created;
}

export async function joinRoom(input: { code: string; nickname: string; capybara: string }) {
  if (cloud()) return invoke("join", input) as Promise<{ roomId: string }>;
  const me = playerId();
  const { openGuest } = await import("./peer");
  const pipe = await openGuest(input.code);
  const link = new GuestLink(pipe.send, pipe.listen);
  guestLink = link;
  hostTable = null;
  return link.request({
    kind: "join",
    userId: me,
    nickname: input.nickname,
    capybara: input.capybara,
    code: input.code,
  }) as Promise<{ roomId: string }>;
}

export async function setReady(roomId: string) {
  if (cloud()) return invoke("ready", { roomId });
  const me = playerId();
  if (hostTable) {
    hostTable.authority.ready({ userId: me, roomId });
    hostTable.push();
    return;
  }
  await asGuest({ kind: "ready", userId: me, roomId });
}

export async function configureRoom(input: { roomId: string; seconds: number; variantMode: string }) {
  if (cloud()) return invoke("configure", input);
  const me = playerId();
  const mode: VariantMode = input.variantMode === "standard" ? "standard" : "sheet";
  if (hostTable) {
    hostTable.authority.configure({ userId: me, roomId: input.roomId, seconds: input.seconds, variantMode: mode });
    hostTable.push();
    return;
  }
  await asGuest({ kind: "configure", userId: me, roomId: input.roomId, seconds: input.seconds, variantMode: mode });
}

export async function submitAnswer(input: { roomId: string; round: number; answer: string }) {
  if (cloud()) return invoke("submit", input);
  const me = playerId();
  if (hostTable) {
    const result = hostTable.authority.submit({ userId: me, roomId: input.roomId, round: input.round, answer: input.answer });
    hostTable.push();
    return result;
  }
  return asGuest({ kind: "submit", userId: me, roomId: input.roomId, round: input.round, answer: input.answer });
}

export async function advanceRoom(roomId: string) {
  if (cloud()) return invoke("advance", { roomId });
  const me = playerId();
  if (hostTable) {
    hostTable.authority.advance({ userId: me, roomId });
    hostTable.push();
    return;
  }
  await asGuest({ kind: "advance", userId: me, roomId });
}

export async function requestRematch(roomId: string) {
  if (cloud()) return invoke("rematch", { roomId }) as Promise<{ roomId?: string; waiting?: boolean }>;
  const me = playerId();
  if (hostTable) {
    const next = hostTable.authority.rematch({ userId: me, roomId, seed: Date.now() % 1_000_000_000 });
    if (next?.roomId) hostTable.note(next.roomId);
    hostTable.push();
    return next ?? {};
  }
  return asGuest<{ roomId?: string } | null>({ kind: "rematch", userId: me, roomId, seed: Date.now() % 1_000_000_000 }).then(
    (next) => next ?? {},
  );
}

export async function fetchSnapshot(roomId: string): Promise<DuelSnap> {
  if (cloud()) {
    await ensureAnon();
    const { data, error } = await supabase().rpc("duel_snapshot", { p_room: roomId });
    if (error) throw new Error(error.message);
    return data as DuelSnap;
  }
  const me = playerId();
  if (hostTable) return hostTable.authority.snapshot(me, roomId);
  return asGuest<DuelSnap>({ kind: "snapshot", userId: me, roomId });
}

export function subscribeRoom(roomId: string, onTick: (status: string) => void): () => void {
  if (!cloud()) {
    if (guestLink) {
      const previous = guestLink.onSnap;
      guestLink.onSnap = () => onTick("sync");
      return () => {
        if (guestLink) guestLink.onSnap = previous;
      };
    }
    return () => undefined;
  }
  const channel = supabase()
    .channel(`room:${roomId}`, { config: { private: true } })
    .on("postgres_changes", { event: "*", schema: "public", table: "duel_signals", filter: `room_id=eq.${roomId}` }, () =>
      onTick("sync"),
    )
    .on("broadcast", { event: "sync" }, () => onTick("sync"))
    .subscribe((status) => onTick(status));
  return () => {
    void supabase().removeChannel(channel);
  };
}
