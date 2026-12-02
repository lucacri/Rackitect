import { useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../state/AppContext";
import { allDevices, netPorts, splitKey } from "../state/ports";
import { RACK_MM, cableKey, cableList, groupCodes, messyCables, portSpots, powerCords, wireView } from "../state/wires";

// Tiles of every rack, measured from the DOM relative to this overlay's rack (box):
// { id: { x, y, w, h, ppm, own } }. ppm: pixels per mm of the tile's rack, as its slots span
// the rack opening; own: the tile is in this rack. Other racks' tiles let a cable reach them.
function measure(box) {
	const base = box.getBoundingClientRect();
	const out = {};
	for (const el of (box.closest(".racks") ?? box).querySelectorAll("[data-dev-id], [data-shelved-id]")) {
		const r = el.getBoundingClientRect();
		const id = el.dataset.devId ?? el.dataset.shelvedId;
		const slots = el.closest(".rack-slots") ?? box;
		const ppm = slots.getBoundingClientRect().width / RACK_MM;
		out[id] = { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, ppm, own: slots === box };
	}
	return { tiles: out, ppm: base.width / RACK_MM };
}

// A gentle S from a to b; ports in the same row sag a little below instead.
const path = (a, b) => {
	const dy = b.y - a.y;
	if (Math.abs(dy) < 4) {
		const sag = Math.max(a.y, b.y) + 10 + Math.abs(b.x - a.x) / 8;
		return `M${a.x},${a.y} C${a.x},${sag} ${b.x},${sag} ${b.x},${b.y}`;
	}
	return `M${a.x},${a.y} C${a.x},${a.y + dy / 2} ${b.x},${b.y - dy / 2} ${b.x},${b.y}`;
};

// Cable kinds told apart by line style and width, never by colour alone (see .wire.is-* in App.css)
const KINDS = [
	["uplink", "Uplink (SFP/DAC, switch to switch)", "thick solid"],
	["patch", "Patch cord (panel to device)", "solid"],
	["device", "Device cable (to a panel jack's back or another device)", "dashed"],
	["wall", "Wall run behind a panel jack", "short dotted stub"],
	["unpatched", "Unpatched jack: punched, no front cord yet", "short dashed stub"],
	["power", "Power cord to PDU/UPS", "thick dotted"],
];

// A short sample of a cable kind, drawn like the real thing
const Sample = ({ kind }) => (
	<svg width="34" height="10" aria-hidden="true">
		<path className="wire-case" d="M2,5 H32" />
		<path className={"wire is-" + kind} d="M2,5 H32" />
	</svg>
);

// Key for the wire view: line styles, group codes and the messy-cable markers
export function WireLegend({ mode }) {
	const { state } = useApp();
	const { side, eth, power } = wireView(mode);
	const groups = state.portGroups ?? [];
	const codes = groupCodes(groups);
	const kinds = KINDS.filter(([k]) =>
		k === "power" ? power : eth && (side === "front" ? k !== "wall" : k !== "unpatched"),
	);
	return (
		<div className="wire-legend" role="note" aria-label="Wire key">
			{kinds.map(([k, label, look]) => (
				<span key={k}>
					<Sample kind={k} /> {label} ({look})
				</span>
			))}
			{eth && groups.length > 0 && (
				<span>
					Letters at cable ends are port groups:{" "}
					{groups.map((g) => `${codes[g.id]} = ${g.name}`).join(", ")}
				</span>
			)}
			{side === "front" && (
				<span>
					<svg width="34" height="12" aria-hidden="true">
						<path className="wire-halo" d="M2,6 H32" />
						<path className="wire-case" d="M2,6 H32" />
						<path className="wire is-patch" d="M2,6 H32" />
					</svg>{" "}
					pale band = slanted or crossing, <b className="wire-x-key">✕</b> = crossing, <b className="wire-x-key">✓</b> = installed (do not move)
				</span>
			)}
		</div>
	);
}

// Power inlets sit at the right end of a tile, away from the jacks on the left.
// SVG layer over one rack's tiles: the device jacks and the cables `mode` asks for (WIRE_MODES)
export default function RackWires({ mode }) {
	const { state } = useApp();
	const { side, eth, power } = wireView(mode);
	const codes = groupCodes(state.portGroups ?? []);
	const ref = useRef(null);
	const [geo, setGeo] = useState({ tiles: {}, ppm: 0 });
	const { tiles, ppm } = geo;
	const [, setTick] = useState(0); // a resize re-measures

	useLayoutEffect(() => {
		const box = ref.current?.parentElement;
		if (!box) return;
		const next = measure(box);
		if (JSON.stringify(next) !== JSON.stringify(geo)) setGeo(next);
	});
	useLayoutEffect(() => {
		const box = ref.current?.parentElement;
		if (!box) return;
		const ro = new ResizeObserver(() => setTick((t) => t + 1));
		ro.observe(box);
		const all = box.closest(".racks");
		if (all) ro.observe(all);
		return () => ro.disconnect();
	}, []);

	const byId = Object.fromEntries(allDevices(state).map((d) => [d.id, d]));
	const spots = {};
	for (const [id, t] of Object.entries(tiles)) {
		if (!byId[id]) continue;
		const ps = portSpots(byId[id], t.w, t.h, t.ppm);
		for (const n in ps) spots[`${id}:${n}`] = { ...ps[n], x: ps[n].x + t.x, y: ps[n].y + t.y };
	}
	// every rack's overlay sees all cables (so far ends show as used); a cable between racks is
	// drawn once, by the rack holding its a end
	const used = new Set();
	const reach = eth
		? cableList(state, byId).filter((c) => c.side === side && spots[c.a] && (!c.b || spots[c.b]))
		: [];
	for (const c of reach) used.add(c.a).add(c.b);
	const cables = reach.filter((c) => tiles[splitKey(c.a)[0]]?.own);
	const lines = cables
		.filter((c) => c.b)
		.map((c) => ({ key: cableKey(c), x1: spots[c.a].x, y1: spots[c.a].y, x2: spots[c.b].x, y2: spots[c.b].y }));
	// half a panel jack (8 mm) of drift still reads as straight
	const unpatched = cables.filter((c) => c.role === "unpatched").length;
	const messy = side === "front" ? messyCables(lines, 8 * ppm) : { slanted: new Set(), crossing: new Set() };

	const cords =
		power
			? powerCords(Object.keys(tiles).filter((id) => byId[id] && tiles[id].own).map((id) => ({ id, dev: byId[id], row: tiles[id].y })))
			: [];
	const outletsUsed = {};
	const cordLines = cords.map(({ id, to }) => {
		const t = tiles[id];
		const o = tiles[to];
		const i = (outletsUsed[to] = (outletsUsed[to] ?? 0) + 1);
		const n = cords.filter((c) => c.to === to).length;
		return { id, a: { x: t.x + t.w - 10, y: t.y + t.h - 5 }, b: { x: o.x + (o.w * i) / (n + 1), y: o.y + o.h / 2 } };
	});

	return (
		<svg ref={ref} className={`rack-wires is-${side}`} aria-hidden="true">
			{Object.entries(tiles).filter(([, t]) => t.own).flatMap(([id]) =>
				netPorts(byId[id]).map((p) => {
					const k = `${id}:${p.n}`;
					const s = spots[k];
					return s ? (
						<rect
							key={k}
							className={"wire-jack" + (used.has(k) ? " is-used" : "")}
							x={s.x - s.s / 2}
							y={s.y - s.s / 2}
							width={s.s}
							height={s.s}
							rx={p.t === "ethernet" ? 1 : s.s / 3}
						/>
					) : null;
				}),
			)}
			{cables.map((c) => {
				const k = cableKey(c);
				const a = spots[c.a];
				const code = codes[c.g];
				if (!c.b) {
					// a wall run goes up behind the panel; an unpatched jack's stub points down to its future cord
					const down = c.role === "unpatched";
					const end = down ? a.y + a.s * 2.4 : a.y - a.s * 1.8;
					return (
						<g key={k}>
							<path className="wire-case" d={`M${a.x},${a.y} V${end}`} />
							<path className={"wire is-" + c.role} d={`M${a.x},${a.y} V${end}`} />
							{code && <EndLabel x={a.x} y={end + (down ? 4 : -4)} text={code} />}
						</g>
					);
				}
				const b = spots[c.b];
				const d = path(a, b);
				const cross = messy.crossing.has(k);
				const bad = cross || messy.slanted.has(k);
				return (
					<g key={k}>
						{bad && <path className="wire-halo" d={d} />}
						<path className="wire-case" d={d} />
						<path className={"wire is-" + c.role} d={d} />
						{code && <EndLabel {...toward(a, b)} text={code} />}
						{code && <EndLabel {...toward(b, a)} text={code} />}
						{cross && <EndLabel x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} text="✕" cls="is-x" />}
						{c.done && !cross && <EndLabel x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} text="✓" cls="is-done" />}
					</g>
				);
			})}
			{cordLines.map(({ id, a, b }) => {
				const d = path(a, b);
				return (
					<g key={"pwr" + id}>
						<path className="wire-case" d={d} />
						<path className="wire is-power" d={d} />
					</g>
				);
			})}
			{side === "front" && (messy.slanted.size > 0 || messy.crossing.size > 0 || unpatched > 0) && (
				<text className="wire-note" x="4" y="12">
					{messy.slanted.size} slanted, {messy.crossing.size} crossing (✕) of {lines.length} cables
					{unpatched > 0 && `, ${unpatched} unpatched jacks (dashed stubs)`}
				</text>
			)}
		</svg>
	);
}

// A point 9px from a toward b, where an end label sits without hiding the port
function toward(a, b) {
	const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	return { x: a.x + ((b.x - a.x) / len) * 9, y: a.y + ((b.y - a.y) / len) * 9 };
}

// Small high-contrast text: white on a black outline, readable on any tile
const EndLabel = ({ x, y, text, cls = "" }) => (
	<text className={"wire-label " + cls} x={x} y={y}>
		{text}
	</text>
);
