import { DrizzlidbError, DrizzlidbErrorCodeEnum } from "@repo/error";
import type { StorageTransactionMode } from "../../base";
import {
	type DOMExceptionStrict,
	IdbDomExceptionEnum,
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

			const { name, message } = error;

			switch (name) {
				case IdbDomExceptionEnum.QuotaExceededError:
					return reject(
						new DrizzlidbError({
							cause: { cause: error },
							code: DrizzlidbErrorCodeEnum.QuotaExceeded,
							message,
						}),
					);

				default:
					return reject(DrizzlidbError.toInternalErr(error));
			}
		};
	});

export const promisifyTransaction = ({
	onAbort,
	tables,
	trx,
}: {
	onAbort?: (err: DOMExceptionStrict) => DrizzlidbError | undefined;
	tables: ReadonlyArray<string>;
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
					details: {
						mode: mode as StorageTransactionMode,
						name: db.name ?? "",
						reason: "aborted",
						tables,
					},
					message: "Transaction Aborted",
				}),
			);
		};

		trx.onerror = (e) => {
			stopBubbling(e);

			const { error: _error, mode, db } = trx;

			// biome-ignore lint/style/noNonNullAssertion: <In error handlers the error is alwasy defined>
			const error = normalizeDomException(_error!);

			const { message } = error;

			const customError = onAbort?.(error);
			if (customError) return reject(customError);

			return reject(
				new DrizzlidbError({
					cause: { cause: _error },
					code: DrizzlidbErrorCodeEnum.TransactionError,
					details: {
						mode: mode as StorageTransactionMode,
						name: db.name ?? "",
						reason: "aborted",
						tables,
					},
					message,
				}),
			);
		};
	});
};
