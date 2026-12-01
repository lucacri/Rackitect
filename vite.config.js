import { defineConfig, configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
import { planFilePlugin } from "./dev/planFile.js";

export default defineConfig({
	base: "/Rackitect/",
	plugins: [react(), process.env.RACK_PLAN && planFilePlugin(process.env.RACK_PLAN)],
	test: { exclude: [...configDefaults.exclude, ".claude/**"] },
});
