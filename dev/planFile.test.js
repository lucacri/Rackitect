import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { planStore, pretty } from "./planFile";

describe("planStore", () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "plan-")), "plan.json");

	it("writes browser edits, ignores its own write, and lets the file win on conflict", () => {
		fs.writeFileSync(file, pretty({ b: 1, a: { d: 1, c: 2 } }));
		const s = planStore(file);
		expect(s.changed()).toBe(null);

		const r = s.save(s.current(), { z: [{ y: 1, x: 2 }], a: 1 });
		expect(r).toEqual({ conflict: false, text: '{\n  "a": 1,\n  "z": [\n    {\n      "x": 2,\n      "y": 1\n    }\n  ]\n}\n' });
		expect(fs.readFileSync(file, "utf8")).toBe(r.text);
		expect(s.changed()).toBe(null); // own write does not bounce back

		fs.writeFileSync(file, pretty({ a: 2 })); // someone else edits the file
		const stale = r.text;
		expect(s.save(stale, { a: 3 })).toEqual({ conflict: true, text: pretty({ a: 2 }) });
		expect(fs.readFileSync(file, "utf8")).toBe(pretty({ a: 2 }));

		fs.writeFileSync(file, pretty({ a: 4 }));
		expect(s.changed()).toBe(pretty({ a: 4 }));
		fs.writeFileSync(file, '{"a": '); // half-written
		expect(s.changed()).toBe(null);
	});
});
