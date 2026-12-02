// Cable schedule for a recabling night: per patch panel jack, the direct links, and per switch port.
// Black-and-white friendly: status words and group letter codes, never colour.
import { PORT_LBL } from "../data/constants";
import { moduleOf, netPorts, splitKey } from "./ports";
import { groupCodes, portFace } from "./wires";

const UNPATCHED = / - unpatched, waits for (.+)$/;

// "10GbE" -> "10G", "2.5GbE PoE++" -> "2.5G PoE++"
const speed = (s = "") => s.replace(/GbE/g, "G").replace(/Gbps/g, "G");

// "SFP 25G", "2.5G PoE++" (RJ45 is the default, so it is left out)
const portText = (p) => [p.t !== "ethernet" && (PORT_LBL[p.t] ?? p.t), speed(p.s)].filter(Boolean).join(" ") || PORT_LBL[p.t] || p.t;

// Devices in rack order, top to bottom, with where they sit: [{ dev, where }]
function placed(state) {
	const out = [];
	for (const rack of state.racks)
		rack.slots.forEach((slot, i) => {
			for (const it of slot.items) {
				const dev = state.devices[it.id];
				if (!dev) continue;
				out.push({ dev, where: `${rack.name} U${i + 1}` });
				for (const s of dev.shelved ?? []) out.push({ dev: s, where: `${rack.name} U${i + 1} shelf` });
			}
		});
	return out;
}

const isPanel = (dev) => dev?.pwr?.type === "passive" && netPorts(dev).length > 0;

export function cableSchedule(state) {
	const conns = state.conns ?? {};
	const list = placed(state);
	const byId = Object.fromEntries(list.map((x) => [x.dev.id, x.dev]));
	const where = Object.fromEntries(list.map((x) => [x.dev.id, x.where]));
	const codes = groupCodes(state.portGroups ?? []);
	const port = (key) => {
		const [id, n] = splitKey(key);
		return netPorts(byId[id]).find((p) => p.n === n);
	};
	const panelName = (id) => `Panel ${where[id].replace(/^.* U/, "U")}`;
	// "bigasspva eth10 10G": device name without its "(…)" note, the NIC name from its label, the speed
	const devPort = (key) => {
		const [id, n] = splitKey(key);
		const dev = byId[id];
		if (!dev) return "?";
		const nic = /^([a-z][\w.-]*\d[\w.-]*):/.exec(conns[key]?.label ?? "")?.[1];
		const p = port(key);
		return [dev.name.replace(/\s*\(.*\)\s*$/, ""), nic ?? `port ${n}`, p && portText(p)].filter(Boolean).join(" ");
	};
	const swPort = (key) => {
		const [id, n] = splitKey(key);
		const p = port(key);
		return `${byId[id]?.name ?? "?"} ${n}${p ? ` · ${portText(p)}` : ""}`;
	};
	const jackLabel = (key) => (conns[key]?.label ?? "").replace(UNPATCHED, "");
	const status = (c, own) => {
		if (c?.done) return "installed";
		if (c?.to) return "to cable";
		if (/^reserved:/i.test(c?.label ?? "")) return c.label;
		const wait = UNPATCHED.exec(c?.label ?? "")?.[1];
		if (wait) return `unpatched (waits for ${wait})`;
		if (c?.label) return own;
		return "free";
	};

	const panels = list
		.filter((x) => isPanel(x.dev))
		.map(({ dev, where: w }) => ({
			title: `${dev.name} · ${w}`,
			cols: [["jack", "Jack"], ["module", "Mod"], ["back", "Back side"], ["front", "Front side (switch port)"], ["group", "Grp"], ["label", "Label"], ["status", "Status"]],
			rows: netPorts(dev).map((p) => {
				const k = `${dev.id}:${p.n}`;
				const c = conns[k];
				return {
					jack: p.n,
					module: /Module (\d+)/.exec(moduleOf(dev, p.n))?.[1] ?? "",
					back: c?.back ? devPort(c.back) : c?.label ? "wall run" : "",
					front: c?.to ? swPort(c.to) : "",
					group: codes[c?.g] ?? "",
					label: jackLabel(k),
					status: status(c, "unpatched"),
				};
			}),
		}));

	// Cables that skip the panels: links between two non-panel devices, and uplink runs known only by a label
	const direct = [];
	for (const { dev } of list) {
		if (isPanel(dev)) continue;
		for (const p of netPorts(dev)) {
			const k = `${dev.id}:${p.n}`;
			const c = conns[k];
			const peer = c?.to && byId[splitKey(c.to)[0]];
			const cord = peer && conns[c.to]?.to === k && !isPanel(peer);
			if (cord && direct.some((r) => r.key === c.to)) continue;
			if (!cord && !(c?.g === "up" && !c?.to && c?.label)) continue;
			const label = c.label ?? conns[c.to]?.label ?? "";
			const q = cord && port(c.to);
			const type = /DAC/i.test(label)
				? "DAC"
				: /Cat6A/i.test(label)
					? "Cat6A"
					: q && p.t !== "ethernet" && q.t !== "ethernet"
						? "SFP (DAC or fibre, unchecked)"
						: q && p.t === "ethernet" && q.t === "ethernet"
							? "Ethernet patch"
							: "";
			direct.push({
				key: k,
				from: devPort(k),
				to: cord ? devPort(c.to) : "wall run (other end by label)",
				type,
				group: codes[c.g ?? conns[c.to]?.g] ?? "",
				label,
				status: cord ? status(c) : "planned",
			});
		}
	}

	const switches = list
		.filter((x) => !isPanel(x.dev) && portFace(x.dev) === "front" && netPorts(x.dev).length >= 4) // switches and the gateway, not an ONT
		.map(({ dev, where: w }) => ({
			title: `${dev.name} · ${w}`,
			cols: [["port", "Port"], ["type", "Type"], ["group", "Grp"], ["lands", "What lands on it"], ["status", "Status"]],
			rows: netPorts(dev).map((p) => {
				const k = `${dev.id}:${p.n}`;
				const c = conns[k];
				let lands = "";
				if (c?.to) {
					const [pid, pn] = splitKey(c.to);
					if (isPanel(byId[pid])) {
						const behind = conns[c.to]?.back;
						lands = `${panelName(pid)} jack ${pn}: ${jackLabel(c.to)}${behind ? ` (${devPort(behind)})` : ""}`;
					} else lands = devPort(c.to);
				} else if (c?.label && !/^reserved:/i.test(c.label)) lands = c.label;
				return { port: p.n, type: portText(p), group: codes[c?.g] ?? "", lands, status: status(c, "planned (not linked)") };
			}),
		}));

	return [
		...panels,
		{
			title: "Direct links (skip the panels)",
			cols: [["from", "From"], ["to", "To"], ["type", "Cable"], ["group", "Grp"], ["label", "Label"], ["status", "Status"]],
			rows: direct,
		},
		...switches,
	];
}

// The group letters used in the tables: "C = Cameras, P = PoE / Wi-Fi, …"
export function groupKey(state) {
	const codes = groupCodes(state.portGroups ?? []);
	return (state.portGroups ?? []).map((g) => `${codes[g.id]} = ${g.name}`).join(", ");
}

// The same schedule as Markdown, for a file next to the plan
export function scheduleMarkdown(state, date = new Date().toISOString().slice(0, 10)) {
	const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
	const out = [`# Cable schedule (${date})`, "", "Generated by Rackitect from the plan.", ""];
	const key = groupKey(state);
	if (key) out.push(`Group letters: ${key}.`, "");
	out.push("Status: installed = cabled for real, do not move; to cable = planned cord; unpatched = punched on the panel, no front cord yet; reserved = spare port kept for a jack; free = nothing planned.", "");
	for (const t of cableSchedule(state)) {
		out.push(`## ${t.title}`, "");
		if (!t.rows.length) {
			out.push("None.", "");
			continue;
		}
		out.push(`| ${t.cols.map(([, h]) => h).join(" | ")} |`, `|${t.cols.map(() => " --- ").join("|")}|`);
		for (const r of t.rows) out.push(`| ${t.cols.map(([k]) => cell(r[k])).join(" | ")} |`);
		out.push("");
	}
	return out.join("\n");
}
