import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopMenusBridge } from "@/app/desktop";
import type { AppContext } from "@/app/context";
import { closeMenu, closeMenuOnBlur, isMenuOpen, openMenu } from "@/ui/menu";
import { attachKeyboard } from "@/ui/keyboard";

const { menus, dialogOpen } = vi.hoisted(() => ({
  menus: {
    popup: vi.fn<DesktopMenusBridge["popup"]>(),
    dismiss: vi.fn<DesktopMenusBridge["dismiss"]>(),
  },
  dialogOpen: vi.fn<() => boolean>(),
}));

vi.mock("@/app/desktop", () => ({ desktopBridge: { menus } }));
vi.mock("@/ui/dialogs", () => ({ isDialogOpen: dialogOpen }));

describe("native popup menus", () => {
  let host: { inert: boolean };
  let results: Array<(id: string | null) => void>;

  beforeEach(() => {
    vi.clearAllMocks();
    host = { inert: false };
    results = [];
    vi.stubGlobal("document", { getElementById: () => host });
    dialogOpen.mockReturnValue(false);
    menus.popup.mockImplementation(() => new Promise((resolve) => results.push(resolve)));
    menus.dismiss.mockResolvedValue(undefined);
  });

  afterEach(() => {
    closeMenu();
    for (const resolve of results) resolve(null);
    vi.unstubAllGlobals();
  });

  it("serializes only native-safe menu descriptors and runs the chosen callback once after native blur", async () => {
    const enabled = vi.fn();
    const disabled = vi.fn();
    openMenu(200, 300, [
      { separator: true },
      { header: "Connector" },
      { label: "Rename", shortcut: "R", checked: true, run: enabled },
      { separator: true },
      { separator: true },
      { label: "Delete", disabled: true, checked: false, run: disabled },
      { separator: true },
    ]);
    const request = menus.popup.mock.calls[0]![0];
    expect(request.requestId).not.toBe("");
    expect(request).toEqual({
      requestId: request.requestId,
      x: 200,
      y: 300,
      items: [
        { type: "header", label: "Connector" },
        { type: "action", id: "1", label: "Rename", enabled: true, shortcut: "R", checked: true },
        { type: "separator" },
        { type: "action", id: "3", label: "Delete", enabled: false, checked: false },
      ],
    });
    expect(isMenuOpen()).toBe(true);
    closeMenuOnBlur();
    expect(menus.dismiss).not.toHaveBeenCalled();
    results[0]!("1");
    await Promise.resolve();
    expect(enabled).toHaveBeenCalledOnce();
    expect(disabled).not.toHaveBeenCalled();
    expect(isMenuOpen()).toBe(false);
  });

  it("dismisses a superseded request and ignores its late result", async () => {
    const before = vi.fn();
    const after = vi.fn();
    openMenu(0, 0, [{ label: "Same", run: before }]);
    const oldRequest = menus.popup.mock.calls[0]![0].requestId;
    openMenu(0, 0, [
      { label: "Same", run: after },
      { label: "Same", run: before },
    ]);
    expect(menus.dismiss).toHaveBeenCalledExactlyOnceWith(oldRequest);
    const next = menus.popup.mock.calls[1]![0];
    expect(next.requestId).not.toBe(oldRequest);
    expect(next.items.map((item) => item.type === "action" && item.id)).toEqual(["0", "1"]);
    results[0]!("0");
    await Promise.resolve();
    expect(before).not.toHaveBeenCalled();
    expect(isMenuOpen()).toBe(true);
    results[1]!("0");
    await Promise.resolve();
    expect(after).toHaveBeenCalledOnce();
    expect(isMenuOpen()).toBe(false);
  });

  it("discards results after dismissal or an intervening input lock and never runs disabled items", async () => {
    const action = vi.fn();
    openMenu(0, 0, [{ label: "Delete", run: action }]);
    closeMenu();
    results[0]!("0");
    await Promise.resolve();
    openMenu(0, 0, [{ label: "Delete", run: action, disabled: true }]);
    results[1]!("0");
    await Promise.resolve();
    openMenu(0, 0, [{ label: "Delete", run: action }]);
    host.inert = true;
    results[2]!("0");
    await Promise.resolve();
    expect(isMenuOpen()).toBe(false);
    expect(action).not.toHaveBeenCalled();
    openMenu(0, 0, [{ label: "Delete", run: action }]);
    expect(menus.popup).toHaveBeenCalledTimes(3);
  });

  it("does not run a sheet shortcut while the native menu owns the keyboard", () => {
    let keydown: ((event: KeyboardEvent) => void) | undefined;
    vi.stubGlobal("window", {
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) => {
        keydown = listener;
      },
    });
    const matchShortcut = vi.fn();
    const app = { commands: { matchShortcut } } as unknown as AppContext;
    attachKeyboard(app);
    openMenu(0, 0, [{ label: "Rename", run: vi.fn() }]);
    const stopImmediatePropagation = vi.fn();
    const preventDefault = vi.fn();
    keydown?.({ key: "Delete", stopImmediatePropagation, preventDefault } as unknown as KeyboardEvent);
    expect(matchShortcut).not.toHaveBeenCalled();
    expect(stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it("rejects popup actions when a modal has taken over the editor", async () => {
    const action = vi.fn();
    openMenu(0, 0, [{ label: "Rename", run: action }]);
    dialogOpen.mockReturnValue(true);
    results[0]!("0");
    await Promise.resolve();
    expect(action).not.toHaveBeenCalled();
    expect(isMenuOpen()).toBe(false);
    openMenu(0, 0, [{ label: "Rename", run: action }]);
    expect(menus.popup).toHaveBeenCalledOnce();
  });
});
