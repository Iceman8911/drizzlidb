export interface IdbStorageConfig {
	/** Use "strict" if the data is critical, else "relaxed" provides better performance */
	readonly durability: IDBTransactionDurability;
}
