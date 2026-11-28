import { useApp } from "../state/AppContext";
import { useModal, useToast } from "../state/UIContext";
import {
	CAT_COLORS,
	CAT_NAMES,
	PORT_LBL,
	PORT_TYPES,
	PWR_TYPES,
} from "../data/constants";
import { rackSummary, findRow, uid } from "../state/helpers";
import { nudgeAction, rackOf, rackView } from "../state/racks";
import PortMap from "./PortMap";

// ── Rack summary view (nothing selected) ─────────────────────────────────────

function RackSummary() {
	const { state, dispatch } = useApp();
	const summaries = state.racks.map((r) => ({
		rack: r,
		...rackSummary(rackView(state, r.id)),
	}));
	const { w, pct } = summaries[0]; // power is the same for every rack
	const barColor = pct >= 90 ? "#c0392b" : pct >= 70 ? "#e67e22" : "#27ae60";

	return (
		<div className="props-body">
			{summaries.map(({ rack, uU, freeU }, i) => (
				<div key={rack.id}>
					<div
						className="props-section-title"
						style={i ? { marginTop: 16 } : undefined}
					>
						Rack summary
					</div>
					<div className="props-summary-row">
						<span className="props-label">Name</span>
						<span className="props-value">{rack.name}</span>
					</div>
					<div className="props-summary-row">
						<span className="props-label">Size</span>
						<span className="props-value">{rack.size}U</span>
					</div>
					<div className="props-summary-row">
						<span className="props-label">Used</span>
						<span className="props-value">{uU}U</span>
					</div>
					<div className="props-summary-row">
						<span className="props-label">Free</span>
						<span className="props-value">{freeU}U</span>
					</div>
				</div>
			))}

			<div className="props-section-title" style={{ marginTop: 16 }}>
				Power
			</div>
			<div className="props-summary-row">
				<span className="props-label">Draw</span>
				<span className="props-value">{w}W</span>
			</div>
			<div className="props-summary-row">
				<span className="props-label">Capacity</span>
				<span className="props-value">
					<input
						className="props-pwr-input"
						aria-label="Power capacity (W)"
						type="number"
						min={0}
						step={100}
						value={state.powerCap}
						onChange={(e) =>
							dispatch({ type: "SET_POWER_CAP", cap: +e.target.value })
						}
					/>
					W
				</span>
			</div>

			{state.powerCap > 0 && (
				<div className="power-bar-wrap">
					<div className="power-bar-track">
						<div
							className="power-bar-fill"
							style={{ width: pct + "%", background: barColor }}
						/>
					</div>
					<span className="power-bar-pct">{pct}%</span>
				</div>
			)}

			{Object.keys(state.devices).length > 0 && (
				<>
					<div className="props-section-title" style={{ marginTop: 16 }}>
						Devices in rack
					</div>
					<div className="props-device-list">
						{Object.values(state.devices).map((dev) => {
							const { bg, fg } = CAT_COLORS[dev.cat] ?? CAT_COLORS.custom;
							const rack = state.racks.find((r) => findRow(r.slots, dev.id) >= 0);
							const row = rack ? findRow(rack.slots, dev.id) : -1;
							return (
								<button
									key={dev.id}
									type="button"
									className="props-dev-row"
									style={{ background: bg, color: fg }}
									onClick={() =>
										dispatch({ type: "SELECT_DEVICE", deviceId: dev.id })
									}
								>
									<span className="props-dev-name">{dev.name}</span>
									<span className="props-dev-pos">
										{rack ? `${rack.name} · U${row + 1}` : ""}
									</span>
								</button>
							);
						})}
					</div>
				</>
			)}

			{Object.keys(state.devices).length === 0 && (
				<div className="props-empty">
					Drag devices from the library onto the rack to get started.
				</div>
			)}
		</div>
	);
}

// ── Device detail — inline edit form ─────────────────────────────────────────

function DeviceDetail({ device }) {
	const { state, dispatch } = useApp();
	const { openConfirm } = useModal();
	const toast = useToast();
	const inRack = !!rackOf(state, device.id);

	function nudge(delta) {
		const action = nudgeAction(state, [device.id], delta);
		if (action) dispatch(action);
		else toast(delta < 0 ? "No room above" : "No room below");
	}
	const { bg, fg } = CAT_COLORS[device.cat] ?? CAT_COLORS.custom;

	function set(fields) {
		dispatch({ type: "UPDATE_DEVICE", deviceId: device.id, fields });
	}

	function setPwr(fields) {
		set({ pwr: { ...device.pwr, ...fields } });
	}

	function addPort() {
		set({
			ports: [
				...(device.ports ?? []),
				{ _key: uid(), t: "ethernet", n: 1, s: "" },
			],
		});
	}

	function removePort(idx) {
		set({ ports: device.ports.filter((_, i) => i !== idx) });
	}

	function updatePort(idx, field, value) {
		set({
			ports: device.ports.map((p, i) =>
				i === idx ? { ...p, [field]: field === "n" ? +value : value } : p,
			),
		});
	}

	function handleDelete() {
		openConfirm(
			`Remove "${device.name}" from the rack?`,
			() => dispatch({ type: "DELETE_DEVICE", deviceId: device.id }),
			{ verb: "Remove" },
		);
	}

	const pwrType = device.pwr?.type ?? "passive";

	return (
		<div className="props-body">
			{/* Colour-coded header */}
			<div className="props-dev-header" style={{ background: bg, color: fg }}>
				<span className="props-dev-header-cat">
					{CAT_NAMES[device.cat] ?? device.cat}
				</span>
				<span className="props-dev-header-name">{device.name}</span>
			</div>

			{/* Name */}
			<div className="props-field">
				<label className="props-field-label" htmlFor="props-name">
					Name
				</label>
				<input
					id="props-name"
					className="props-field-input"
					type="text"
					value={device.name}
					onChange={(e) => set({ name: e.target.value })}
				/>
			</div>

			{/* Category */}
			<div className="props-field">
				<label className="props-field-label">Category</label>
				<div className="props-cat-grid">
					{Object.entries(CAT_COLORS).map(([cat, { bg: cbg, fg: cfg }]) => (
						<button
							key={cat}
							className={
								"props-cat-btn" + (device.cat === cat ? " is-selected" : "")
							}
							style={
								device.cat === cat
									? { background: cbg, color: cfg, borderColor: cfg }
									: {}
							}
							onClick={() => set({ cat })}
							title={CAT_NAMES[cat] ?? cat}
						>
							{CAT_NAMES[cat] ?? cat}
						</button>
					))}
				</div>
			</div>

			{/* Power */}
			<div className="props-field">
				<label className="props-field-label">Power</label>
				<div className="props-pwr-grid">
					{PWR_TYPES.map(({ key: pt, label }) => (
						<button
							key={pt}
							className={
								"props-pwr-btn" + (pwrType === pt ? " is-selected" : "")
							}
							onClick={() => setPwr({ type: pt })}
						>
							{label}
						</button>
					))}
				</div>
				{pwrType !== "passive" && (
					<div className="props-pwr-row">
						<input
							className="props-field-input"
							type="number"
							min={0}
							placeholder="Watts"
							aria-label="Power draw (W)"
							value={device.pwr?.w ?? 0}
							onChange={(e) => setPwr({ w: +e.target.value })}
							style={{ width: 72 }}
						/>
						<span className="props-label" style={{ alignSelf: "center" }}>
							W
						</span>
						<input
							className="props-field-input"
							type="text"
							placeholder="Connector"
							aria-label="Power connector"
							value={device.pwr?.conn ?? ""}
							onChange={(e) => setPwr({ conn: e.target.value })}
							style={{ flex: 1 }}
						/>
					</div>
				)}
			</div>

			{/* Ports */}
			<div className="props-field">
				<div className="props-ports-header">
					<label className="props-field-label">Ports</label>
					<button className="btn btn-sm" onClick={addPort}>
						+ Add
					</button>
				</div>
				{(!device.ports || device.ports.length === 0) && (
					<div className="props-muted" style={{ fontSize: 11 }}>
						No ports defined.
					</div>
				)}
				{device.ports?.map((p, i) => (
					<div key={i} className="props-port-edit-row">
						<select
							className="props-field-input"
							value={p.t}
							aria-label="Port type"
							onChange={(e) => updatePort(i, "t", e.target.value)}
							style={{ flex: 1, fontSize: 11, padding: "3px 5px" }}
						>
							{PORT_TYPES.map((pt) => (
								<option key={pt} value={pt}>
									{PORT_LBL[pt] ?? pt}
								</option>
							))}
						</select>
						<input
							className="props-field-input"
							type="number"
							min={1}
							max={96}
							value={p.n}
							aria-label="Port count"
							onChange={(e) => updatePort(i, "n", e.target.value)}
							style={{
								width: 40,
								textAlign: "right",
								fontSize: 11,
								padding: "3px 4px",
							}}
						/>
						<input
							className="props-field-input"
							type="text"
							placeholder="speed"
							value={p.s ?? ""}
							aria-label="Port speed"
							onChange={(e) => updatePort(i, "s", e.target.value)}
							style={{ width: 54, fontSize: 11, padding: "3px 4px" }}
						/>
						<button
							className="props-port-remove"
							onClick={() => removePort(i)}
							title="Remove"
						>
							×
						</button>
					</div>
				))}
			</div>

			<PortMap device={device} />

			{/* Notes */}
			<div className="props-field">
				<label className="props-field-label" htmlFor="props-notes">
					Notes
				</label>
				<textarea
					id="props-notes"
					className="props-field-input props-notes"
					rows={2}
					value={device.notes ?? ""}
					onChange={(e) => set({ notes: e.target.value })}
					placeholder="Optional notes…"
				/>
			</div>

			<div className="props-muted props-desk-hint" style={{ fontSize: 11, margin: "8px 0" }}>
				↑/↓ moves it one row. Drag it to move it anywhere; hold Alt (⌥) while
				dropping on another device to swap them.
			</div>

			{/* Actions */}
			<div className="props-actions">
				{inRack && (
					<div className="props-move">
						<button className="btn btn-sm" onClick={() => nudge(-1)}>
							▲ Move up
						</button>
						<button className="btn btn-sm" onClick={() => nudge(1)}>
							▼ Move down
						</button>
					</div>
				)}
				<button
					className="btn btn-danger btn-sm"
					style={{ width: "100%" }}
					onClick={handleDelete}
				>
					Remove from rack
				</button>
			</div>
		</div>
	);
}

// ── Multi-selection: group / ungroup ─────────────────────────────────────────

function MultiSelection({ devices }) {
	const { state, dispatch } = useApp();
	const toast = useToast();
	const groupId = devices[0].groupId;
	const isOneGroup = !!groupId && devices.every((d) => d.groupId === groupId);

	return (
		<div className="props-body">
			<div className="props-section-title">
				{isOneGroup ? "Group" : `${devices.length} selected`}
			</div>
			<div className="props-device-list">
				{devices.map((dev) => {
					const { bg, fg } = CAT_COLORS[dev.cat] ?? CAT_COLORS.custom;
					return (
						<div
							key={dev.id}
							className="props-dev-row"
							style={{ background: bg, color: fg }}
						>
							<span className="props-dev-name">{dev.name}</span>
						</div>
					);
				})}
			</div>
			<div className="props-muted" style={{ fontSize: 11, margin: "8px 0" }}>
				{isOneGroup
					? "Drag any member or press ↑/↓ to move the whole group. G ungroups, Delete removes."
					: "Shift- or ⌘-click devices to add or remove them. Drag or ↑/↓ moves them together. G groups, Delete removes."}
			</div>
			<div className="props-actions">
				{isOneGroup ? (
					<button
						className="btn btn-sm"
						style={{ width: "100%" }}
						onClick={() => dispatch({ type: "UNGROUP", groupId })}
					>
						Ungroup
					</button>
				) : (
					<button
						className="btn btn-sm"
						style={{ width: "100%" }}
						onClick={() =>
							new Set(devices.map((d) => rackOf(state, d.id))).size > 1
								? toast("Groups must be in one rack")
								: dispatch({
										type: "GROUP_DEVICES",
										ids: devices.map((d) => d.id),
									})
						}
					>
						Group as one unit
					</button>
				)}
			</div>
		</div>
	);
}

// ── PropertiesPanel ───────────────────────────────────────────────────────────

export default function PropertiesPanel() {
	const { state } = useApp();
	const selDev = state.selId ? state.devices[state.selId] : null;
	const multi = (state.selIds ?? [])
		.map((id) => state.devices[id])
		.filter(Boolean);

	return (
		<aside className="panel-right">
			<div className="panel-head">{selDev ? "Properties" : "Rack info"}</div>
			{multi.length > 1 ? (
				<MultiSelection devices={multi} />
			) : selDev ? (
				<DeviceDetail device={selDev} />
			) : (
				<RackSummary />
			)}
		</aside>
	);
}
