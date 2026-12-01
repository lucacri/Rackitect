import { useEffect, useRef } from "react";

// What goes in the file: the layout without the selection, so clicking around never writes
const planOf = (state) => JSON.stringify({ ...state, selId: null, selIds: [] });

// Dev only (RACK_PLAN, see dev/planFile.js): load the plan file, follow its changes, write edits back.
export function usePlanFile(state, dispatch) {
	const sync = useRef(null); // { base: file text last seen, sent: planOf(state) matching it, fresh }
	const queue = useRef(Promise.resolve()); // one save at a time, so each builds on the last
	const stateRef = useRef(state);
	stateRef.current = state;

	const load = useRef(({ text }) => {
		sync.current = { base: text, fresh: true };
		const { selId, selIds } = stateRef.current; // keep the selection; tidy drops ids that are gone
		dispatch({ type: "LOAD", payload: { ...JSON.parse(text), selId, selIds } });
	}).current;

	useEffect(() => {
		if (!import.meta.hot) return;
		let live = true;
		fetch("/__plan")
			.then((r) => (r.ok ? r.json() : null))
			.then((d) => live && d && load(d))
			.catch(() => {}); // no plan file served: normal app
		import.meta.hot.on("plan:changed", load);
		return () => {
			live = false;
			import.meta.hot.off("plan:changed", load);
		};
	}, [load]);

	useEffect(() => {
		const s = sync.current;
		if (!s) return;
		const plan = planOf(state);
		if (s.fresh) {
			// first render after a load from the file: the baseline, not an edit
			Object.assign(s, { fresh: false, sent: plan });
			return;
		}
		if (plan === s.sent) return;
		const t = setTimeout(() => {
			queue.current = queue.current.then(async () => {
				if (sync.current !== s) return; // the file was reloaded meanwhile: it wins
				const r = await fetch("/__plan", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ base: s.base, plan: JSON.parse(plan) }),
				});
				const d = await r.json();
				if (r.status === 409) load(d);
				else if (r.ok) Object.assign(s, { base: d.text, sent: plan });
				else console.error("Rackitect: could not save the plan file", d);
			}).catch((err) => console.error("Rackitect: could not save the plan file", err));
		}, 400);
		return () => clearTimeout(t);
	}, [state, load]);
}
