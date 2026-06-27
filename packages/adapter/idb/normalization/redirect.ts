import { KEY_PATH_REDIRECT_PREFIX } from "./constants";

/** @returns a new string for a keypath that's modified to instead access the hidden meta one */
export const redirectKeyPath = (keyPath: string) =>
	`${KEY_PATH_REDIRECT_PREFIX}${keyPath}` as const;
