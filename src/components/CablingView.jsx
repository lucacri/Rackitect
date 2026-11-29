import { useState } from "react";
import { useApp } from "../state/AppContext";
import { uid } from "../state/helpers";
import { allDevices, mainPeer, netPorts, portKey, splitKey } from "../state/ports";
import { rackSheet } from "../state/printSheet";
import { Faceplate, PortFields, SpeedLegend } from "./PortMap";

const PALETTE = ["#e8590c", "#2f9e44", "#1c7ed6", "#ae3ec9", "#f08c00", "#0ca678", "#e64980", "#5c7cfa"];
const PRESETS = ["Cameras", "APs", "Servers", "Uplinks"];
const DRAG_TYPE = "text/x-rack-port";

// Networked devices of each rack, top to bottom, shelved items after their shelf
export function cablingRacks(state) {
	return state.racks.map((rack) => ({
		rack,
		devs: rackSheet(state, rack)
			.rows.flatMap(({ dev, shelved }) => [dev, ...shelved])
			.filter((d) => netPorts(d).length),
	}));
}

// Port group list: add, rename, recolor, remove
export function GroupLegend({ editable }) {
	const { state, dispatch } = useApp();
	const groups = state.portGroups ?? [];
	const counts = {};
	for (const v of Object.values(state.conns ?? {})) if (v.g) counts[v.g] = (counts[v.g] ?? 0) + 1;
	const save = (next, typing) => dispatch({ type: "SET_PORT_GROUPS", groups: next, typing });
	const add = (name) =>
		save([...groups, { id: uid(), name, color: PALETTE[groups.length % PALETTE.length] }]);
	const edit = (id, f, typing) => save(groups.map((g) => (g.id === id ? { ...g, ...f } : g)), typing);

	if (!editable)
		return groups.length ? (
			<div className="cab-groups">
				{groups.map((g) => (
					<span key={g.id} className="cab-group">
						<i className="port-swatch" style={{ background: g.color }} />
						{g.name} ({counts[g.id] ?? 0})
					</span>
				))}
			</div>
		) : null;

	return (
		<div className="cab-groups">
			<b>Port groups</b>
			{groups.map((g) => (
				<span key={g.id} className="cab-group">
					<input
						type="color"
						value={g.color}
						aria-label={`${g.name} color`}
						onChange={(e) => edit(g.id, { color: e.target.value }, g.id)}
					/>
					<input
						className="props-field-input"
						value={g.name}
						aria-label="Group name"
						onChange={(e) => edit(g.id, { name: e.target.value }, g.id)}
					/>
					<small>{counts[g.id] ?? 0}</small>
					<button
						type="button"
						className="btn btn-sm"
						title={`Remove ${g.name} (ports keep their cables)`}
						aria-label={`Remove ${g.name}`}
						onClick={() => save(groups.filter((x) => x.id !== g.id))}
					>
						×
					</button>
				</span>
			))}
			{PRESETS.filter((n) => !groups.some((g) => g.name === n)).map((n) => (
				<button key={n} type="button" className="btn btn-sm" onClick={() => add(n)}>
					+ {n}
				</button>
			))}
			<button type="button" className="btn btn-sm" onClick={() => add(`Group ${groups.length + 1}`)}>
				+ Group
			</button>
		</div>
	);
}

export default function CablingView() {
	const { state, dispatch } = useApp();
	const [sel, setSel] = useState([]);
	const [anchor, setAnchor] = useState(null);
	const [mode, setMode] = useState(null); // null | "move" | "range": what the next port click does
	const [hover, setHover] = useState(null);

	const conns = state.conns ?? {};
	const groups = state.portGroups ?? [];
	const devs = allDevices(state);
	const byId = Object.fromEntries(devs.map((d) => [d.id, d]));
	const racks = cablingRacks(state);
	const peers = new Set([...sel, hover].map((k) => k && conns[k]?.to).filter(Boolean));
	const swap = (a, b) => dispatch({ type: "SWAP_PORTS", a, b });

	function range(a, b) {
		const [id, x] = splitKey(a);
		const y = splitKey(b)[1];
		const out = [];
		for (let n = Math.min(x, y); n <= Math.max(x, y); n++) out.push(portKey(id, n));
		return out;
	}

	function onPort(k, e) {
		const sameDev = anchor && splitKey(anchor)[0] === splitKey(k)[0];
		if (mode === "move" && sel.length === 1) {
			swap(sel[0], k);
			setSel([k]);
			setAnchor(k);
		} else if ((mode === "range" || e.shiftKey) && sameDev) {
			setSel(range(anchor, k));
		} else if (e.metaKey || e.ctrlKey) {
			setSel(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]);
			setAnchor(k);
		} else {
			setSel(sel.length === 1 && sel[0] === k ? [] : [k]);
			setAnchor(k);
		}
		setMode(null);
	}

	const portProps = (k) => {
		const used = !!(conns[k]?.label || conns[k]?.to);
		return {
			draggable: used,
			onDragStart: (e) => {
				e.dataTransfer.setData(DRAG_TYPE, k);
				e.dataTransfer.effectAllowed = "move";
			},
			onDragOver: (e) => {
				if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
			},
			onDrop: (e) => {
				const from = e.dataTransfer.getData(DRAG_TYPE);
				if (!from) return;
				e.preventDefault();
				swap(from, k);
				setSel([k]);
				setAnchor(k);
			},
			onMouseEnter: () => setHover(k),
			onMouseLeave: () => setHover(null),
		};
	};

	const selGroups = new Set(sel.map((k) => conns[k]?.g ?? ""));
	const setGroup = (g) =>
		dispatch({ type: "BATCH", actions: sel.map((key) => ({ type: "SET_PORT", key, fields: { g } })) });

	return (
		<div className="cabling">
			<GroupLegend editable />

			<div className="cab-bar" role="status">
				{mode === "move" ? (
					<>
						Click the port to move this cable to (it swaps if that port is used).
						<button type="button" className="btn btn-sm" onClick={() => setMode(null)}>
							Cancel
						</button>
					</>
				) : mode === "range" ? (
					<>
						Click the last port of the range on the same device.
						<button type="button" className="btn btn-sm" onClick={() => setMode(null)}>
							Cancel
						</button>
					</>
				) : sel.length ? (
					<>
						<b>
							{sel.length} port{sel.length > 1 ? "s" : ""}
						</b>
						<select
							className="props-field-input"
							aria-label="Group for the selected ports"
							value={selGroups.size === 1 ? [...selGroups][0] : "mixed"}
							onChange={(e) => setGroup(e.target.value)}
						>
							{selGroups.size > 1 && <option value="mixed" disabled>Mixed groups</option>}
							<option value="">No group</option>
							{groups.map((g) => (
								<option key={g.id} value={g.id}>
									{g.name}
								</option>
							))}
						</select>
						{sel.length === 1 && (
							<>
								<button type="button" className="btn btn-sm" onClick={() => setMode("move")}>
									Move to…
								</button>
								<button type="button" className="btn btn-sm" onClick={() => setMode("range")}>
									Select range…
								</button>
							</>
						)}
						<button type="button" className="btn btn-sm" onClick={() => setSel([])}>
							Clear
						</button>
					</>
				) : (
					<span className="props-muted">
						Click a port to select it, shift-click another on the same device for a range. Drag a used
						port onto another to move its cable; the far end stays linked.
					</span>
				)}
			</div>
			{sel.length === 1 && !mode && <PortFields portK={sel[0]} />}

			<div className="portmap-legend">
				<SpeedLegend ports={devs.flatMap(netPorts)} />
				<span>
					<i className="port-swatch is-peer-swatch" />
					far end of the selected or hovered port
				</span>
			</div>

			{racks.map(({ rack, devs: rd }) => (
				<section key={rack.id} className="cab-rack" aria-label={`${rack.name} cabling`}>
					<h2>{rack.name}</h2>
					{!rd.length && <p className="props-muted">No networked devices in this rack.</p>}
					{rd.map((d) => {
						const mp = d.pwr?.type === "passive" ? mainPeer(conns, d.id) : null;
						return (
							<div key={d.id} className="cab-dev">
								<div className="cab-dev-head">
									<button
										type="button"
										className="cab-dev-name"
										title="Show in Details"
										onClick={() => dispatch({ type: "SELECT_DEVICE", deviceId: d.id })}
									>
										{d.name}
									</button>
									{mp?.off > 0 && byId[mp.id] && (
										<button
											type="button"
											className="btn btn-sm"
											title={`Move cables on ${byId[mp.id].name} so jack N links to port N`}
											onClick={() => dispatch({ type: "ALIGN_PORTS", devId: d.id, peerId: mp.id })}
										>
											Line up with {byId[mp.id].name}
										</button>
									)}
								</div>
								<Faceplate
									device={d}
									conns={conns}
									byId={byId}
									groups={groups}
									sel={new Set(sel)}
									hi={peers}
									onPort={onPort}
									portProps={portProps}
								/>
							</div>
						);
					})}
				</section>
			))}
		</div>
	);
}
