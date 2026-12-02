// Network ports and cabling. A device's network ports are numbered 1..N in the
// order of its port groups (UniFi numbers its faceplates the same way).
// state.conns: { "devId:n": { label?, to?: "devId:n", g?: groupId, side?: "front"|"back" } }, `to` always set on both ends.
// side: the cable's drawn side when the user overrode it (see state/wires.js), set on both ends.
// done: true when the cable is installed for real (do not move it), set on both ends; moves and relinks skip it.
// label and to are the cable (they move with it); g is the port's group (it stays on the port).
// state.portGroups: [{ id, name, color }]
// shortcut: links follow port numbers, so reordering a device's port groups moves them; store a port id if that bites.

import BUILTIN_LIBRARY from "../data/library";

const NET = new Set(["ethernet", "sfp", "qsfp", "ipmi"]);

// "2.5GbE PoE++" -> 2.5, "100Mbps" -> 0.1, "" -> 0
export function speedOf(s = "") {
	const m = /([\d.]+)\s*([GM])/i.exec(s);
	if (!m) return 0;
	return m[2].toUpperCase() === "G" ? +m[1] : +m[1] / 1000;
}

// Colour tier for the port map
export function speedTier(gbps) {
	if (gbps >= 25) return "25g";
	if (gbps >= 10) return "10g";
	if (gbps >= 5) return "5g";
	if (gbps >= 2.5) return "2g5";
	if (gbps >= 1) return "1g";
	return gbps > 0 ? "slow" : "none";
}

export function netPorts(dev) {
	const out = [];
	(dev?.ports ?? []).forEach((g, group) => {
		if (!NET.has(g.t)) return;
		for (let i = 0; i < g.n; i++)
			out.push({
				n: out.length + 1,
				group,
				t: g.t,
				s: g.s,
				gbps: speedOf(g.s),
				poe: /PoE\+*/i.exec(g.s)?.[0] ?? "",
			});
	});
	return out;
}

// Front-panel drawing. rows: port rows; mod: ports per block (a patch panel module), 0 = no split.
// Switches number down then across (odd ports on top); passive panels number left to right, row by row.
export function faceOf(dev) {
	const passive = dev?.pwr?.type === "passive";
	const lib = BUILTIN_LIBRARY.find((l) => l.libId === dev?.libId)?.face;
	return { rows: passive ? 1 : 2, mod: passive ? 0 : 12, ...lib, ...dev?.face, byRow: passive };
}

// The faceplate as lines of blocks: [[{ rows, ports }]]. A block never mixes port types.
export function faceLines(dev) {
	const ports = netPorts(dev);
	const { rows, mod, byRow } = faceOf(dev);
	const per = byRow ? Math.ceil(ports.length / rows) || 1 : ports.length;
	const lines = [];
	for (let i = 0; i < ports.length; i += per) lines.push(ports.slice(i, i + per));
	return lines.map((line) => {
		const out = [];
		for (const p of line) {
			const last = out.at(-1);
			if (last && last.ports[0].t === p.t && (!mod || last.ports.length < mod)) last.ports.push(p);
			else out.push({ ports: [p] });
		}
		for (const b of out) b.rows = byRow ? 1 : Math.min(rows, b.ports.length);
		return out;
	});
}

// "Module 2 (7-12)" for a port of a passive panel split into modules, else ""
export function moduleOf(dev, n) {
	if (dev?.pwr?.type !== "passive" || !faceOf(dev).mod) return "";
	const blocks = faceLines(dev).flat();
	const i = blocks.findIndex((b) => b.ports.some((p) => p.n === n));
	if (i < 0) return "";
	const ps = blocks[i].ports;
	return `Module ${i + 1} (${ps[0].n}-${ps.at(-1).n})`;
}

export const portKey = (id, n) => `${id}:${n}`;

export function splitKey(key) {
	const i = key.lastIndexOf(":");
	return [key.slice(0, i), +key.slice(i + 1)];
}

// Rack devices and the items on their shelves
export function allDevices(state) {
	return Object.values(state.devices).flatMap((d) => [d, ...(d.shelved ?? [])]);
}

// Set a port's label and/or link (`to: ""` unlinks). Re-linking frees both old peers.
export function setPort(conns, key, fields) {
	const next = { ...conns };
	const put = (k, f) => {
		const e = { ...next[k], ...f };
		if (!e.to) delete e.to;
		if (!e.to || !e.side) delete e.side;
		if (!e.to || !e.done) delete e.done;
		if (!e.label) delete e.label;
		if (!e.g) delete e.g;
		if (Object.keys(e).length) next[k] = e;
		else delete next[k];
	};
	if ("to" in fields) {
		const old = next[key]?.to;
		if (old) put(old, { to: "" });
		const to = fields.to !== key ? fields.to : "";
		if (to) {
			const theirs = next[to]?.to;
			if (theirs) put(theirs, { to: "" });
			put(to, { to: key, side: "", done: "" }); // a new link starts on its derived side, not installed
		}
		put(key, { to, side: "", done: "" });
	}
	if ("label" in fields) put(key, { label: fields.label });
	if ("g" in fields) put(key, { g: fields.g });
	if ("done" in fields && next[key]?.to) {
		put(key, { done: !!fields.done });
		put(next[key].to, { done: !!fields.done });
	}
	if ("side" in fields && next[key]?.to) {
		put(key, { side: fields.side });
		put(next[key].to, { side: fields.side });
	}
	return next;
}

// Move port a's cable (label + link) to port b, swapping with whatever b had.
// Far ends follow, so a switch port moved from 20 to 3 stays linked to its jack.
export function swapPorts(conns, a, b) {
	if (a === b || conns[a]?.done || conns[b]?.done) return conns; // an installed cable stays where it is
	const sw = (k) => (k === a ? b : k === b ? a : k);
	const next = {};
	for (const k of new Set([...Object.keys(conns), a, b])) {
		const src = conns[sw(k)];
		const e = {};
		if (src?.label) e.label = src.label;
		if (src?.to) e.to = sw(src.to);
		if (src?.side) e.side = src.side;
		if (src?.done) e.done = true;
		if (conns[k]?.g) e.g = conns[k].g;
		if (Object.keys(e).length) next[k] = e;
	}
	return next;
}

// The device that most of devId's ports link to, and how many of those links are off by number
export function mainPeer(conns, devId) {
	const hits = {};
	for (const [k, v] of Object.entries(conns)) {
		if (!v.to || splitKey(k)[0] !== devId) continue;
		const [pid, pn] = splitKey(v.to);
		if (pid === devId) continue;
		const h = (hits[pid] ??= { id: pid, links: 0, off: 0 });
		h.links++;
		if (pn !== splitKey(k)[1]) h.off++;
	}
	return Object.values(hits).sort((x, y) => y.links - x.links)[0] ?? null;
}

// Line jack N of devId up with port N of peerId, by moving cables on the peer's side
export function alignPorts(conns, devId, peerId, peerCount) {
	let next = conns;
	const ns = Object.keys(conns)
		.filter((k) => splitKey(k)[0] === devId)
		.map((k) => splitKey(k)[1])
		.sort((x, y) => x - y);
	for (const n of ns) {
		const to = next[portKey(devId, n)]?.to;
		if (!to || n > peerCount) continue;
		const [pid] = splitKey(to);
		if (pid === peerId && to !== portKey(peerId, n))
			next = swapPorts(next, to, portKey(peerId, n));
	}
	return next;
}

// Print cable list for devs in order: one row per used port, a link listed once.
// all: every device, so a link to another rack still names its far end.
export function cableRows(conns, devs, all = devs) {
	const byId = Object.fromEntries(all.map((d) => [d.id, d]));
	const done = new Set();
	const rows = [];
	for (const d of devs) {
		for (const p of netPorts(d)) {
			const k = portKey(d.id, p.n);
			const c = conns[k];
			if (done.has(k) || !(c?.label || c?.to)) continue;
			done.add(k);
			const row = { key: k, from: { name: d.name, n: p.n, label: c.label ?? "" }, to: null, g: c.g };
			if (c.to) {
				done.add(c.to);
				const [id, n] = splitKey(c.to);
				const peer = byId[id];
				row.to = { name: peer?.name ?? "?", n, label: conns[c.to]?.label ?? "" };
			}
			rows.push(row);
		}
	}
	return rows;
}

export function normalizePortGroups(raw) {
	if (!Array.isArray(raw)) return [];
	const ids = new Set();
	return raw
		.filter((g) => typeof g?.id === "string" && g.id && !ids.has(g.id) && ids.add(g.id))
		.map((g) => ({
			id: g.id,
			name: typeof g.name === "string" ? g.name.slice(0, 60) : "",
			color: /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : "#888888",
		}));
}

// Saved conns, keeping only ports that exist, links that point both ways, and known groups
export function normalizeConns(raw, state) {
	const gids = new Set((state.portGroups ?? []).map((g) => g.id));
	if (!raw || typeof raw !== "object") return {};
	const count = Object.fromEntries(
		allDevices(state).map((d) => [d.id, netPorts(d).length]),
	);
	const valid = (k) => {
		if (typeof k !== "string" || !k.includes(":")) return false;
		const [id, n] = splitKey(k);
		return Number.isInteger(n) && n >= 1 && n <= (count[id] ?? 0);
	};
	const out = {};
	for (const [k, v] of Object.entries(raw)) {
		if (!valid(k) || !v || typeof v !== "object") continue;
		const e = {};
		if (typeof v.label === "string" && v.label) e.label = v.label.slice(0, 200);
		if (valid(v.to) && v.to !== k && raw[v.to]?.to === k) e.to = v.to;
		if (e.to && (v.side === "front" || v.side === "back") && raw[v.to].side === v.side) e.side = v.side;
		if (e.to && v.done === true && raw[v.to].done === true) e.done = true;
		if (gids.has(v.g)) e.g = v.g;
		if (Object.keys(e).length) out[k] = e;
	}
	return out;
}
