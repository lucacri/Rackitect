import { expect, it } from "vitest";
import BUILTIN_LIBRARY from "../data/library";
import { INIT, reducer } from "./AppContext";
import { deviceFromLib, normalizeState } from "./helpers";
import { alignPorts, cableRows, mainPeer, netPorts, setPort, speedTier, speedOf, swapPorts } from "./ports";
import { readShareHash, shareUrl } from "./share";

const lib = (id) => BUILTIN_LIBRARY.find((l) => l.libId === id);
const RID = INIT.racks[0].id;

function rackWith(...libIds) {
	let s = INIT;
	libIds.forEach((id, row) => {
		s = reducer(s, {
			type: "PLACE_DEVICE",
			rackId: RID,
			device: { ...deviceFromLib(lib(id)), id: "d" + row },
			rowIndex: row,
		});
	});
	return s;
}

it("numbers network ports and reads speed and PoE", () => {
	const ports = netPorts(lib("uf-pro-max16p"));
	expect(ports).toHaveLength(18);
	expect(ports[0]).toMatchObject({ n: 1, gbps: 1, poe: "PoE+" });
	expect(ports[12]).toMatchObject({ n: 13, gbps: 2.5, poe: "PoE++" });
	expect(ports[16]).toMatchObject({ n: 17, t: "sfp", gbps: 10, poe: "" });
	expect(netPorts(lib("wyse-5070"))).toHaveLength(2); // USB is not a network port
	expect(speedOf("100Mbps")).toBe(0.1);
	expect(["25GbE", "10GbE", "5GbE", "2.5GbE", "1GbE", "", "100Mbps"].map((s) => speedTier(speedOf(s))))
		.toEqual(["25g", "10g", "5g", "2g5", "1g", "none", "slow"]);
});

it("matches the real UniFi port layouts", () => {
	const xg = netPorts(lib("uf-pro-xg24"));
	expect(xg.map((p) => p.gbps)).toEqual([...Array(8).fill(2.5), ...Array(16).fill(10), 25, 25]);
	expect(xg[24].t).toBe("sfp");
});

it("links both ends and frees old peers when re-linking", () => {
	let c = setPort({}, "a:1", { to: "b:2", label: "uplink" });
	expect(c).toEqual({ "a:1": { to: "b:2", label: "uplink" }, "b:2": { to: "a:1" } });
	c = setPort(c, "c:1", { to: "b:2" }); // b:2 moves to c:1, a:1 keeps only its label
	expect(c).toEqual({ "a:1": { label: "uplink" }, "b:2": { to: "c:1" }, "c:1": { to: "b:2" } });
	c = setPort(c, "b:2", { to: "" });
	expect(c).toEqual({ "a:1": { label: "uplink" } });
	expect(setPort(c, "a:1", { label: "" })).toEqual({});
	expect(setPort({}, "a:1", { to: "a:1" })).toEqual({}); // no self-loop
});

it("sets ports through the reducer, including shelved devices", () => {
	let s = rackWith("uf-pro-xg24", "shelf-1u");
	s = reducer(s, {
		type: "PLACE_ON_SHELF",
		shelfId: "d1",
		device: { ...deviceFromLib(lib("wyse-5070")), id: "w" },
	});
	s = reducer(s, { type: "SET_PORT", key: "d0:1", fields: { to: "w:2" } });
	s = reducer(s, { type: "SET_PORT", key: "d0:3", fields: { label: "BigAss MSI 2.5G" } });
	expect(s.conns).toEqual({
		"d0:1": { to: "w:2" },
		"w:2": { to: "d0:1" },
		"d0:3": { label: "BigAss MSI 2.5G" },
	});
	expect(reducer(s, { type: "SET_PORT", key: "nope:1", fields: { label: "x" } })).toBe(s);
	expect(reducer(s, { type: "SET_PORT", key: "d0:1", fields: { to: "nope:1" } })).toBe(s);
});

it("loads old links without conns, and drops bad or one-way conns", () => {
	const s = rackWith("uf-pro-xg24", "patch-panel");
	const { conns: _c, ...old } = s;
	expect(normalizeState(JSON.parse(JSON.stringify(old))).conns).toEqual({});
	const loaded = normalizeState({
		...old,
		conns: {
			"d0:1": { to: "d1:1", label: "ok" },
			"d1:1": { to: "d0:1" },
			"d0:2": { to: "d1:2" }, // other end does not point back
			"d0:99": { label: "no such port" },
			"gone:1": { label: "no such device" },
			bad: { label: "x" },
		},
	});
	expect(loaded.conns).toEqual({
		"d0:1": { to: "d1:1", label: "ok" },
		"d1:1": { to: "d0:1" },
	});
});

it("fixes devices saved with the old wrong UniFi ports, keeps edited ones", () => {
	const wrong = [
		{ t: "ethernet", n: 8, s: "1GbE PoE+" },
		{ t: "ethernet", n: 8, s: "2.5GbE PoE++" },
		{ t: "sfp", n: 2, s: "10GbE" },
	];
	const s = rackWith("uf-pro-max16p", "uf-pro-max16p");
	const raw = JSON.parse(JSON.stringify(s));
	raw.devices.d0.ports = wrong;
	raw.devices.d1.ports = [{ t: "ethernet", n: 5, s: "1GbE" }];
	const loaded = normalizeState(raw);
	expect(loaded.devices.d0.ports).toEqual(lib("uf-pro-max16p").ports);
	expect(loaded.devices.d1.ports).toEqual([{ t: "ethernet", n: 5, s: "1GbE" }]);
});

it("carries conns through a share link", async () => {
	let s = rackWith("uf-pro-xg24", "patch-panel");
	s = reducer(s, { type: "SET_PORT", key: "d1:5", fields: { to: "d0:5", label: "Office wall" } });
	const url = await shareUrl(s, "https://x.test/");
	expect((await readShareHash(url.slice(url.indexOf("#")))).conns).toEqual(s.conns);
});

it("moves a cable to another port and keeps the far end linked, swapping when taken", () => {
	let c = setPort({}, "sw:20", { to: "pp:3", label: "Cam front" });
	c = setPort(c, "sw:3", { to: "pp:9" });
	c = setPort(c, "sw:3", { g: "cams" });
	c = swapPorts(c, "sw:20", "sw:3");
	expect(c).toEqual({
		"sw:3": { to: "pp:3", label: "Cam front", g: "cams" }, // group stays on the port
		"pp:3": { to: "sw:3" },
		"sw:20": { to: "pp:9" },
		"pp:9": { to: "sw:20" },
	});
	expect(swapPorts(c, "sw:5", "sw:6")).toEqual(c); // both empty: nothing changes
	const ab = setPort({}, "a:1", { to: "a:2" });
	expect(swapPorts(ab, "a:1", "a:2")).toEqual(ab); // a link between the two swapped ports
});

it("lines patch jacks up with switch ports", () => {
	let c = setPort({}, "pp:1", { to: "sw:5" });
	c = setPort(c, "pp:2", { to: "sw:1" });
	c = setPort(c, "pp:3", { to: "sw:3" });
	c = setPort(c, "sw:2", { label: "old" });
	expect(mainPeer(c, "pp")).toEqual({ id: "sw", links: 3, off: 2 });
	c = alignPorts(c, "pp", "sw", 24);
	expect(c["pp:1"].to).toBe("sw:1");
	expect(c["pp:2"].to).toBe("sw:2");
	expect(c["pp:3"].to).toBe("sw:3");
	expect(c["sw:2"]).toEqual({ to: "pp:2" });
	expect(Object.values(c).filter((v) => v.label === "old")).toHaveLength(1); // the label moved, not lost
	expect(mainPeer(c, "pp").off).toBe(0);
});

it("tags ports with groups through the reducer and drops tags of a removed group", () => {
	let s = rackWith("uf-pro-xg24", "patch-panel");
	s = reducer(s, { type: "SET_PORT", key: "d0:1", fields: { g: "cams" } });
	expect(s.conns).toEqual({}); // unknown group
	s = reducer(s, { type: "SET_PORT_GROUPS", groups: [{ id: "cams", name: "Cameras", color: "#ff0000" }] });
	s = [1, 2].reduce((st, n) => reducer(st, { type: "SET_PORT", key: "d0:" + n, fields: { g: "cams" } }), s);
	s = reducer(s, { type: "SET_PORT", key: "d0:1", fields: { to: "d1:7" } });
	s = reducer(s, { type: "SWAP_PORTS", a: "d0:1", b: "d0:2" });
	expect(s.conns).toEqual({ "d0:1": { g: "cams" }, "d0:2": { to: "d1:7", g: "cams" }, "d1:7": { to: "d0:2" } });
	expect(reducer(s, { type: "SWAP_PORTS", a: "d0:1", b: "d0:99" })).toBe(s);
	s = reducer(s, { type: "ALIGN_PORTS", devId: "d1", peerId: "d0" });
	expect(s.conns["d1:7"].to).toBe("d0:7");
	s = reducer(s, { type: "SET_PORT_GROUPS", groups: [] });
	expect(s.conns).toEqual({ "d0:7": { to: "d1:7" }, "d1:7": { to: "d0:7" } });
});

it("loads groups and keeps old links without groups unchanged", async () => {
	let s = rackWith("uf-pro-xg24", "patch-panel");
	s = reducer(s, { type: "SET_PORT", key: "d1:5", fields: { to: "d0:5", label: "Office wall" } });
	const { portGroups: _g, ...old } = s; // a link made before groups existed
	const loaded = normalizeState(JSON.parse(JSON.stringify(old)));
	expect(loaded.conns).toEqual(s.conns);
	expect(loaded.portGroups).toEqual([]);
	const raw = {
		...old,
		portGroups: [{ id: "ap", name: "APs", color: "#00ff00" }, { id: "ap" }, { name: "no id" }],
		conns: { ...old.conns, "d0:9": { g: "ap" }, "d0:10": { g: "gone" } },
	};
	const withGroups = normalizeState(raw);
	expect(withGroups.portGroups).toEqual([{ id: "ap", name: "APs", color: "#00ff00" }]);
	expect(withGroups.conns["d0:9"]).toEqual({ g: "ap" });
	expect(withGroups.conns["d0:10"]).toBeUndefined();
	const url = await shareUrl(withGroups, "https://x.test/");
	const back = await readShareHash(url.slice(url.indexOf("#")));
	expect([back.portGroups, back.conns]).toEqual([withGroups.portGroups, withGroups.conns]);
});

it("lists each cable once for the print sheet, in device order", () => {
	const sw = { id: "sw", name: "Switch", ports: [{ t: "ethernet", n: 4, s: "1GbE" }] };
	const pp = { id: "pp", name: "Patch", ports: [{ t: "ethernet", n: 4, s: "" }] };
	let c = setPort({}, "pp:2", { to: "sw:1", label: "Office" });
	c = setPort(c, "sw:3", { label: "Camera" });
	expect(cableRows(c, [sw, pp])).toEqual([
		{ key: "sw:1", from: { name: "Switch", n: 1, label: "" }, to: { name: "Patch", n: 2, label: "Office" }, g: undefined },
		{ key: "sw:3", from: { name: "Switch", n: 3, label: "Camera" }, to: null, g: undefined },
	]);
	expect(cableRows(c, [pp], [sw, pp])[0].to.name).toBe("Switch"); // far end in another rack

});

it("linking a computer port to a jack cables the jack's back and keeps its front cord, even an installed one", () => {
	let s = rackWith("patch-panel", "uf-usw24p", "wyse-5070");
	s = reducer(s, { type: "SET_PORT", key: "d0:1", fields: { to: "d1:1" } });
	s = reducer(s, { type: "SET_PORT", key: "d0:1", fields: { done: true } });
	s = reducer(s, { type: "SET_PORT", key: "d2:2", fields: { to: "d0:1", label: "wyse" } });
	expect(s.conns["d0:1"]).toEqual({ to: "d1:1", done: true, back: "d2:2" });
	expect(s.conns["d2:2"]).toEqual({ to: "d0:1", label: "wyse" });
	expect(cableRows(s.conns, Object.values(s.devices)).map((r) => [r.from.name, r.from.n, r.to?.name, r.to?.n])).toEqual([
		[s.devices.d0.name, 1, s.devices.d1.name, 1],
		[s.devices.d0.name, 1, s.devices.d2.name, 2],
	]);
	// from the jack side, and only a panel takes a back link
	s = reducer(s, { type: "SET_PORT", key: "d0:2", fields: { back: "d2:1" } });
	expect(s.conns["d2:1"]).toEqual({ to: "d0:2" });
	expect(reducer(s, { type: "SET_PORT", key: "d1:3", fields: { back: "d2:1" } })).toBe(s);
	expect(normalizeState(JSON.parse(JSON.stringify(s))).conns).toEqual(s.conns);
});
