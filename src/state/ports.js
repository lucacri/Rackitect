// Network ports and cabling. A device's network ports are numbered 1..N in the
// order of its port groups (UniFi numbers its faceplates the same way).
// state.conns: { "devId:n": { label?, to?: "devId:n" } }, `to` always set on both ends.
// shortcut: links follow port numbers, so reordering a device's port groups moves them; store a port id if that bites.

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
		if (!e.label) delete e.label;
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
			put(to, { to: key });
		}
		put(key, { to });
	}
	if ("label" in fields) put(key, { label: fields.label });
	return next;
}

// Saved conns, keeping only ports that exist and links that point both ways
export function normalizeConns(raw, state) {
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
		if (Object.keys(e).length) out[k] = e;
	}
	return out;
}
