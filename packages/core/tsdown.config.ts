import { defineConfig, type UserConfig } from "tsdown";

const BASE_CONFIG = {
	dts: true,
	entry: ["src/index.ts", "!src/**/*.test.ts"],
	format: "esm",
	name: "for-general",
	outDir: "dist",
	platform: "neutral",
	target: "es2020",
} as const satisfies UserConfig;

export default defineConfig([
	{ ...BASE_CONFIG, exports: true },
	{
		...BASE_CONFIG,
		clean: false,
		dts: false,
		minify: true,
		name: "for-browser",
		outDir: "dist/browser",
		platform: "browser",
	},
	{
		...BASE_CONFIG,
		format: "cjs",
		name: "for-node",
		outDir: "dist/node",
		platform: "node",
	},
]);
