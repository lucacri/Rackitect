import { expect, it } from "vitest";
import BUILTIN_LIBRARY from "../data/library";
import { deviceFromLib, normalizeState } from "./helpers";
import { cableSchedule, scheduleMarkdown } from "./schedule";

const dev = (libId, id, extra = {}) => ({ ...deviceFromLib(BUILTIN_LIBRARY.find((l) => l.libId === libId)), id, ...extra });
const state = normalizeState({
	devices: {
		pp: dev("patch-panel", "pp", { face: { rows: 1, mod: 6 } }),
		sw: dev("uf-pro-max16p", "sw"),
		gw: dev("uf-udmpro", "gw"),
		pc: dev("wyse-5070", "pc", { name: "bigasspva (tower)", u: 3 }),
	},
	racks: [{ id: "r", name: "Rack 1", size: 4, slots: [{ items: [{ id: "pp" }] }, { items: [{ id: "sw" }] }, { items: [{ id: "gw" }] }, { items: [{ id: "pc", u: 3 }] }] }],
	portGroups: [{ id: "cam", name: "Cameras", color: "#000000" }],
	conns: {
		"pp:1": { to: "sw:1", label: "Camera: door", g: "cam", done: true },
		"sw:1": { to: "pp:1", done: true },
		"pp:2": { to: "sw:2", back: "pc:2", label: "Rack: pc" },
		"sw:2": { to: "pp:2" },
		"pc:2": { to: "pp:2", label: "eth10: fast NIC" },
		"pp:3": { label: "Wall: TV - unpatched, waits for Pro Max 3" },
		"sw:3": { label: "reserved: TV (2.5G)", g: "cam" },
		"sw:17": { to: "gw:11", label: "Uplink: DAC" },
		"gw:11": { to: "sw:17" },
	},
});

it("builds panel, direct-link and switch tables with status words and group letters", () => {
	const [panel, direct, sw, gw] = cableSchedule(state);
	expect(panel.rows.slice(0, 4)).toEqual([
		{ jack: 1, module: "1", back: "wall run", front: "USW-Pro-Max-16-PoE 1 · 1G PoE+", group: "C", label: "Camera: door", status: "installed" },
		{ jack: 2, module: "1", back: "bigasspva eth10 2.5G", front: "USW-Pro-Max-16-PoE 2 · 1G PoE+", group: "", label: "Rack: pc", status: "to cable" },
		{ jack: 3, module: "1", back: "wall run", front: "", group: "", label: "Wall: TV", status: "unpatched (waits for Pro Max 3)" },
		{ jack: 4, module: "1", back: "", front: "", group: "", label: "", status: "free" },
	]);
	expect(direct.rows).toEqual([
		expect.objectContaining({ from: "USW-Pro-Max-16-PoE port 17 SFP 10G", to: "UDM-Pro port 11 SFP 10G", type: "DAC", status: "to cable" }),
	]);
	expect(sw.rows[1].lands).toBe("Panel U1 jack 2: Rack: pc (bigasspva eth10 2.5G)");
	expect(sw.rows[2]).toMatchObject({ lands: "", status: "reserved: TV (2.5G)", group: "C" });
	expect(sw.rows[4].status).toBe("free");
	expect(gw.title).toMatch(/^UDM-Pro/);
	const md = scheduleMarkdown(state, "2026-12-01");
	expect(md).toContain("| 3 | 1 | wall run |  |  | Wall: TV | unpatched (waits for Pro Max 3) |");
	expect(md).toContain("Group letters: C = Cameras.");
});
