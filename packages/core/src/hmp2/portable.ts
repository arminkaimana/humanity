/**
 * The parts of the HMP 2 node that run anywhere JavaScript runs: the event store over the portable SqlDatabase
 * interface, and Guardian sync over any fetch implementation. Nothing here imports Node.js APIs, the relay's
 * content check or the timestamp client, so phone and desktop apps can keep a Guardian copy with exactly the same
 * verification and storage logic as `humanity node`.
 */

export { EventStore, segmentRange, MAX_PAGE, type EventRow, type ListQuery, type StoreStats, type EventStoreOptions, type SignedEvent, type Event } from "./store.js";
export { GuardianSync, HttpRelayClient, type GuardianScope, type PeerClient, type PeerPage, type PeerReport, type SyncReport, type FetchLike } from "./guardian.js";
export { iso, systemClock, ManualClock, type Clock } from "../util.js";
