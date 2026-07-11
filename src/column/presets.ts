import { number } from "./number";
import { string } from "./string";

const { isInteger } = Number;

export const integer = () => number().validate(isInteger);

/** Number within an inclusive range. */
export const numberBetween = (min: number, max: number) =>
	number().validate((v) => v >= min && v <= max);

export const positiveNumber = () => number().validate((v) => v > 0);

export const nonNegativeNumber = () => number().validate((v) => v >= 0);

/** Epoch-ms timestamp stored as a number. */
export const timestamp = () => number().validate((v) => v >= 0 && isInteger(v));

const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const email = () =>
	string().validate((v) => EMAIL_REGEX.test(v) || `Expected email, got: ${v}`);

const URI_REGEX = /^https?:\/\/.+/;

export const uri = () =>
	string().validate((v) => URI_REGEX.test(v) || `Expected uri, got: ${v}`);

/** Custom-regex string. */
export const pattern = (re: RegExp, label = "matching pattern") =>
	string().validate((v) => re.test(v) || `Expected ${label}, got: ${v}`);
