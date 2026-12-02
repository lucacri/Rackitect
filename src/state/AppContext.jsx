import {
	createContext,
	useContext,
	useReducer,
	useEffect,
	useState,
} from "react";
import {
	DEFAULT_STATE,
	canPlace,
	canPlaceOnShelf,
	groupMembers,
	insertPlan,
	keepShelfCat,
	mkSlot,
	normalizeState,
	placeDeviceInSlots,
	planMoves,
	removeDeviceFromSlots,
	uid,
} from "./helpers";
import { alignPorts, allDevices, netPorts, normalizePortGroups, setPort, splitKey, swapPorts } from "./ports";
import { clampSize, mkRack, rackOf, rackView, withRackSlots } from "./racks";
import { usePlanFile } from "./planFile";
import { rearLink } from "./wires";

export const INIT = DEFAULT_STATE;

// ── Reducer ───────────────────────────────────────────────────────────────────

// Re-place one rack's devices; those that no longer fit are dropped (other racks' devices stay)
function rebuildPlacedDevices(devices, slots, rackSize) {
	let rebuiltSlots = Array.from({ length: rackSize }, mkSlot);
	const keptDevices = { ...devices };
	const placed = new Set();

	for (let rowIndex = 0; rowIndex < slots.length; rowIndex++) {
		const slot = slots[rowIndex];
		if (!slot || slot.spanOf || !Array.isArray(slot.items)) continue;
		for (const item of slot.items) {
			const device = devices[item.id];
			if (!device || placed.has(device.id)) continue;
			if (!canPlace(rebuiltSlots, rackSize, rowIndex, device)) {
				delete keptDevices[device.id];
				continue;
			}
			placed.add(device.id);
			rebuiltSlots = placeDeviceInSlots(rebuiltSlots, device, rowIndex);
		}
	}

	return { devices: keptDevices, slots: rebuiltSlots };
}

// Run a single-rack case body on one rack's view and write its slots back.
// Unknown rack, or `fn` returning the view itself, leaves `state` untouched.
function onRack(state, rackId, fn) {
	const view = rackView(state, rackId);
	if (!view) return state;
	const next = fn(view);
	return next === view ? state : withRackSlots(next, rackId, next.slots);
}

const mapRacks = (state, fn) => ({ ...state, racks: state.racks.map(fn) });

// Take a device out of whichever rack holds it
const unplace = (state, deviceId) =>
	mapRacks(state, (r) => ({ ...r, slots: removeDeviceFromSlots(r.slots, deviceId) }));

// Drop selection ids and single-member groups left behind by delete, shelve, clear, resize or load
function tidy(state) {
	const live = (id) => !!state.devices[id];
	const selIds = (state.selIds ?? []).filter(live);
	const selId = live(state.selId) ? state.selId : (selIds.at(-1) ?? null);
	const counts = {};
	for (const d of Object.values(state.devices))
		if (d.groupId) counts[d.groupId] = (counts[d.groupId] ?? 0) + 1;
	const lone = Object.values(state.devices).filter(
		(d) => d.groupId && counts[d.groupId] < 2,
	);
	if (
		selIds.length === (state.selIds ?? []).length &&
		selId === state.selId &&
		!lone.length
	)
		return state;
	const devices = { ...state.devices };
	for (const { groupId: _g, ...rest } of lone) devices[rest.id] = rest;
	return { ...state, devices, selId, selIds };
}

export function reducer(state, action) {
	return tidy(baseReducer(state, action));
}

function baseReducer(state, action) {
	switch (action.type) {
		case "LOAD":
			return normalizeState(action.payload);

		case "SET_RACK_NAME":
			if (!state.racks.some((r) => r.id === action.rackId)) return state;
			return mapRacks(state, (r) =>
				r.id === action.rackId ? { ...r, name: action.name } : r,
			);

		case "SET_RACK_SIZE": {
			const newSize = clampSize(action.newSize);
			const rack = state.racks.find((r) => r.id === action.rackId);
			if (!rack || newSize === null || newSize === rack.size) return state;
			// Old slots in full, so devices below the new size are dropped, not orphaned
			const { devices, slots } = rebuildPlacedDevices(
				state.devices,
				rack.slots,
				newSize,
			);
			return {
				...mapRacks(state, (r) =>
					r.id === rack.id ? { ...r, size: newSize, slots } : r,
				),
				devices,
				selId: state.selId && devices[state.selId] ? state.selId : null,
			};
		}

		case "ADD_RACK":
			return {
				...state,
				racks: [...state.racks, mkRack(`Rack ${state.racks.length + 1}`, 12)],
			};

		case "REMOVE_RACK": {
			const rack = state.racks.find((r) => r.id === action.rackId);
			if (!rack || state.racks.length < 2) return state;
			const devices = { ...state.devices };
			for (const slot of rack.slots)
				for (const it of slot.items) delete devices[it.id]; // shelved items go with their shelf
			return {
				...state,
				racks: state.racks.filter((r) => r !== rack),
				devices,
			};
		}

		case "SET_LAYOUT":
			return ["side", "stack"].includes(action.layout) &&
				action.layout !== state.layout
				? { ...state, layout: action.layout }
				: state;

		case "SET_POWER_CAP":
			return { ...state, powerCap: action.cap };

		case "PLACE_DEVICE":
			return onRack(state, action.rackId, (state) => {
				const { device, rowIndex } = action;
				if (
					!device ||
					state.devices[device.id] ||
					!canPlace(state.slots, state.rackSize, rowIndex, device)
				)
					return state;
				return {
					...state,
					devices: { ...state.devices, [device.id]: device },
					slots: placeDeviceInSlots(state.slots, device, rowIndex),
				};
			});

		case "INSERT_DEVICE":
			return onRack(state, action.rackId, (state) => {
				// Place a new device on a full row, pushing rows down (or up when there is no room below)
				const { device, rowIndex } = action;
				if (!device || state.devices[device.id]) return state;
				const slots = insertPlan(state, device, rowIndex);
				if (!slots) return state;
				return {
					...state,
					devices: { ...state.devices, [device.id]: device },
					slots,
				};
			});

		case "MOVE_DEVICES": {
			// Atomic multi-move (swap, group move, into another rack): all fit or nothing changes.
			// Planned in the target rack; moved ids then leave every other rack.
			const moves = action.moves ?? [];
			const view = rackView(state, action.rackId);
			const slots = view && planMoves(view, moves);
			if (!slots) return state;
			return mapRacks(state, (r) =>
				r.id === action.rackId
					? { ...r, slots }
					: {
							...r,
							slots: moves.reduce(
								(acc, m) => removeDeviceFromSlots(acc, m.id),
								r.slots,
							),
						},
			);
		}

		case "GROUP_DEVICES": {
			const ids = (action.ids ?? []).filter((id) => state.devices[id]);
			if (ids.length < 2) return state;
			if (new Set(ids.map((id) => rackOf(state, id))).size > 1) return state; // a group lives in one rack
			const groupId = uid();
			const devices = { ...state.devices };
			for (const id of ids) devices[id] = { ...devices[id], groupId };
			return { ...state, devices };
		}

		case "UNGROUP": {
			const devices = Object.fromEntries(
				Object.entries(state.devices).map(([id, dev]) => {
					if (!action.groupId || dev.groupId !== action.groupId)
						return [id, dev];
					const { groupId: _g, ...rest } = dev;
					return [id, rest];
				}),
			);
			return { ...state, devices };
		}

		case "MOVE_DEVICE_TO_SHELF": {
			const { deviceId, shelfId } = action;
			const device = state.devices[deviceId];
			const shelf = state.devices[shelfId];
			if (!device || !canPlaceOnShelf(shelf, device)) return state;
			const devices = { ...state.devices };
			delete devices[deviceId];
			const { groupId: _g, ...loose } = device; // shelved items leave their group
			devices[shelfId] = {
				...shelf,
				shelved: [...(shelf.shelved ?? []), loose],
			};
			return {
				...unplace(state, deviceId),
				devices,
				selId: state.selId === deviceId ? null : state.selId,
			};
		}

		case "MOVE_SHELF_ITEM": {
			const { deviceId, fromShelfId, toShelfId } = action;
			const fromShelf = state.devices[fromShelfId];
			const toShelf = state.devices[toShelfId];
			const device = fromShelf?.shelved?.find((it) => it.id === deviceId);
			if (
				!device ||
				!toShelf ||
				fromShelfId === toShelfId ||
				!canPlaceOnShelf(toShelf, device)
			)
				return state;
			return {
				...state,
				devices: {
					...state.devices,
					[fromShelfId]: {
						...fromShelf,
						shelved: fromShelf.shelved.filter((it) => it.id !== deviceId),
					},
					[toShelfId]: {
						...toShelf,
						shelved: [...(toShelf.shelved ?? []), device],
					},
				},
			};
		}

		case "MOVE_SHELF_ITEM_TO_RACK":
			return onRack(state, action.rackId, (state) => {
				const { deviceId, shelfId, rowIndex } = action;
				const shelf = state.devices[shelfId];
				const device = shelf?.shelved?.find((it) => it.id === deviceId);
				if (!device || !canPlace(state.slots, state.rackSize, rowIndex, device))
					return state;
				return {
					...state,
					devices: {
						...state.devices,
						[device.id]: device,
						[shelfId]: {
							...shelf,
							shelved: shelf.shelved.filter((it) => it.id !== deviceId),
						},
					},
					slots: placeDeviceInSlots(state.slots, device, rowIndex),
				};
			});

		case "DELETE_DEVICE": {
			const { deviceId } = action;
			const devices = { ...state.devices };
			delete devices[deviceId];
			return {
				...unplace(state, deviceId),
				devices,
				selId: state.selId === deviceId ? null : state.selId,
				selIds: (state.selIds ?? []).filter((id) => id !== deviceId),
			};
		}

		case "SELECT_DEVICE": {
			const { deviceId, additive } = action;
			if (!deviceId) return { ...state, selId: null, selIds: [] };
			if (additive) {
				const cur = state.selIds?.length
					? state.selIds
					: state.selId
						? [state.selId]
						: [];
				const selIds = cur.includes(deviceId)
					? cur.filter((id) => id !== deviceId)
					: [...cur, deviceId];
				return { ...state, selId: selIds.at(-1) ?? null, selIds };
			}
			const view = rackView(state, rackOf(state, deviceId));
			const members = view
				? groupMembers(view, state.devices[deviceId]?.groupId)
				: [];
			return {
				...state,
				selId: deviceId,
				selIds: members.length > 1 ? members : [deviceId],
			};
		}

		case "UPDATE_DEVICE": {
			const dev = state.devices[action.deviceId];
			if (!dev) return state;
			const { u: _u, uH: _uH, ...safeFields } = action.fields ?? {};
			const next = { ...dev, ...safeFields };
			next.cat = keepShelfCat(dev, next.cat);
			return {
				...state,
				devices: { ...state.devices, [action.deviceId]: next },
			};
		}

		case "SET_PORT": {
			// fields: { label?, to?, back?, g?, side? } for port `key` ("devId:n"); `to: ""` unlinks, `side: ""` = derived.
			// back: the device port behind panel jack `key`. A `to` between a jack and a computer is such a run.
			const devs = allDevices(state);
			const byId = Object.fromEntries(devs.map((d) => [d.id, d]));
			const { key, fields: { ...fields } = {} } = action;
			if (!byId[splitKey(key)[0]]) return state;
			if (fields.to && !byId[splitKey(fields.to)[0]]) return state;
			if ("back" in fields && (byId[splitKey(key)[0]].pwr?.type !== "passive" || (fields.back && !byId[splitKey(fields.back)[0]])))
				return state;
			const rear = fields.to && rearLink(byId, key, fields.to);
			if (rear) {
				// the jack's own front cord (and its installed tick) is not touched
				if (state.conns?.[rear.dev]?.done) return state;
				delete fields.to;
				const conns = setPort(state.conns ?? {}, rear.jack, { back: rear.dev });
				return { ...state, conns: setPort(conns, key, fields) };
			}
			if ("back" in fields && state.conns?.[fields.back]?.done) return state;
			if (fields.side && fields.side !== "front" && fields.side !== "back") return state;
			if (fields.g && !(state.portGroups ?? []).some((g) => g.id === fields.g)) return state;
			// an installed cable is not relinked, and nothing is linked onto one: untick it first
			if ("to" in fields && (state.conns?.[key]?.done || state.conns?.[fields.to]?.done)) return state;
			return { ...state, conns: setPort(state.conns ?? {}, key, fields) };
		}

		case "SWAP_PORTS": {
			// Move port a's cable to port b (swapping); both must be real network ports
			const count = Object.fromEntries(allDevices(state).map((d) => [d.id, netPorts(d).length]));
			const ok = (k) => {
				const [id, n] = splitKey(k);
				return n >= 1 && n <= (count[id] ?? 0);
			};
			if (!ok(action.a) || !ok(action.b)) return state;
			const conns = swapPorts(state.conns ?? {}, action.a, action.b);
			return conns === state.conns ? state : { ...state, conns };
		}

		case "ALIGN_PORTS": {
			const devs = allDevices(state);
			const peer = devs.find((d) => d.id === action.peerId);
			if (!peer || !devs.some((d) => d.id === action.devId)) return state;
			const conns = alignPorts(state.conns ?? {}, action.devId, peer.id, netPorts(peer).length);
			return conns === state.conns ? state : { ...state, conns };
		}

		case "SET_PORT_GROUPS": {
			// Replaces the group list; ports tagged with a removed group lose the tag
			const portGroups = normalizePortGroups(action.groups);
			const ids = new Set(portGroups.map((g) => g.id));
			let conns = state.conns ?? {};
			for (const [k, v] of Object.entries(conns))
				if (v.g && !ids.has(v.g)) conns = setPort(conns, k, { g: "" });
			return { ...state, portGroups, conns };
		}

		case "ADD_CUSTOM_LIB":
			return { ...state, customLib: [...state.customLib, action.entry] };

		case "UPDATE_LIB": {
			const { libId, fields, isBuiltin } = action;
			let libOverrides = state.libOverrides;
			let customLib = state.customLib;
			if (isBuiltin) {
				libOverrides = { ...libOverrides, [libId]: fields };
			} else {
				customLib = customLib.map((l) =>
					l.libId === libId ? { ...l, ...fields } : l,
				);
			}
			// Propagate display-only changes to already-placed instances, shelved ones too.
			// Size changes affect future placements only; slots remain the source of placed size.
			const sync = (dev) =>
				dev.libId === libId
					? {
							...dev,
							name: fields.name,
							cat: keepShelfCat(dev, fields.cat),
							pwr: fields.pwr,
							ports: fields.ports,
						}
					: dev;
			const devices = Object.fromEntries(
				Object.entries(state.devices).map(([id, dev]) => {
					const d = sync(dev);
					return [id, d.shelved ? { ...d, shelved: d.shelved.map(sync) } : d];
				}),
			);
			return { ...state, libOverrides, customLib, devices };
		}

		// ── Shelf actions ─────────────────────────────────────────────────────────

		case "PLACE_ON_SHELF": {
			// device: a new device (from the library), not yet in state.devices
			const { shelfId, device } = action;
			const shelf = state.devices[shelfId];
			if (!device || state.devices[device.id] || !canPlaceOnShelf(shelf, device))
				return state;
			return {
				...state,
				devices: {
					...state.devices,
					[shelfId]: { ...shelf, shelved: [...(shelf.shelved ?? []), device] },
				},
			};
		}

		case "REMOVE_FROM_SHELF": {
			// Delete a shelved item without re-placing it
			const { shelfId, deviceId } = action;
			const shelf = state.devices[shelfId];
			if (!shelf) return state;
			return {
				...state,
				devices: {
					...state.devices,
					[shelfId]: {
						...shelf,
						shelved: (shelf.shelved ?? []).filter((it) => it.id !== deviceId),
					},
				},
			};
		}

		case "CLEAR_RACK":
			return {
				...mapRacks(state, (r) => ({
					...r,
					slots: Array.from({ length: r.size }, mkSlot),
				})),
				devices: {},
				conns: {},
				selId: null,
				selIds: [],
			};

		default:
			return state;
	}
}

// ── Undo history ──────────────────────────────────────────────────────────────

const HISTORY_CAP = 50;

export const initHistory = (present) => ({
	past: [],
	present,
	future: [],
	lastKey: null,
});

// Typing in a field fires one action per keystroke: merge each run into one undo step
function mergeKey(action) {
	if (action.type === "SET_POWER_CAP") return action.type;
	if (action.type === "SET_RACK_NAME") return action.type + action.rackId;
	if (action.type === "UPDATE_DEVICE") return action.type + action.deviceId;
	// typing: the group id whose name is being typed
	if (action.type === "SET_PORT_GROUPS" && action.typing) return action.type + action.typing;
	if (action.type === "SET_PORT" && !("to" in (action.fields ?? {})) && !("back" in (action.fields ?? {})))
		return action.type + action.key;
	return null;
}

// Wraps `reducer` with UNDO / REDO and BATCH (several actions, one undo step).
// Selection changes update the present without an undo step.
export function historyReducer(h, action) {
	if (action.type === "UNDO" || action.type === "REDO") {
		const undo = action.type === "UNDO";
		const from = undo ? h.past : h.future;
		if (!from.length) return h;
		const present = undo ? from.at(-1) : from[0];
		return {
			past: undo ? h.past.slice(0, -1) : [...h.past, h.present],
			present,
			future: undo ? [h.present, ...h.future] : h.future.slice(1),
			lastKey: null,
		};
	}
	const present =
		action.type === "BATCH"
			? action.actions.reduce(reducer, h.present)
			: reducer(h.present, action);
	if (present === h.present) return h;
	if (action.type === "SELECT_DEVICE")
		return { ...h, present };
	const key = mergeKey(action);
	if (key && key === h.lastKey) return { ...h, present, future: [] };
	return {
		past: [...h.past, h.present].slice(-HISTORY_CAP),
		present,
		future: [],
		lastKey: key,
	};
}

// v2 = multi-rack format. Old builds keep v1, so a stale or rolled-back bundle can't wipe a v2 save.
const STORAGE_KEY = "rackitect_v2";
const OLD_STORAGE_KEY = "rackitect_v1";

// Saved rack, or INIT. An unreadable save is copied aside so the next save can't destroy it.
export function loadSaved() {
	let raw = null;
	try {
		raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(OLD_STORAGE_KEY);
		return raw ? normalizeState(JSON.parse(raw)) : INIT;
	} catch (err) {
		console.error("Rackitect: saved rack unreadable, kept a copy", err);
		try {
			if (raw) localStorage.setItem(`${STORAGE_KEY}_corrupt_${Date.now()}`, raw);
		} catch (_) {}
		return INIT;
	}
}

// ── Context + Provider ────────────────────────────────────────────────────────

const AppContext = createContext(null);

export function AppProvider({ children }) {
	// Load synchronously so the first render (and first save) is the saved rack, never blank INIT
	const [history, dispatch] = useReducer(historyReducer, null, () =>
		initHistory(loadSaved()),
	);
	const state = history.present;
	const [saveError, setSaveError] = useState(false);
	if (import.meta.env.DEV) usePlanFile(state, dispatch); // constant per build: dropped from the Pages bundle

	// Persist on every state change
	useEffect(() => {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
			setSaveError(false);
		} catch (err) {
			console.error("Rackitect: could not save to localStorage", err);
			setSaveError(true);
		}
	}, [state]);

	return (
		<AppContext.Provider
			value={{
				state,
				dispatch,
				canUndo: history.past.length > 0,
				canRedo: history.future.length > 0,
				saveError,
			}}
		>
			{children}
		</AppContext.Provider>
	);
}

export function useApp() {
	return useContext(AppContext);
}
