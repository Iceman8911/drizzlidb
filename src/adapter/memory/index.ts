import { MemoryStorageDriver } from "./storage-driver";

export { MemoryStorageDriver };

/** Convenience factory for creating a new in-memory storage driver. */
export const InMemoryStorageDriver = () => new MemoryStorageDriver();
