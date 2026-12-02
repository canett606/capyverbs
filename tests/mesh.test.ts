import { describe, expect, it } from "vitest";
import { GuestLink, HostTable, type ClientMsg, type HostMsg } from "../src/duel/table";

function wire(host: HostTable) {
  let toGuest: ((msg: HostMsg) => void) | null = null;
  let toHost: ((msg: ClientMsg) => void) | null = null;
  host.attach(
    (msg) => toGuest?.(msg),
    (handler) => {
      toHost = handler;
    },
  );
  const guest = new GuestLink(
    (msg) => toHost?.(msg),
    (handler) => {
      toGuest = handler;
    },
  );
  return guest;
}

describe("duelo entre dos móviles", () => {
  it("une al segundo jugador con el código y le enseña la sala", async () => {
    const host = new HostTable("ana", () => 1_000_000, () => 0.1);
    const created = host.authority.create({
      userId: "ana",
      ip: "local",
      nickname: "Ana",
      capybara: "cocoa",
      variantMode: "sheet",
      seconds: 20,
      seed: 4,
    });
    host.note(created.roomId);
    const guest = wire(host);
    const joined = (await guest.request({
      kind: "join",
      userId: "ben",
      nickname: "Ben",
      capybara: "moss",
      code: created.code,
    })) as { roomId: string };
    const snap = (await guest.request({ kind: "snapshot", userId: "ben", roomId: joined.roomId })) as {
      members: { nickname: string }[];
      code: string;
    };
    expect(joined.roomId).toBe(created.roomId);
    expect(snap.code).toBe(created.code);
    expect(snap.members.map((member) => member.nickname).sort()).toEqual(["Ana", "Ben"]);
  });

  it("rechaza un código que nadie ha creado", async () => {
    const host = new HostTable("ana", () => 1_000_000, () => 0.2);
    const guest = wire(host);
    await expect(
      guest.request({ kind: "join", userId: "ben", nickname: "Ben", capybara: "moss", code: "NOEXIST" }),
    ).rejects.toThrow(/no válido/i);
  });
});
