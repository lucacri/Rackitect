// Dev only: `RACK_PLAN=/path/plan.json npm run dev` keeps the open page and that file in sync.
import fs from "node:fs";
import path from "node:path";

// Same text as rackplan.py's pretty(): 2-space indent, sorted keys, trailing newline
const sortKeys = (v) =>
	Array.isArray(v)
		? v.map(sortKeys)
		: v && typeof v === "object"
			? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
			: v;
export const pretty = (plan) => JSON.stringify(sortKeys(plan), null, 2) + "\n";

// `last` is the file text the page last got or sent; a disk change equal to it is our own write.
export function planStore(file) {
	const read = () => fs.readFileSync(file, "utf8");
	let last = read();
	return {
		current: () => last,
		// Browser edit made on top of `base`. The file wins if it changed since: returns { conflict, text }.
		save(base, plan) {
			const cur = read();
			if (cur !== base) return { conflict: true, text: (last = cur) };
			const text = pretty(plan);
			if (text !== cur) fs.writeFileSync(file, text);
			return { conflict: false, text: (last = text) };
		},
		// Text when the file changed on disk by someone else, else null
		changed() {
			const cur = read();
			if (cur === last) return null;
			try {
				JSON.parse(cur); // half-written or broken file: wait for the next change
			} catch {
				return null;
			}
			return (last = cur);
		},
	};
}

export function planFilePlugin(file) {
	return {
		name: "rack-plan-file",
		apply: "serve",
		configureServer(server) {
			const store = planStore(file);
			server.middlewares.use("/__plan", (req, res) => {
				const send = (code, body) => {
					res.statusCode = code;
					res.setHeader("Content-Type", "application/json");
					res.end(JSON.stringify(body));
				};
				if (req.method === "GET") return send(200, { text: store.current() });
				if (req.method !== "POST") return send(405, {});
				let body = "";
				req.on("data", (c) => (body += c));
				req.on("end", () => {
					try {
						const { base, plan } = JSON.parse(body);
						const r = store.save(base, plan);
						send(r.conflict ? 409 : 200, { text: r.text });
					} catch (err) {
						send(400, { error: String(err) });
					}
				});
			});
			// Watch the folder: editors and scripts often replace the file instead of writing in place
			let t;
			fs.watch(path.dirname(file), (_e, name) => {
				if (name && name !== path.basename(file)) return;
				clearTimeout(t);
				t = setTimeout(() => {
					let text = null;
					try {
						text = store.changed();
					} catch {} // file briefly missing mid-replace
					if (text) server.ws.send({ type: "custom", event: "plan:changed", data: { text } });
				}, 100);
			});
			server.config.logger.info(`  plan file: ${file}`);
		},
	};
}
