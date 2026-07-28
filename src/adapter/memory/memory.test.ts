import { runAdapterTests } from "../base/test";
import { MemoryStorageDriver } from "./storage-driver";

runAdapterTests({ driver: new MemoryStorageDriver() });
