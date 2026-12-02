import Peer from "peerjs";
import type { ClientMsg, HostMsg } from "./table";

const PREFIX = "capyverbs";

type Pipe = {
  send: (msg: ClientMsg) => void;
  listen: (handler: (msg: HostMsg) => void) => void;
  close: () => void;
};

let current: Peer | null = null;

function dropCurrent(): void {
  current?.destroy();
  current = null;
}

export function openHost(
  code: string,
  attach: (send: (msg: HostMsg) => void, listen: (handler: (msg: ClientMsg) => void) => void) => void,
): Promise<void> {
  dropCurrent();
  return new Promise((resolve, reject) => {
    const peer = new Peer(`${PREFIX}${code}`, { secure: true });
    current = peer;
    let opened = false;
    const timer = window.setTimeout(() => {
      if (opened) return;
      dropCurrent();
      reject(new Error("No se pudo abrir la sala. Comprueba la conexión y crea otra."));
    }, 12000);
    peer.on("open", () => {
      opened = true;
      window.clearTimeout(timer);
      resolve();
    });
    peer.on("error", (error) => {
      if (opened) return;
      window.clearTimeout(timer);
      dropCurrent();
      reject(
        new Error(
          error.type === "unavailable-id"
            ? "Ese código acaba de usarse. Crea la sala otra vez."
            : "No se pudo abrir la sala. Comprueba la conexión.",
        ),
      );
    });
    peer.on("connection", (conn) => {
      conn.on("open", () => {
        attach(
          (msg) => conn.send(msg),
          (handler) => conn.on("data", (data) => handler(data as ClientMsg)),
        );
      });
    });
  });
}

export function openGuest(code: string): Promise<Pipe> {
  dropCurrent();
  return new Promise((resolve, reject) => {
    const peer = new Peer({ secure: true });
    current = peer;
    let opened = false;
    const fail = (message: string) => {
      if (opened) return;
      window.clearTimeout(timer);
      dropCurrent();
      reject(new Error(message));
    };
    const timer = window.setTimeout(() => fail("No hay ninguna sala con ese código. Quien lo creó tiene que dejar el duelo abierto."), 12000);
    peer.on("open", () => {
      const conn = peer.connect(`${PREFIX}${code}`, { reliable: true });
      conn.on("open", () => {
        opened = true;
        window.clearTimeout(timer);
        resolve({
          send: (msg) => conn.send(msg),
          listen: (handler) => conn.on("data", (data) => handler(data as HostMsg)),
          close: () => conn.close(),
        });
      });
      conn.on("error", () => fail("No hay ninguna sala con ese código. Quien lo creó tiene que dejar el duelo abierto."));
    });
    peer.on("error", (error) => {
      fail(
        error.type === "peer-unavailable"
          ? "No hay ninguna sala con ese código. Quien lo creó tiene que dejar el duelo abierto."
          : "No se pudo entrar. Comprueba la conexión.",
      );
    });
  });
}
