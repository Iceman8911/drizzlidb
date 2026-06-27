export interface IdbStorageConfig {
	/** Use "strict" if the data is critical, else "relaxed" provides better performance */
	readonly durability: IDBTransactionDurability;

	/** Some metadata is attached to row objects to handle limitations in IndexedDB (e.g the inability to index booleans or bigints).
	 *
	 * To improve performance, this metadata isn't stripped by default when data is read. However, this can cause confusions with metaprogramming like Object.keys(), etc.
	 *
	 * To prevent breaking those semantics and remove the metadata, set this to `true`
	 */
	readonly stripMeta: boolean;
}
