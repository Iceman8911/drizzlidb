import terser from "@rollup/plugin-terser";
import { defineConfig, type UserConfig } from "tsdown";

const TYPESCRIPT_REGEX = /\.(?:d\.ts|d\.cts|d\.mts)$/;

const TERSER_PLUGIN = terser({
	compress: {
		ecma: 2020,

		hoist_props: true,
		module: true,

		passes: 3,

		pure_getters: true,

		toplevel: true,

		unsafe: true,
	},

	format: {
		comments: false,
		ecma: 2020,
	},
	mangle: {
		module: true,

		properties: {
			keep_quoted: false,
			// "~internal" or "internal_"
			regex: /(?:~\w+|\w+_)/,
		},
		toplevel: true,
	},
});

const BASE_CONFIG = {
	dts: true,
	entry: "src/entrypoints/**",
	exports: true,
	format: "esm",
	minify: true,
	name: "for-general",
	outDir: "dist/general",
	platform: "neutral",
	plugins: [
		{
			...TERSER_PLUGIN,
			async renderChunk(...args) {
				if (!TYPESCRIPT_REGEX.test(args[1].fileName))
					return TERSER_PLUGIN.renderChunk(...args);
				else return null;
			},
		},
	],
	target: "es2020",
} as const satisfies UserConfig;

export default defineConfig([
	{ ...BASE_CONFIG },
	{
		...BASE_CONFIG,
		clean: false,
		dts: false,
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
