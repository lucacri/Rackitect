import { expect, it } from "vitest";
import BUILTIN_LIBRARY from "../data/library";
import { PANEL_SIZES } from "../data/constants";
import { deviceFromLib, normalizeState } from "./helpers";
import { faceLines, moduleOf, netPorts } from "./ports";

const lib = (id) => BUILTIN_LIBRARY.find((l) => l.libId === id);
const dev = (id, extra = {}) => ({ ...deviceFromLib(lib(id)), id: "d", ...extra });
// Lines of blocks as port numbers
const nums = (d) => faceLines(d).map((line) => line.map((b) => b.ports.map((p) => p.n)));
// One saved device, round-tripped through load
const load = (d) => normalizeState({ devices: { a: { id: "a", ...d } }, slots: [{ items: [{ id: "a", u: 6 }], spanOf: null }] }).devices.a;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

it("draws a 24-port patch panel as one row, 1-24 left to right", () => {
	const d = dev("patch-panel");
	expect(nums(d)).toEqual([[range(1, 24)]]);
	expect(faceLines(d)[0][0].rows).toBe(1);
});

it("size presets keep port numbers and lay 48 out as two rows of 24", () => {
	const looks = PANEL_SIZES.map(([, n, rows]) =>
		nums(dev("patch-panel", { ports: [{ t: "ethernet", n, s: "" }], face: { rows, mod: 0 } })),
	);
	expect(looks).toEqual([[[range(1, 12)]], [[range(1, 24)]], [[range(1, 24)], [range(25, 48)]]]);
});

it("splits a panel into modules of 6 and names each port's module", () => {
	const d = dev("patch-panel", { face: { rows: 1, mod: 6 } });
	expect(nums(d)).toEqual([[range(1, 6), range(7, 12), range(13, 18), range(19, 24)]]);
	expect(moduleOf(d, 9)).toBe("Module 2 (7-12)");
	expect(moduleOf(dev("patch-panel"), 9)).toBe("");
	expect(moduleOf(dev("uf-usw24p"), 9)).toBe(""); // switches have no modules
});

it("keeps a panel's face through save and load", () => {
	expect(load({ ...lib("patch-panel"), face: { rows: 2, mod: 6 } }).face).toEqual({ rows: 2, mod: 6 });
});

it("draws switches as Ubiquiti does", () => {
	// USW-24-POE: two 12-port blocks, odd on top, then the SFPs stacked
	const sw = faceLines(dev("uf-usw24p"))[0];
	expect(sw.map((b) => [b.ports[0].n, b.ports.length, b.rows])).toEqual([[1, 12, 2], [13, 12, 2], [25, 2, 2]]);
	// UDM-Pro: LAN 1-8 as 2x4, WAN 9 alone, SFP+ 10-11
	expect(nums(dev("uf-udmpro"))).toEqual([[range(1, 8), [9], [10, 11]]]);
	// Pro-Max-16-PoE: one row, two blocks of 8 across the 1G/2.5G split
	const pm = faceLines(dev("uf-pro-max16p"))[0];
	expect(pm.map((b) => [b.ports.map((p) => p.n), b.rows])).toEqual([[range(1, 8), 1], [range(9, 16), 1], [[17, 18], 1]]);
	expect(nums(dev("uf-pro-xg24"))).toEqual([[range(1, 8), range(9, 16), range(17, 24), [25, 26]]]);
});

it("moved UniFi specs keep every old port number", () => {
	// a fixed spec may add ports at the end but never renumbers the old ones
	const old = { ...lib("uf-usw24p"), ports: [{ t: "ethernet", n: 24, s: "1GbE PoE" }, { t: "sfp", n: 2, s: "1GbE" }] };
	const ps = netPorts(load(old));
	expect(ps.length).toBe(26);
	expect(ps[15].poe).toBe("PoE+");
	expect(ps[16].poe).toBe("");
	expect(ps[24].t).toBe("sfp");
});
