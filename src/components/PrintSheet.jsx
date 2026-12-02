import { CAT_COLORS, MAX_U, PORT_LBL } from "../data/constants";
import { useApp } from "../state/AppContext";
import { allDevices, cableRows, netPorts } from "../state/ports";
import { powerText, rackSheet } from "../state/printSheet";
import { cableSchedule, groupKey } from "../state/schedule";
import { cablingRacks, GroupLegend } from "./CablingView";
import { Faceplate, SpeedLegend } from "./PortMap";

function portsText(ports) {
	if (!ports.length) return "—";
	return ports
		.map((p) => `${p.n}× ${PORT_LBL[p.t] ?? p.t}${p.s ? " " + p.s : ""}`)
		.join(", ");
}

// Rack drawing: 6 columns per row so half and third width devices sit side by side
function RackDrawing({ rack, devices }) {
	const rowH = Math.min(0.32, 7.4 / rack.size);
	const tiles = [];
	rack.slots.forEach((slot, i) => {
		let col = 1;
		for (const it of slot.items) {
			const dev = devices[it.id];
			if (!dev) continue;
			tiles.push({ dev, row: i + 1, col, w: it.u });
			col += it.u;
		}
	});
	return (
		<div className="ps-rack">
			<div className="ps-unums" style={{ gridTemplateRows: `repeat(${rack.size}, ${rowH}in)` }}>
				{rack.slots.map((_, i) => (
					<span key={i}>{i + 1}</span>
				))}
			</div>
			<div
				className="ps-slots"
				style={{
					gridTemplateRows: `repeat(${rack.size}, ${rowH}in)`,
					gridTemplateColumns: `repeat(${MAX_U}, 1fr)`,
				}}
			>
				{tiles.map(({ dev, row, col, w }) => (
					<div
						key={dev.id}
						className="ps-tile"
						style={{
							gridRow: `${row} / span ${dev.uH}`,
							gridColumn: `${col} / span ${w}`,
							background: CAT_COLORS[dev.cat].bg,
						}}
					>
						{dev.name}
						{dev.shelved?.length ? ` (+${dev.shelved.length})` : ""}
					</div>
				))}
			</div>
		</div>
	);
}

function RackPage({ rack, state }) {
	const { rows, outlets, power, ports } = rackSheet(state, rack);
	const usedU = rack.slots.filter((s) => s.spanOf || s.items.length).length;
	const extras = [
		power.bricks && `${power.bricks} power brick${power.bricks > 1 ? "s" : ""}`,
		power.poe && `${power.poe} on PoE`,
		power.usb && `${power.usb} on USB power`,
	].filter(Boolean);

	return (
		<section className="ps-page">
			<header className="ps-head">
				<div>
					<h1>{rack.name}</h1>
					<p>
						{rack.size}U rack · {usedU}U used · {rack.size - usedU}U free
					</p>
				</div>
				<p className="ps-date">{new Date().toLocaleDateString()}</p>
			</header>

			<div className="ps-top">
				<RackDrawing rack={rack} devices={state.devices} />
				<div className="ps-totals">
					<h2>Power</h2>
					<p className="ps-big">
						{power.w} W
						{state.powerCap > 0 && <small> of {state.powerCap} W budget</small>}
					</p>
					<ul>
						{Object.entries(outlets).map(([conn, n]) => (
							<li key={conn}>
								<b>{n}×</b> {conn} outlet{n > 1 ? "s" : ""} on the PDU / UPS
							</li>
						))}
						{extras.map((e) => (
							<li key={e}>{e}</li>
						))}
						{!Object.keys(outlets).length && !extras.length && <li>No powered devices</li>}
					</ul>
					<h2>Ports</h2>
					<ul>
						{Object.entries(ports).map(([k, n]) => (
							<li key={k}>
								<b>{n}×</b> {k}
							</li>
						))}
						{!Object.keys(ports).length && <li>No ports</li>}
					</ul>
				</div>
			</div>

			<h2>Install checklist (top to bottom)</h2>
			<table className="ps-table">
				<thead>
					<tr>
						<th aria-label="Done" />
						<th>U</th>
						<th>Device</th>
						<th>Power</th>
						<th>Ports</th>
						<th>Notes</th>
					</tr>
				</thead>
				<tbody>
					{rows.flatMap(({ u, dev, width, shelved }) => [
						<tr key={dev.id}>
							<td className="ps-box">☐</td>
							<td>
								{dev.uH > 1 ? `${u}–${u + dev.uH - 1}` : u}
								{width < MAX_U && <small> ({width}/6)</small>}
							</td>
							<td>
								<span className="ps-dot" style={{ background: CAT_COLORS[dev.cat].bg }} />
								{dev.name}
							</td>
							<td>{powerText(dev.pwr)}</td>
							<td>{portsText(dev.ports)}</td>
							<td>{dev.notes}</td>
						</tr>,
						...shelved.map((s) => (
							<tr key={s.id} className="ps-shelved">
								<td className="ps-box">☐</td>
								<td />
								<td>↳ {s.name}</td>
								<td>{powerText(s.pwr)}</td>
								<td>{portsText(s.ports)}</td>
								<td>{s.notes}</td>
							</tr>
						)),
					])}
					{!rows.length && (
						<tr>
							<td colSpan={6}>This rack is empty.</td>
						</tr>
					)}
				</tbody>
			</table>
		</section>
	);
}

const end = (e) => `${e.name} · ${e.n}${e.label ? ` (${e.label})` : ""}`;

// Second page per rack: faceplates and the cable list, for labeling both ends of each cable
function CablingPage({ rack, devs, state }) {
	const conns = state.conns ?? {};
	const all = allDevices(state);
	const byId = Object.fromEntries(all.map((d) => [d.id, d]));
	const gname = Object.fromEntries((state.portGroups ?? []).map((g) => [g.id, g]));
	const rows = cableRows(conns, devs, all);
	return (
		<section className="ps-page">
			<header className="ps-head">
				<div>
					<h1>{rack.name} · cabling</h1>
					<p>
						{devs.length} networked device{devs.length > 1 ? "s" : ""} · {rows.length} cable
						{rows.length === 1 ? "" : "s"}
					</p>
				</div>
				<p className="ps-date">{new Date().toLocaleDateString()}</p>
			</header>
			<div className="portmap-legend">
				<SpeedLegend ports={devs.flatMap(netPorts)} />
			</div>
			<GroupLegend />
			<div className="ps-faceplates">
				{devs.map((d) => (
					<div key={d.id} className="ps-fp">
						<b>{d.name}</b>
						<Faceplate device={d} conns={conns} byId={byId} groups={state.portGroups} />
					</div>
				))}
			</div>
			<h2>Cable list</h2>
			<table className="ps-table ps-cables">
				<thead>
					<tr>
						<th aria-label="Labeled" />
						<th>From</th>
						<th>To</th>
						<th>Group</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => (
						<tr key={r.key}>
							<td className="ps-box">☐</td>
							<td>{r.to ? end(r.from) : `${r.from.name} · ${r.from.n}`}</td>
							<td>{r.to ? end(r.to) : r.from.label}</td>
							<td>
								{gname[r.g] && (
									<>
										<span className="ps-dot" style={{ background: gname[r.g].color }} />
										{gname[r.g].name}
									</>
								)}
							</td>
						</tr>
					))}
					{!rows.length && (
						<tr>
							<td colSpan={4}>No cables yet: label or link ports in the port map.</td>
						</tr>
					)}
				</tbody>
			</table>
		</section>
	);
}

// Cutover sheet after the rack pages: per panel jack, direct links, per switch port.
// Black on white only: status words and group letters, no colour. Table headers repeat on each page.
function SchedulePage({ state }) {
	const tables = cableSchedule(state);
	if (!tables.some((t) => t.rows.length)) return null;
	const key = groupKey(state);
	return (
		<section className="ps-page ps-schedule">
			<header className="ps-head">
				<div>
					<h1>Cable schedule</h1>
					<p>
						Status: installed = cabled, do not move · to cable = planned cord · unpatched = punched, no front
						cord yet · reserved = spare port kept for a jack · free
						{key && <><br />Group letters: {key}</>}
					</p>
				</div>
				<p className="ps-date">{new Date().toLocaleDateString()}</p>
			</header>
			{tables.map((t) => (
				<div key={t.title} className="ps-sched">
					<h2>{t.title}</h2>
					{t.rows.length ? (
						<table className="ps-table">
							<thead>
								<tr>
									<th aria-label="Done" />
									{t.cols.map(([k, h]) => (
										<th key={k}>{h}</th>
									))}
								</tr>
							</thead>
							<tbody>
								{t.rows.map((r, i) => (
									<tr key={i}>
										<td className="ps-box">☐</td>
										{t.cols.map(([k]) => (
											<td key={k}>{r[k]}</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					) : (
						<p>None.</p>
					)}
				</div>
			))}
		</section>
	);
}

// Hidden on screen; the only thing shown when printing (see @media print in App.css)
export default function PrintSheet() {
	const { state } = useApp();
	return (
		<div className="print-sheet">
			{cablingRacks(state).flatMap(({ rack, devs }) => [
				<RackPage key={rack.id} rack={rack} state={state} />,
				devs.length > 0 && <CablingPage key={rack.id + "c"} rack={rack} devs={devs} state={state} />,
			])}
			<SchedulePage state={state} />
		</div>
	);
}
