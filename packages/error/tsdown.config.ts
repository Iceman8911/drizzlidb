import { defineConfig } from "tsdown";

export default defineConfig({
	dts: true,
	entry: ["index.ts", "test.ts"],
	exports: true,
	format: "esm",
	outDir: "dist",
	platform: "neutral",
});
