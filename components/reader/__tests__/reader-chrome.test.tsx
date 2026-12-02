import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReaderChrome } from "../reader-chrome";

// The same shape as the app layout: a root with the skip link, the header, the main area and the bottom bar.
function frame() {
  const root = document.createElement("div");
  root.innerHTML = '<a href="#main" id="skip">Skip</a><header id="top"><a href="/library">ULM</a></header><div id="main"></div><nav id="bottom"></nav>';
  document.body.appendChild(root);
  return { root, main: root.querySelector("#main") as HTMLElement };
}

describe("ReaderChrome", () => {
  it("makes the app frame around the reader inert while it is open (no focus, skipped by a screen reader) and puts it back on close", () => {
    const { root, main } = frame();
    const { unmount } = render(<ReaderChrome>reading</ReaderChrome>, { container: main });
    for (const id of ["skip", "top", "bottom"]) expect(root.querySelector(`#${id}`)).toHaveAttribute("inert");
    expect(main).not.toHaveAttribute("inert"); // the reader itself stays usable
    unmount();
    for (const id of ["skip", "top", "bottom"]) expect(root.querySelector(`#${id}`)).not.toHaveAttribute("inert");
    root.remove();
  });

  it("leaves something that was already inert as it was", () => {
    const { root, main } = frame();
    root.querySelector("#bottom")!.setAttribute("inert", "");
    const { unmount } = render(<ReaderChrome>reading</ReaderChrome>, { container: main });
    unmount();
    expect(root.querySelector("#bottom")).toHaveAttribute("inert");
    expect(root.querySelector("#top")).not.toHaveAttribute("inert");
    root.remove();
  });

  it("covers the whole screen", () => {
    const { root, main } = frame();
    const r = render(<ReaderChrome>reading</ReaderChrome>, { container: main });
    expect(r.getByTestId("reader-surface").className).toContain("fixed inset-0");
    r.unmount();
    root.remove();
  });
});
