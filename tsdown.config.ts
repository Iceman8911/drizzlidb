import { defineConfig, type UserConfig } from "tsdown";

const BASE_CONFIG = {
	dts: true,
	entry: "src/entrypoints/**",
	exports: true,
	format: "esm",
	name: "for-general",
	outDir: "dist/general",
	platform: "neutral",
	target: "es2020",
} as const satisfies UserConfig;

export default defineConfig([
	{ ...BASE_CONFIG },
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
		clean: false,
		format: "cjs",
		name: "for-node",
		outDir: "dist/node",
		platform: "node",
	},
]);
