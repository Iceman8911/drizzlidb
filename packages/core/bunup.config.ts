import { defineConfig } from "bunup";

export default defineConfig([
	{
		dts: { inferTypes: true, resolve: true },
		// dts: { resolve: true },
		entry: ["src/index.ts"],
		external: ["@repo/shared", "@repo/result", "@repo/error", "@repo/adapter"],
		format: ["esm"],
		name: "for-bundler",
		packages: "bundle",
	},
	{
		clean: false,
		dts: false,
		entry: ["src/index.ts"],
		format: ["esm"],
		minify: true,
		name: "for-browser",
		outDir: "dist/min",
		packages: "bundle",
	},
]);
