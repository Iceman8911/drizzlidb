import { version } from "../../package.json";

type Semver = [major: number, minor: number, patch: number];

const versionParts = version.split(".").map(Number);

const isValidSemver = (parts: number[]): parts is Semver => parts.length === 3;

if (!isValidSemver(versionParts)) {
	throw new Error("Invalid semver format");
}

export const LIBRARY_NAME = "drizzlidb";
export const LIBRARY_VERSION = versionParts;
