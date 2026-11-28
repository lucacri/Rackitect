import { useState } from "react";
import { PORT_LBL } from "../data/constants";
import { useApp } from "../state/AppContext";
import { allDevices, netPorts, portKey, speedTier, splitKey } from "../state/ports";

const TIERS = [
	["25g", "25G+"],
	["10g", "10G"],
	["5g", "5G"],
	["2g5", "2.5G"],
	["1g", "1G"],
];

// Faceplate blocks: each port group, cut into 12-port blocks, odd ports on top
function blocks(ports) {
	const out = [];
	for (const p of ports) {
		const last = out.at(-1);
		if (last && last[0].group === p.group && last.length < 12) last.push(p);
		else out.push([p]);
	}
	return out;
}

export default function PortMap({ device }) {
	const { state, dispatch } = useApp();
	const [sel, setSel] = useState(null);
	const ports = netPorts(device);
	if (!ports.length) return null;

	const conns = state.conns ?? {};
	const devs = allDevices(state);
	const byId = Object.fromEntries(devs.map((d) => [d.id, d]));
	// The live peer of a port, or null (a deleted device leaves a dead link until reload)
	const peer = (key) => {
		const to = conns[key]?.to;
		if (!to) return null;
		const [id, n] = splitKey(to);
		return byId[id] ? { key: to, name: byId[id].name, n, label: conns[to]?.label } : null;
	};
	const peerText = (p) =>
		p ? `${p.name} · ${p.n}${p.label ? ` (${p.label})` : ""}` : "";
	const desc = (p) => `${PORT_LBL[p.t] ?? p.t}${p.s ? " " + p.s : ""}`;
	const setPort = (key, fields) => dispatch({ type: "SET_PORT", key, fields });

	const selPort = ports.find((p) => p.n === sel);
	const selKey = selPort && portKey(device.id, selPort.n);
	const used = ports.filter((p) => {
		const k = portKey(device.id, p.n);
		return conns[k]?.label || peer(k);
	});

	return (
		<div className="props-field">
			<label className="props-field-label">Port map</label>
			<div className="portmap" role="group" aria-label="Port map">
				{blocks(ports).map((b) => (
					<div
						key={b[0].n}
						className="portmap-block"
						style={{ gridTemplateRows: b.length > 1 ? "repeat(2, 20px)" : "20px" }}
					>
						{b.map((p) => {
							const k = portKey(device.id, p.n);
							const pr = peer(k);
							const label = conns[k]?.label;
							const tip = [`${p.n}: ${desc(p)}`, label, pr && "→ " + peerText(pr)]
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
										(label || pr) && "is-used",
										sel === p.n && "is-sel",
									]
										.filter(Boolean)
										.join(" ")}
									title={tip}
									aria-label={tip}
									aria-pressed={sel === p.n}
									onClick={() => setSel(sel === p.n ? null : p.n)}
								>
									{p.n}
								</button>
							);
						})}
					</div>
				))}
			</div>
			<div className="portmap-legend">
				{TIERS.filter(([t]) => ports.some((p) => speedTier(p.gbps) === t)).map(
					([t, name]) => (
						<span key={t}>
							<i className={"port-swatch sp-" + t} />
							{name}
						</span>
					),
				)}
				{ports.some((p) => p.poe) && (
					<span>
						<i className="port-swatch is-poe" />
						PoE
					</span>
				)}
				<span>filled = in use</span>
			</div>

			{selPort && (
				<div className="portmap-edit">
					<div className="portmap-edit-title">
						Port {selPort.n} · {desc(selPort)}
					</div>
					<input
						className="props-field-input"
						type="text"
						placeholder="What is plugged in (wall run, camera…)"
						aria-label={`Port ${selPort.n} label`}
						value={conns[selKey]?.label ?? ""}
						onChange={(e) => setPort(selKey, { label: e.target.value })}
					/>
					<select
						className="props-field-input"
						aria-label={`Port ${selPort.n} connects to`}
						value={peer(selKey)?.key ?? ""}
						onChange={(e) => setPort(selKey, { to: e.target.value })}
					>
						<option value="">Not linked to a port</option>
						{devs.map((d) => {
							const dp = netPorts(d).filter((p) => portKey(d.id, p.n) !== selKey);
							if (!dp.length) return null;
							return (
								<optgroup key={d.id} label={d.name}>
									{dp.map((p) => {
										const k = portKey(d.id, p.n);
										const taken = peer(k) && conns[k].to !== selKey;
										return (
											<option key={k} value={k}>
												{d.name} · {p.n} {desc(p)}
												{taken ? " (in use)" : ""}
											</option>
										);
									})}
								</optgroup>
							);
						})}
					</select>
				</div>
			)}

			{used.length > 0 && (
				<ul className="portmap-list">
					{used.map((p) => {
						const k = portKey(device.id, p.n);
						const pr = peer(k);
						return (
							<li key={p.n}>
								<button type="button" onClick={() => setSel(p.n)}>
									<b>{p.n}</b> {conns[k]?.label}
									{pr && <span className="props-muted"> → {peerText(pr)}</span>}
								</button>
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
