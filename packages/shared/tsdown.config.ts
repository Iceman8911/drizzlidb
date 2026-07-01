import { defineConfig } from "tsdown";

export default defineConfig({
	dts: true,
	entry: ["*.ts", "!*.test.ts", "!*.config.ts"],
	exports: true,
	format: "esm",
	outDir: "dist",
	platform: "neutral",
});
