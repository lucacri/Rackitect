import { expect, it } from "vitest";
import BUILTIN_LIBRARY from "../data/library";
import { deviceFromLib, normalizeState } from "./helpers";
import { normalizeConns, setPort, swapPorts } from "./ports";
import { RACK_MM, ROLE_COLORS, cableList, groupCodes, wireView, cableSide, messyCables, portSpots, powerCords } from "./wires";

const dev = (libId, id) => ({ ...deviceFromLib(BUILTIN_LIBRARY.find((l) => l.libId === libId)), id });
const devs = [dev("uf-usw24p", "sw"), dev("uf-udmpro", "gw"), dev("patch-panel", "pp"), dev("1u-server", "srv")];
const byId = Object.fromEntries(devs.map((d) => [d.id, d]));
const link = (a, b, extra = {}) => ({ [a]: { to: b, ...extra }, [b]: { to: a, ...extra } });

it("derives the side: front faces together are front, a computer end is back, a panel follows the other end", () => {
	const conns = {};
	expect(cableSide(conns, byId, "sw:1", "gw:1")).toBe("front");
	expect(cableSide(conns, byId, "pp:1", "sw:2")).toBe("front");
	expect(cableSide(conns, byId, "pp:2", "srv:1")).toBe("back");
	expect(cableSide(conns, byId, "sw:3", "srv:2")).toBe("back");
});

it("a saved override wins over the derived side", () => {
	expect(cableSide(link("sw:1", "gw:1", { side: "back" }), byId, "sw:1", "gw:1")).toBe("back");
});

it("lists each cable once with its role colour, a group colour first, and wall runs behind labelled jacks (unpatched stubs in front)", () => {
	const conns = {
		...link("pp:1", "sw:1"),
		"pp:1": { to: "sw:1", label: "office" },
		...link("sw:25", "gw:10"),
		...link("pp:2", "srv:1"),
		"pp:2": { to: "srv:1", label: "rack run" }, // its back is the server cable: no wall run
		"pp:3": { label: "attic cam" },
		"sw:5": { to: "srv:2", g: "cams" },
		"srv:2": { to: "sw:5" },
	};
	const state = { conns, portGroups: [{ id: "cams", name: "Cams", color: "#123456" }] };
	const got = cableList(state, byId).map(({ a, b, side, color }) => [a, b ?? null, side, color]);
	expect(got).toEqual([
		["pp:1", "sw:1", "front", ROLE_COLORS.patch],
		["pp:1", null, "back", ROLE_COLORS.wall],
		["gw:10", "sw:25", "front", ROLE_COLORS.uplink],
		["pp:2", "srv:1", "back", ROLE_COLORS.patch],
		["pp:3", null, "back", ROLE_COLORS.wall],
		["pp:3", null, "front", ROLE_COLORS.unpatched], // labelled, no front cord: unpatched stub
		["srv:2", "sw:5", "back", "#123456"],
	]);
});

it("places ports like the faceplate: switches down then across, below the name, inside the tile", () => {
	const ppm = 600 / RACK_MM;
	const s = portSpots(byId.sw, 600, 54, ppm);
	// USW-24-POE: two rows; port 1 above 2, port 3 right of 1
	expect(s[1].x).toBe(s[2].x);
	expect(s[2].y).toBeGreaterThan(s[1].y);
	expect(s[3].x).toBeGreaterThan(s[1].x);
	expect(s[3].y).toBe(s[1].y);
	for (const p of Object.values(s)) {
		expect(p.y - p.s / 2).toBeGreaterThanOrEqual(22);
		expect(p.y + p.s / 2).toBeLessThanOrEqual(54);
		expect(p.x + p.s / 2).toBeLessThanOrEqual(600);
	}
	// a patch panel is one row, numbered left to right
	const pp = portSpots(byId.pp, 600, 54, ppm);
	expect(new Set(Object.values(pp).map((p) => p.y)).size).toBe(1);
	expect(pp[24].x).toBeGreaterThan(pp[1].x);
});

it("draws to scale: the same mm lands on the same pixel whatever the rack's width", () => {
	const at = (d, n, w) => portSpots(d, w, 54, w / RACK_MM)[n].x / (w / RACK_MM); // mm from the left rail
	expect(at(byId.sw, 7, 600)).toBeCloseTo(at(byId.sw, 7, 900));
	// 24-port panel in modules of 6, centred: 16 mm pitch
	const pp = dev("patch-panel", "pp6");
	pp.face = { rows: 1, mod: 6 };
	expect(at(pp, 2, 600) - at(pp, 1, 600)).toBeCloseTo(16);
	expect(at(pp, 7, 600) - at(pp, 6, 600)).toBeCloseTo(24); // module gap
	// the 325 mm Pro Max 16 sits centred, screen on the left: its port 1 about five panel jacks right of jack 1
	const pm = dev("uf-pro-max16p", "pm");
	const off = (at(pm, 1, 600) - at(pp, 1, 600)) / 16;
	expect(off).toBeGreaterThan(4.5);
	expect(off).toBeLessThan(5.2);
});

it("shrinks ports to fit a narrow tile", () => {
	const ppm = 600 / RACK_MM;
	const half = portSpots(byId.sw, 300, 54, ppm); // a half-width device with 26 ports
	const xs = Object.values(half).map((p) => p.x);
	expect(Math.min(...xs)).toBeGreaterThan(0);
	expect(Math.max(...xs)).toBeLessThan(300);
});

it("flags slanted and crossing front cables, not straight or end-sharing ones", () => {
	const lines = [
		{ key: "straight", x1: 10, y1: 0, x2: 10, y2: 50 },
		{ key: "slant", x1: 20, y1: 0, x2: 60, y2: 50 },
		{ key: "cross", x1: 60, y1: 0, x2: 20, y2: 50 },
		{ key: "touch", x1: 10, y1: 50, x2: 12, y2: 90 }, // shares straight's end
	];
	const { slanted, crossing } = messyCables(lines);
	expect([...slanted].sort()).toEqual(["cross", "slant"]);
	expect([...crossing].sort()).toEqual(["cross", "slant"]);
});

it("runs power cords to the nearest PDU or UPS", () => {
	const pdu = dev("pdu", "pdu");
	const ups = dev("ups", "ups");
	const rows = [
		{ id: "pdu", dev: pdu, row: 0 },
		{ id: "sw", dev: byId.sw, row: 1 },
		{ id: "pp", dev: byId.pp, row: 2 }, // passive: no cord
		{ id: "srv", dev: byId.srv, row: 9 },
		{ id: "ups", dev: ups, row: 10 },
	];
	expect(powerCords(rows)).toEqual([
		{ id: "sw", to: "pdu" },
		{ id: "srv", to: "ups" },
	]);
	expect(powerCords(rows.filter((r) => r.dev.cat !== "power"))).toEqual([]);
});

it("keeps a side override on both ends, moves it with the cable, drops it on relink", () => {
	let c = setPort({}, "sw:1", { to: "gw:1" });
	c = setPort(c, "sw:1", { side: "back" });
	expect(c).toEqual(link("sw:1", "gw:1", { side: "back" }));
	const moved = swapPorts(c, "sw:1", "sw:4");
	expect(moved["sw:4"]).toEqual({ to: "gw:1", side: "back" });
	expect(moved["gw:1"]).toEqual({ to: "sw:4", side: "back" });
	c = setPort(c, "sw:1", { side: "" });
	expect(c).toEqual(link("sw:1", "gw:1"));
	c = setPort(setPort(c, "sw:1", { side: "front" }), "sw:1", { to: "gw:2" });
	expect(c).toEqual(link("sw:1", "gw:2"));
	expect(setPort({}, "sw:1", { side: "back" })).toEqual({}); // no cable, no side
});

it("loads old conns unchanged and keeps only matching, valid overrides", () => {
	const state = { devices: byId };
	const old = { ...link("sw:1", "gw:1"), "pp:3": { label: "attic cam" } };
	expect(normalizeConns(old, state)).toEqual(old);
	const saved = { ...link("sw:1", "gw:1", { side: "back" }), ...link("sw:2", "gw:2", { side: "sideways" }) };
	saved["sw:3"] = { to: "gw:3", side: "back" };
	saved["gw:3"] = { to: "sw:3", side: "front" };
	expect(normalizeConns(saved, state)).toEqual({
		...link("sw:1", "gw:1", { side: "back" }),
		...link("sw:2", "gw:2"),
		...link("sw:3", "gw:3"),
	});
});

it("gives each port group a short unique code for cable ends", () => {
	const g = (id, name) => ({ id, name, color: "#000000" });
	expect(groupCodes([g("a", "Cameras (yellow)"), g("b", "Wall data"), g("c", "Wi-Fi / PoE"), g("d", "Cams 2")])).toEqual({
		a: "C",
		b: "W",
		c: "WI",
		d: "CA",
	});
	expect(groupCodes([g("a", "AP"), g("b", "AP"), g("c", "A"), g("d", "")])).toEqual({ a: "A", b: "AP", c: "A2", d: "?" });
});

it("splits the back view into Ethernet, power or both", () => {
	expect(wireView("front")).toEqual({ side: "front", eth: true, power: false });
	expect(wireView("back-eth")).toEqual({ side: "back", eth: true, power: false });
	expect(wireView("back-power")).toEqual({ side: "back", eth: false, power: true });
	expect(wireView("back-both")).toEqual({ side: "back", eth: true, power: true });
});

it("draws a narrow device against the rail it is mounted on, plus its shift", () => {
	const at = (d) => portSpots(d, 450, 54, 1)[1].x; // 1 px per mm
	const pm = dev("uf-pro-max16p", "pm");
	const centred = at(pm);
	const free = 450 - 325.1;
	expect(at({ ...pm, mount: { align: "left", mm: 0 } })).toBeCloseTo(centred - free / 2);
	expect(at({ ...pm, mount: { align: "right", mm: 0 } })).toBeCloseTo(centred + free / 2);
	expect(at({ ...pm, mount: { align: "left", mm: 5 } })).toBeCloseTo(centred - free / 2 + 5);
});

it("keeps a device's mount through a save, and stores nothing for centred", () => {
	const plan = (mount) => ({ racks: [{ id: "r", size: 2, slots: [{ items: [{ id: "pm" }] }, { items: [] }] }],
		devices: { pm: { ...dev("uf-pro-max16p", "pm"), mount } } });
	expect(normalizeState(plan({ align: "left", mm: 3 })).devices.pm.mount).toEqual({ align: "left", mm: 3 });
	expect(normalizeState(plan({ align: "center", mm: 0 })).devices.pm).not.toHaveProperty("mount");
	expect(normalizeState(plan({ align: "sideways", mm: 999 })).devices.pm.mount).toEqual({ align: "center", mm: 200 });
});

it("an installed (done) cable keeps the flag on both ends, survives a load, and is not moved", () => {
	let c = setPort(link("pp:1", "sw:1"), "pp:1", { done: true });
	expect(c["pp:1"].done && c["sw:1"].done).toBe(true);
	const state = { devices: Object.fromEntries(devs.map((d) => [d.id, d])), racks: [], portGroups: [] };
	expect(normalizeConns(c, state)["sw:1"].done).toBe(true);
	expect(normalizeConns({ ...c, "sw:1": { to: "pp:1" } }, state)["pp:1"].done).toBeUndefined(); // one-sided flag is dropped
	expect(swapPorts(c, "sw:1", "sw:2")).toBe(c); // stays put
	expect(cableList({ conns: c }, byId).find((x) => x.b)?.done).toBe(true);
	c = setPort(c, "pp:1", { done: false });
	expect(c["pp:1"].done ?? c["sw:1"].done).toBeUndefined();
	c = setPort(setPort(c, "pp:1", { done: true }), "pp:1", { to: "sw:3" }); // a relink is a new cable
	expect(c["pp:1"].done ?? c["sw:3"].done).toBeUndefined();
});

it("a run behind a jack keeps the jack's front cord: both are drawn, jack end first, no wall stub", () => {
	const conns = {
		"pp:1": { to: "sw:1", back: "srv:1", label: "rack run", g: "rack" },
		"sw:1": { to: "pp:1" },
		"srv:1": { to: "pp:1" },
	};
	const state = { conns, portGroups: [{ id: "rack", name: "Rack", color: "#654321" }] };
	const got = cableList(state, byId).map(({ a, b, side, role, color }) => [a, b ?? null, side, role, color]);
	expect(got).toEqual([
		["pp:1", "sw:1", "front", "patch", "#654321"],
		["pp:1", "srv:1", "back", "device", "#654321"],
	]);
});

it("back links survive a reload only when both ends agree; old plans load unchanged", () => {
	const state = { devices: byId, portGroups: [] };
	const good = { "pp:1": { to: "sw:1", back: "srv:1" }, "sw:1": { to: "pp:1" }, "srv:1": { to: "pp:1" } };
	expect(normalizeConns(good, state)).toEqual(good);
	const bad = { "pp:1": { back: "srv:1" }, "srv:1": { to: "pp:2" }, "pp:2": { label: "x" } };
	expect(normalizeConns(bad, state)).toEqual({ "pp:2": { label: "x" } });
	const old = link("pp:2", "srv:2");
	expect(normalizeConns(old, state)).toEqual(old);
});

it("setPort back: links the device, frees its old link, keeps the jack front; unlinking from the device clears back", () => {
	let c = { ...link("pp:1", "sw:1", { done: true }), ...link("srv:1", "sw:2") };
	c = setPort(c, "pp:1", { back: "srv:1" });
	expect(c["pp:1"]).toEqual({ to: "sw:1", done: true, back: "srv:1" });
	expect(c["srv:1"]).toEqual({ to: "pp:1" });
	expect(c["sw:2"]).toBeUndefined();
	c = setPort(c, "srv:1", { side: "front", done: true }); // not a patch cord: ignored
	expect(c["pp:1"]).toEqual({ to: "sw:1", done: true, back: "srv:1" });
	c = setPort(c, "srv:1", { to: "" });
	expect(c["pp:1"]).toEqual({ to: "sw:1", done: true });
	expect(c["srv:1"]).toBeUndefined();
	// relinking the jack's front leaves the back alone
	c = setPort(setPort(c, "pp:1", { back: "srv:2" }), "pp:1", { to: "sw:3" });
	expect(c["pp:1"]).toEqual({ to: "sw:3", back: "srv:2" });
	expect(swapPorts(c, "pp:1", "pp:2")["pp:2"]).toEqual({ to: "sw:3", back: "srv:2" });
	expect(swapPorts(c, "pp:1", "pp:2")["srv:2"]).toEqual({ to: "pp:2" });
});
