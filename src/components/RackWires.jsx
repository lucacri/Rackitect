import { useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../state/AppContext";
import { allDevices, netPorts } from "../state/ports";
import { RACK_MM, ROLE_COLORS, cableKey, cableList, messyCables, portSpots, powerCords } from "../state/wires";

// Tiles of the rack this overlay sits in, measured from the DOM: { id: { x, y, w, h } },
// plus ppm: pixels per mm, as the slots span the rack opening.
function measure(box) {
	const base = box.getBoundingClientRect();
	const out = {};
	for (const el of box.querySelectorAll("[data-dev-id], [data-shelved-id]")) {
		const r = el.getBoundingClientRect();
		const id = el.dataset.devId ?? el.dataset.shelvedId;
		out[id] = { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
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

// Power inlets sit at the right end of a tile, away from the jacks on the left.
// SVG layer over one rack's tiles: the device jacks and the cables on `side` ("front" | "back")
export default function RackWires({ side }) {
	const { state } = useApp();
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
		return () => ro.disconnect();
	}, []);

	const byId = Object.fromEntries(allDevices(state).map((d) => [d.id, d]));
	const spots = {};
	for (const [id, t] of Object.entries(tiles)) {
		if (!byId[id]) continue;
		const ps = portSpots(byId[id], t.w, t.h, ppm);
		for (const n in ps) spots[`${id}:${n}`] = { ...ps[n], x: ps[n].x + t.x, y: ps[n].y + t.y };
	}
	const used = new Set();
	const cables = cableList(state, byId).filter((c) => c.side === side && spots[c.a] && (!c.b || spots[c.b]));
	for (const c of cables) used.add(c.a).add(c.b);
	const lines = cables
		.filter((c) => c.b)
		.map((c) => ({ key: cableKey(c), x1: spots[c.a].x, y1: spots[c.a].y, x2: spots[c.b].x, y2: spots[c.b].y }));
	// half a panel jack (8 mm) of drift still reads as straight
	const messy = side === "front" ? messyCables(lines, 8 * ppm) : { slanted: new Set(), crossing: new Set() };

	const cords =
		side === "back"
			? powerCords(Object.keys(tiles).filter((id) => byId[id]).map((id) => ({ id, dev: byId[id], row: tiles[id].y })))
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
			{Object.entries(tiles).flatMap(([id]) =>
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
				if (!c.b)
					return <path key={k} className="wire" stroke={c.color} d={`M${a.x},${a.y} v-${a.s * 1.6}`} />;
				const d = path(a, spots[c.b]);
				const bad = messy.crossing.has(k) ? "is-crossing" : messy.slanted.has(k) ? "is-slanted" : "";
				return (
					<g key={k}>
						{bad && <path className={"wire-halo " + bad} d={d} />}
						<path className="wire" stroke={c.color} d={d} />
					</g>
				);
			})}
			{cordLines.map(({ id, a, b }) => (
				<path key={"pwr" + id} className="wire is-power" stroke={ROLE_COLORS.power} d={path(a, b)} />
			))}
			{side === "front" && (messy.slanted.size > 0 || messy.crossing.size > 0) && (
				<text className="wire-note" x="4" y="12">
					Highlighted: {messy.slanted.size} slanted, {messy.crossing.size} crossing of {lines.length} cables
				</text>
			)}
		</svg>
	);
}
