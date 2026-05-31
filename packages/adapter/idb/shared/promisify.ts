import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import { toAdapterError } from "../../shared/error";
import {
	type DOMExceptionStrict,
	normalizeDomException,
} from "./dom-exception";

const stopBubbling = (e: Event) => {
	e.preventDefault();
	e.stopPropagation();
};

export const promisifyIdbRequest = <T>(
	req: IDBRequest<T>,
	onError?: (err: DOMExceptionStrict) => DrizzlidbError | undefined,
): Promise<T> =>
	new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);

		req.onerror = (e) => {
			stopBubbling(e);

			const { error: _error, transaction } = req;

			if (!_error || !transaction) return;

			const error = normalizeDomException(_error);

			const customError = onError?.(error);
			if (customError) return reject(customError);

			return reject(toAdapterError(error));
		};
	});

export const promisifyTransaction = ({
	onAbort,
	trx,
}: {
	onAbort?: (err: DOMExceptionStrict) => DrizzlidbError | undefined;
	trx: IDBTransaction;
}): Promise<void> => {
	return new Promise((resolve, reject) => {
		trx.oncomplete = () => resolve();

		trx.onabort = (e) => {
			stopBubbling(e);

			const { mode, db } = trx;

			return reject(
				new DrizzlidbError({
					code: DrizzlidbErrorCodeEnum.TransactionError,
					details: { reason: "aborted" },
					message: `Transaction aborted from db: '${db.name} in mode: '${mode}'`,
				}),
			);
		};

		trx.onerror = (e) => {
			stopBubbling(e);

			const { error: _error } = trx;

			// biome-ignore lint/style/noNonNullAssertion: <In error handlers the error is alwasy defined>
			const error = normalizeDomException(_error!);

			const { message } = error;

			const customError = onAbort?.(error);
			if (customError) return reject(customError);

			return reject(
				new DrizzlidbError({
					cause: error,
					code: DrizzlidbErrorCodeEnum.TransactionError,
					details: {
						reason: "inactive",
					},
					message,
				}),
			);
		};
	});
};
