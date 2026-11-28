import { expect, it } from "vitest";
import BUILTIN_LIBRARY from "../data/library";
import { INIT, reducer } from "./AppContext";
import { deviceFromLib, normalizeState } from "./helpers";
import { netPorts, setPort, speedTier, speedOf } from "./ports";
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
