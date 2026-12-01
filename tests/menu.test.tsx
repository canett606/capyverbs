/** @vitest-environment jsdom */
import "fake-indexeddb/auto";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/App";

beforeEach(() => {
  window.location.hash = "#/";
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
    }) as MediaQueryList;
});

afterEach(() => cleanup());

describe("menú de capis", () => {
  it("muestra CapiEuropa junto al resto", async () => {
    render(<App />);
    const europe = await screen.findByRole("link", { name: /CapiEuropa/ });
    expect(europe.getAttribute("href")).toContain("#/europa-inicio");
    expect(screen.getByRole("link", { name: /CapyProvincias/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /CapyRíos/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /CapyCordilleras/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /CapyValencià/ })).toBeTruthy();
  });
});
