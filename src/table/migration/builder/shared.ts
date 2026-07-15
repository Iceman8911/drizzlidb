import type { CreateDrizzlidbErrorMessage } from "@/error";

export const createUnsupportedSerialColumnErrorMessageString = <
	TName extends string,
>(
	name: TName,
) =>
	`Serial column '${name}' is unsupported. Serial columns are meant to be primary keys, however primary key constraints cannot be altered during migrations. Prefer calling '.recreate()' on the table instance.` as const;

export type CreateUnsupportedSerialColumnErrorMessage<TName extends string> =
	CreateDrizzlidbErrorMessage<
		ReturnType<typeof createUnsupportedSerialColumnErrorMessageString<TName>>
	>;
