// Cables drawn over the rack view: which side of the rack each one runs on, where its
// ports sit on a device tile, and which front cables look messy (slanted or crossing).
import { faceLines, faceOf, netPorts, splitKey } from "./ports";

// [mode, button label, tooltip]
export const WIRE_MODES = [
	["front", "Front wires", "Patch cords and uplinks on the front of the rack"],
	["back-eth", "Back: Ethernet", "Network cables behind the rack: rear ports and wall runs"],
	["back-power", "Back: Power", "Power cords to the PDU or UPS"],
	["back-both", "Back: Both", "Network cables and power cords behind the rack"],
	["off", "Off", ""],
];

// What a mode draws: { side: "front" | "back", eth, power }
export const wireView = (mode) => ({
	side: mode === "front" ? "front" : "back",
	eth: mode !== "back-power",
	power: mode === "back-power" || mode === "back-both",
});

// Short text code per port group, drawn at cable ends so groups never rely on colour alone:
// the name's first letter, or its first two when the letter is taken. { groupId: "C" }
export function groupCodes(groups = []) {
	const out = {};
	const taken = new Set();
	for (const g of groups) {
		const name = (g.name || "?").replace(/[^a-z0-9]/gi, "").toUpperCase() || "?";
		let code = [name[0], name.slice(0, 2)].find((c) => !taken.has(c));
		for (let i = 2; !code; i++) if (!taken.has(name[0] + i)) code = name[0] + i;
		taken.add(code);
		out[g.id] = code;
	}
	return out;
}

// Where a device's network ports are: switches and routers on the front, computers and
// the like at the back, a patch panel on both (front jacks, punch-downs behind).
export function portFace(dev) {
	if (dev?.pwr?.type === "passive") return "both";
	return dev?.cat === "networking" || dev?.cat === "unifi" ? "front" : "back";
}

// Side of the cable from port a to port b: its saved override, else front only when
// both ends face front (a panel end goes along with the other end).
export function cableSide(conns, byId, a, b) {
	const set = conns[a]?.side;
	if (set === "front" || set === "back") return set;
	const fa = portFace(byId[splitKey(a)[0]]);
	const fb = portFace(byId[splitKey(b)[0]]);
	return fa !== "back" && fb !== "back" ? "front" : "back";
}

// A link from port a to port b that runs behind a patch panel jack: { jack, dev } when one end is
// a panel and the other a device whose ports are at the back (a computer), else null (a patch cord).
export function rearLink(byId, a, b) {
	const fa = portFace(byId[splitKey(a)[0]]);
	const fb = portFace(byId[splitKey(b)[0]]);
	if (fa === "both" && fb === "back") return { jack: a, dev: b };
	if (fb === "both" && fa === "back") return { jack: b, dev: a };
	return null;
}

// Width of the rack opening a full-width tile stands for (EIA 19": 450 mm between the rails)
export const RACK_MM = 450;

// Port n's centre and size on a w×h tile, in the tile's pixels; ppm = pixels per mm.
// Across: to scale from the model's faceplate (faceOf(dev).mm), centred in the tile like a
// device between the rack ears; without one, ports are centred at a common pitch.
// Down: the lower part of the tile, so the name stays readable on top; blocks as in faceLines.
export function portSpots(dev, w, h, ppm) {
	const lines = faceLines(dev);
	const out = {};
	if (!lines.length) return out;
	const passive = dev?.pwr?.type === "passive";
	const mm = faceOf(dev).mm ?? {};
	const cols = (line) => line.reduce((s, b) => s + Math.ceil(b.ports.length / b.rows), 0);
	const rowsOf = (line) => Math.max(...line.map((b) => b.rows));
	const plate = Math.min(mm.w ?? (passive ? 482.6 : 440), passive ? Infinity : w / ppm);
	let pitch = mm.pitch ?? (passive ? 16 : 14);
	let gap = mm.gap ?? (passive ? 8 : 6);
	const span = (line) => pitch * cols(line) + gap * (line.length - 1);
	const widest = Math.max(...lines.map(span));
	const room = Math.min(plate, w / ppm) - 4;
	if (widest > room) {
		// too many ports for the plate (a custom device): shrink to fit
		pitch *= room / widest;
		gap *= room / widest;
	}
	// faceplate's left edge in tile pixels: centred unless the device is mounted against a rail
	const { align, mm: shift = 0 } = dev?.mount ?? {};
	const free = w - plate * ppm;
	const left = (align === "left" ? 0 : align === "right" ? free : free / 2) + shift * ppm;
	const x0 = mm.x0 != null && mm.x0 + widest <= room ? mm.x0 : (plate - Math.min(widest, room)) / 2;

	const top = Math.min(h * 0.45, 22);
	const bandH = h - top - 3;
	const allRows = lines.reduce((s, l) => s + rowsOf(l), 0);
	const dy = Math.min(14, bandH / allRows);
	const size = Math.min(pitch * ppm, dy) * 0.8;
	let y = top + (bandH - dy * allRows) / 2;
	for (const line of lines) {
		let x = x0;
		for (const b of line) {
			// switches number down then across (odd ports on top)
			b.ports.forEach((p, i) => {
				out[p.n] = {
					x: left + (x + (Math.floor(i / b.rows) + 0.5) * pitch) * ppm,
					y: y + ((i % b.rows) + 0.5) * dy,
					s: size,
				};
			});
			x += pitch * Math.ceil(b.ports.length / b.rows) + gap;
		}
		y += dy * rowsOf(line);
	}
	return out;
}

// Role colours for cables without a port group colour
export const ROLE_COLORS = {
	uplink: "#b197fc", // SFP/QSFP or switch to switch
	patch: "#4dabf7", // patch panel to a device
	device: "#69db7c", // anything else
	wall: "#ffa94d", // wall run on a panel's back
	unpatched: "#adb5bd", // labelled panel jack with no front cord yet
	power: "#ff6b6b",
};

export function cableRole(byId, a, b) {
	const da = byId[splitKey(a)[0]];
	const db = byId[splitKey(b)[0]];
	const pa = netPorts(da)[splitKey(a)[1] - 1];
	const pb = netPorts(db)[splitKey(b)[1] - 1];
	if (pa?.t !== "ethernet" || pb?.t !== "ethernet") return "uplink";
	if (portFace(da) === "both" || portFace(db) === "both") return "patch";
	return portFace(da) === "front" && portFace(db) === "front" ? "uplink" : "device";
}

// Every linked cable once, plus a wall run (no b) behind each labelled patch panel jack
// whose back is not already taken by a cable. Each: { a, b?, side, color, role, g? }
// A run behind a jack (see ports.js) has the jack as a, the device as b, role "device", side back.
// A labelled jack with no front cord also gets a front stub (no b, role "unpatched"): punched, not patched yet.
export function cableList(state, byId) {
	const conns = state.conns ?? {};
	const groups = Object.fromEntries((state.portGroups ?? []).map((g) => [g.id, g.color]));
	const out = [];
	for (const [a, c] of Object.entries(conns)) {
		const dev = byId[splitKey(a)[0]];
		if (!dev) continue;
		const linked = !!c.to && !!byId[splitKey(c.to)[0]];
		if (linked && conns[c.to]?.back === a) {
			const g = conns[c.to].g ?? c.g;
			out.push({ a: c.to, b: a, side: "back", role: "device", color: groups[g] ?? ROLE_COLORS.device, g: groups[g] && g, done: false });
		} else if (linked && a < c.to) {
			const role = cableRole(byId, a, c.to);
			const g = c.g ?? conns[c.to]?.g;
			out.push({ a, b: c.to, side: cableSide(conns, byId, a, c.to), role, color: groups[g] ?? ROLE_COLORS[role], g: groups[g] && g, done: !!c.done });
		}
		const backTaken = !!c.back && !!byId[splitKey(c.back)[0]];
		if (c.label && portFace(dev) === "both" && !backTaken && !(linked && cableSide(conns, byId, a, c.to) === "back")) {
			out.push({ a, side: "back", role: "wall", color: groups[c.g] ?? ROLE_COLORS.wall, g: groups[c.g] && c.g });
		}
		if (c.label && portFace(dev) === "both" && !linked) {
			out.push({ a, side: "front", role: "unpatched", color: ROLE_COLORS.unpatched, g: groups[c.g] && c.g });
		}
	}
	return out;
}

// Power cords: each device that plugs into an outlet, to the nearest PDU or UPS (by row).
// devs: [{ id, dev, row }] of one rack. Returns [{ id, to }].
export function powerCords(devs) {
	const isOutlet = (d) => d.cat === "power" && /pdu|ups/i.test(`${d.libId} ${d.name}`);
	const outlets = devs.filter((x) => isOutlet(x.dev));
	if (!outlets.length) return [];
	return devs
		.filter((x) => !isOutlet(x.dev) && ["cord", "brick", "usb"].includes(x.dev.pwr?.type))
		.map((x) => {
			const near = outlets.reduce((m, o) => (Math.abs(o.row - x.row) < Math.abs(m.row - x.row) ? o : m));
			return { id: x.id, to: near.id };
		});
}

// Front cables that are worth a second look: { slanted: Set, crossing: Set } of cable keys.
// lines: [{ key, x1, y1, x2, y2 }] in one rack's pixels. tol: sideways drift that still looks straight.
export function messyCables(lines, tol = 6) {
	const slanted = new Set(lines.filter((l) => Math.abs(l.x2 - l.x1) > tol).map((l) => l.key));
	const crossing = new Set();
	const cross = (p, q) => {
		const d = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const d1 = d(p.x1, p.y1, p.x2, p.y2, q.x1, q.y1);
		const d2 = d(p.x1, p.y1, p.x2, p.y2, q.x2, q.y2);
		const d3 = d(q.x1, q.y1, q.x2, q.y2, p.x1, p.y1);
		const d4 = d(q.x1, q.y1, q.x2, q.y2, p.x2, p.y2);
		return d1 * d2 < 0 && d3 * d4 < 0; // proper crossing; sharing an end does not count
	};
	for (let i = 0; i < lines.length; i++)
		for (let j = i + 1; j < lines.length; j++)
			if (cross(lines[i], lines[j])) crossing.add(lines[i].key).add(lines[j].key);
	return { slanted, crossing };
}

export const cableKey = (c) => c.a + (c.b ? ">" + c.b : "");
