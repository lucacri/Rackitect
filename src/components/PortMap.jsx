import { useState } from "react";
import { PORT_LBL } from "../data/constants";
import { useApp } from "../state/AppContext";
import { cableSide, rearLink } from "../state/wires";
import { allDevices, faceLines, moduleOf, netPorts, portKey, speedTier, splitKey } from "../state/ports";

const TIERS = [
	["25g", "25G+"],
	["10g", "10G"],
	["5g", "5G"],
	["2g5", "2.5G"],
	["1g", "1G"],
];

export const portDesc = (p) => `${PORT_LBL[p.t] ?? p.t}${p.s ? " " + p.s : ""}`;

// The live peer of a port, or null (a deleted device leaves a dead link until reload).
// end "back": the device port cabled behind a patch panel jack (see ports.js).
export function peerOf(conns, byId, key, end = "to") {
	const to = conns[key]?.[end];
	if (!to) return null;
	const [id, n] = splitKey(to);
	return byId[id] ? { key: to, name: byId[id].name, n, label: conns[to]?.label } : null;
}

export const peerText = (p) =>
	p ? `${p.name} · ${p.n}${p.label ? ` (${p.label})` : ""}` : "";

// One device's ports as a faceplate. sel/hi: Sets of "devId:n" keys to outline / highlight.
// portProps(key, port) adds handlers (click, drag) per port.
export function Faceplate({ device, conns, byId, groups = [], sel, hi, portProps, onPort }) {
	const color = Object.fromEntries(groups.map((g) => [g.id, g]));
	return (
		<div className="portmap" role="group" aria-label={`${device.name} ports`}>
			{faceLines(device).map((line) => (
				<div key={line[0].ports[0].n} className="portmap-line">
				{line.map((b) => (
				<div
					key={b.ports[0].n}
					className="portmap-block"
					style={{ gridTemplateRows: `repeat(${b.rows}, var(--pw))` }}
				>
					{b.ports.map((p) => {
						const k = portKey(device.id, p.n);
						const pr = peerOf(conns, byId, k);
						const bk = peerOf(conns, byId, k, "back");
						const { label, g } = conns[k] ?? {};
						const grp = color[g];
						const tip = [`${p.n}: ${portDesc(p)}`, moduleOf(device, p.n), grp && `Group: ${grp.name}`, label, pr && "→ " + peerText(pr), bk && "Back: " + peerText(bk)]
							.filter(Boolean)
							.join("\n");
						return (
							<button
								key={p.n}
								type="button"
								className={[
									"port",
									"sp-" + speedTier(p.gbps),
									p.t !== "ethernet" && "is-sfp",
									p.poe && "is-poe",
									(label || pr || bk) && "is-used",
									grp && "has-g",
									sel?.has(k) && "is-sel",
									hi?.has(k) && "is-peer",
								]
									.filter(Boolean)
									.join(" ")}
								style={grp ? { "--g": grp.color } : undefined}
								title={tip}
								aria-label={tip}
								aria-pressed={!!sel?.has(k)}
								onClick={onPort && ((e) => onPort(k, e))}
								{...portProps?.(k, p)}
							>
								{p.n}
							</button>
						);
					})}
				</div>
				))}
				</div>
			))}
		</div>
	);
}

export function SpeedLegend({ ports }) {
	return (
		<>
			{TIERS.filter(([t]) => ports.some((p) => speedTier(p.gbps) === t)).map(([t, name]) => (
				<span key={t}>
					<i className={"port-swatch sp-" + t} />
					{name}
				</span>
			))}
			{ports.some((p) => p.poe) && (
				<span>
					<i className="port-swatch is-poe" />
					PoE
				</span>
			)}
			<span>filled = in use</span>
		</>
	);
}

// Label and link fields for one port ("devId:n")
export function PortFields({ portK }) {
	const { state, dispatch } = useApp();
	const conns = state.conns ?? {};
	const devs = allDevices(state);
	const byId = Object.fromEntries(devs.map((d) => [d.id, d]));
	const [id, n] = splitKey(portK);
	const port = netPorts(byId[id]).find((p) => p.n === n);
	if (!port) return null;
	const setPort = (fields) => dispatch({ type: "SET_PORT", key: portK, fields });
	const jack = byId[id].pwr?.type === "passive";
	const cord = conns[portK]?.to && conns[conns[portK].to]?.to === portK; // a patch cord, not a run behind a jack
	return (
		<div className="portmap-edit">
			<div className="portmap-edit-title">
				{byId[id].name} · port {n} · {portDesc(port)}
				{moduleOf(byId[id], n) && ` · ${moduleOf(byId[id], n)}`}
			</div>
			<input
				className="props-field-input"
				type="text"
				placeholder="What is plugged in (wall run, camera…)"
				aria-label={`Port ${n} label`}
				value={conns[portK]?.label ?? ""}
				onChange={(e) => setPort({ label: e.target.value })}
			/>
			<select
				className="props-field-input"
				aria-label={`Port ${n} connects to`}
				disabled={!!conns[portK]?.done}
				value={peerOf(conns, byId, portK)?.key ?? ""}
				onChange={(e) => setPort({ to: e.target.value })}
			>
				<option value="">Not linked to a port</option>
				{devs.map((d) => {
					const dp = netPorts(d).filter((p) => portKey(d.id, p.n) !== portK);
					if (!dp.length) return null;
					return (
						<optgroup key={d.id} label={d.name}>
							{dp.map((p) => {
								const k = portKey(d.id, p.n);
								// a jack's back is free even when its front cord is in
								const taken = rearLink(byId, portK, k)
									? !!conns[k]?.back && conns[k].back !== portK
									: peerOf(conns, byId, k) && conns[k].to !== portK;
								return (
									<option key={k} value={k}>
										{d.name} · {p.n} {portDesc(p)}
										{taken ? " (in use)" : ""}
									</option>
								);
							})}
						</optgroup>
					);
				})}
			</select>
			{jack && (
				<select
					className="props-field-input"
					aria-label={`Port ${n} back connects to`}
					value={peerOf(conns, byId, portK, "back")?.key ?? ""}
					onChange={(e) => setPort({ back: e.target.value })}
				>
					<option value="">Back: no device cable (wall run or empty)</option>
					{devs
						.filter((d) => d.pwr?.type !== "passive")
						.map((d) => (
							<optgroup key={d.id} label={d.name}>
								{netPorts(d).map((p) => {
									const k = portKey(d.id, p.n);
									return (
										<option key={k} value={k} disabled={!!conns[k]?.done}>
											Back: {d.name} · {p.n} {portDesc(p)}
											{conns[k]?.to && conns[k].to !== portK ? " (in use)" : ""}
										</option>
									);
								})}
							</optgroup>
						))}
				</select>
			)}
			{cord && peerOf(conns, byId, portK) && (
				<select
					className="props-field-input"
					aria-label={`Port ${n} cable side`}
					value={conns[portK].side ?? ""}
					onChange={(e) => setPort({ side: e.target.value })}
				>
					<option value="">
						Cable side: auto ({cableSide({ ...conns, [portK]: { to: conns[portK].to } }, byId, portK, conns[portK].to)})
					</option>
					<option value="front">Cable side: front</option>
					<option value="back">Cable side: back</option>
				</select>
			)}
			{cord && peerOf(conns, byId, portK) && (
				<label className="props-face-num">
					<input
						type="checkbox"
						checked={!!conns[portK].done}
						onChange={(e) => setPort({ done: e.target.checked })}
					/>{" "}
					Installed (do not move)
				</label>
			)}
		</div>
	);
}

export default function PortMap({ device }) {
	const { state } = useApp();
	const [sel, setSel] = useState(null);
	const ports = netPorts(device);
	if (!ports.length) return null;

	const conns = state.conns ?? {};
	const byId = Object.fromEntries(allDevices(state).map((d) => [d.id, d]));
	const selKey = sel && portKey(device.id, sel);
	const used = ports.filter((p) => {
		const k = portKey(device.id, p.n);
		return conns[k]?.label || peerOf(conns, byId, k) || peerOf(conns, byId, k, "back");
	});

	return (
		<div className="props-field">
			<label className="props-field-label">Port map</label>
			<Faceplate
				device={device}
				conns={conns}
				byId={byId}
				groups={state.portGroups}
				sel={new Set(selKey ? [selKey] : [])}
				onPort={(k) => setSel(k === selKey ? null : splitKey(k)[1])}
			/>
			<div className="portmap-legend">
				<SpeedLegend ports={ports} />
			</div>

			{selKey && <PortFields portK={selKey} />}

			{used.length > 0 && (
				<ul className="portmap-list">
					{used.map((p) => {
						const k = portKey(device.id, p.n);
						const pr = peerOf(conns, byId, k);
						const bk = peerOf(conns, byId, k, "back");
						return (
							<li key={p.n}>
								<button type="button" onClick={() => setSel(p.n)}>
									<b>{p.n}</b> {conns[k]?.label}
									{pr && <span className="props-muted"> → {peerText(pr)}</span>}
									{bk && <span className="props-muted"> · back: {peerText(bk)}</span>}
								</button>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
