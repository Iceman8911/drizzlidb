import { defineConfig } from "bunup";

export default defineConfig([
	{
		dts: { inferTypes: true, resolve: true },
		entry: ["src/index.ts"],
		format: ["esm"],
		name: "for-bundler",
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
