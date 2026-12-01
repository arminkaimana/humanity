# HUMANITY app (first version)

A local-first app for iOS and Android built with Expo (SDK 58, React Native 0.88). It implements the first part of [SPECIFICATION](../../docs/specification/SPECIFICATION.md) Section 9 and [ROADMAP](../../ROADMAP.md) step 7. It is not published to any app store.

## What it does

| Area | Behavior |
| --- | --- |
| Notes | Private notes in SQLite on the device, search in any script, export as JSON or Markdown through the system share sheet. Notes never become HMP events and are never sent anywhere. They live in a database that has no event tables. |
| Write | Public memory with the website's safeguards (Section 6.3): new key per memory by default (or a key kept in the device's secure storage, with the linkability warning), a full preview of every public field, four confirmations, proof of work at the relay's minimum computed in small chunks so the interface stays responsive, a 24-hour hold on the device, and publishing only by an explicit action. Publishing during the hold needs a separate confirmation. Relay refusals are explained in plain words; network failures and temporary refusals leave the memory held. |
| Explore | Memories from the chosen relay, each verified on the device (`v2.verifySignedEvent`) before it is shown. The claimed date is labeled as the author's statement. |
| Guardian | Off by default. A storage limit from 10 MB to 5 GB, Wi-Fi and charging conditions on by default, the whole archive or 1/4 … 1/256 of it, with the segment chosen from the relay's manifests to favor parts few Guardians announced. Syncing and storage are the node's own code (`@humanity/core/portable`), so every event is verified before it is kept. The copy is in its own database and can be deleted on its own. |
| Network | Default relay `https://humanmemoryprotocol.org`; the app uses the network the relay announces (today the test network `humanity-preview-3`, and the public network `humanity` once it starts). Every screen that reads or publishes shows the network, and test networks are labeled as such. Any HMP 2 relay can be chosen in Settings. |
| Languages | English, Russian, Spanish (identical keys and placeholders, checked by tests). Light and dark themes in the palette of Section 6.1. |

## Design

Restrained and timeless, within SPECIFICATION Section 6.1 (`src/ui/theme.ts`):

- **Color tokens.** Only the five palette colors and their tints. Text meets 4.5:1 on every surface; borders and selected states meet 3:1. Gold is a fill or a rule, never text on ivory; `accentText` is the gold that may carry words. At most one gold button per screen.
- **Type.** The system font for the interface. Source Serif 4 (Adobe, SIL Open Font License 1.1, licence in `assets/fonts/OFL.md`) for titles and memory text, in three optical sizes: Text for reading, Subhead for titles, Display for screen titles. It has lining numerals, Latin, Cyrillic and Greek; other scripts fall back to the system font per glyph. The fonts are bundled in the app, loaded with `expo-font` before the first screen, and embedded natively by the `expo-font` config plugin in builds. Nothing is fetched from the network at run time.
- **Memories as artifacts, not posts.** A provenance line, the text in the reading serif, a short gold rule and a colophon (`MemoryView`). No boxes, counts or avatars.
- **Writing as a deliberate act.** Four steps in a sheet (message, signature, optional details, review). The 24-hour hold is shown as the time left and the exact time it ends, not as a countdown.
- **Private and public are never confused.** Notes carry a lock and "Private"; public writing carries "Public. Anyone may read and copy this." and offers "Keep it private instead", which moves the text into a new note.
- **Platform patterns.** An icon tab bar, large titles, grouped lists, sheets and checkmark lists instead of chip clouds. Guardian controls appear only after opting in. Every tab stays mounted, so drafts and signing survive switching tabs.
- **Motion.** None beyond system sheets. One light haptic after signing and after publishing.

The direction came from three design reviews (platform conventions; editorial identity and typography; UX and accessibility).

## Not in this version

- The Guardian syncs only while the app is open (at most every 15 minutes, and only when the person's conditions are met). Background sync, serving the copy to others and exporting it as an HMP 2 archive are not implemented.
- No saving from the system share menu, letters to the future kept privately, device-to-device transfer or desktop build yet (Section 9).
- No retraction or key rotation from the app.
- Only tested in the iOS Simulator (in Expo Go). Not tested on an Android emulator or on a physical device. No store build.

## Running it

Expo 58 needs Node.js 22.13 or newer (the rest of the repository tests on Node.js 20).

```bash
pnpm install
cd apps/mobile
npx expo start --go
```

Press `i` for the iOS Simulator or `a` for an Android emulator. To test publishing without touching the official relay, run a local relay and set `http://127.0.0.1:8870` in Settings (the Android emulator reaches the host as `http://10.0.2.2:8870`):

```bash
humanity node init --dir /tmp/relay --network humanity-local-test --mode relay --min-difficulty 12
humanity node start --config /tmp/relay/node.json
```

## Layout and tests

- `src/logic/` — platform-neutral logic (notes, held memories, relay client, writing form, Guardian), tested with Vitest in Node.js against the real relay code in-process (`test/`).
- `src/platform/` — expo-sqlite adapter for the portable `SqlDatabase` interface, device conditions, sharing, secure key storage, the `crypto.getRandomValues` polyfill.
- `src/ui/` — screens. `metro.config.js` lets Metro resolve the workspace packages' `.js` import specifiers to their TypeScript sources.

`pnpm test` and `pnpm typecheck` at the repository root include the app.
