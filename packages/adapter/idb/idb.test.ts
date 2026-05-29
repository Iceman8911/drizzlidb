import { runAdapterTests } from "../base/test";
import { IdbStorageDriver } from "./storage-driver";
import "fake-indexeddb/auto";

runAdapterTests({ driver: new IdbStorageDriver() });
