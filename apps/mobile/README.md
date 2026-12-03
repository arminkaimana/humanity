# HUMANITY app (first version)

A local-first app for iOS and Android built with Expo (SDK 58, React Native 0.88). It implements the first part of [SPECIFICATION](../../docs/specification/SPECIFICATION.md) Section 9 and [ROADMAP](../../ROADMAP.md) step 7. It is not published to any app store.

## What it does

| Area | Behavior |
| --- | --- |
| Notes | Private notes in SQLite on the device, search in any script, export as JSON or Markdown through the system share sheet. Notes never become HMP events and leave the device only in a file the person creates. They live in a database that has no event tables. |
| Chats | The messenger (HIP-0003, `packages/messenger`), the first tab. No account and no phone number: a messaging key is created on the phone, and a contact card (QR code or `humanity://contact/…` link) carries only that key and the relay. Opening someone's link and naming them (the name stays on the phone) starts an end-to-end encrypted MLS chat. Conversations use the post-quantum MLS suite of HIP-0004 (X-Wing and ML-DSA-65), and the messaging key is a composite ML-DSA-65 + Ed25519 key; the contact card carries its `key_id`. Messages travel as transient HMP events with a fresh author key each, expire from the relay after 30 days and are never archived. Every chat with a bot says that the bot is a member and reads everything. The ⋯ menu shows the members; the member who manages the chat (at first its creator) adds contacts and removes members, anyone can leave, and joins, departures and removals appear in the conversation. A chat one has left or been removed from stays readable on the phone until deleted. Labeled "not audited". MLS state is kept in the personal database and is not part of the device transfer. |
| Notifications | `src/logic/inbox.ts`, `src/platform/notify.ts`. The background task (the same one as the Guardian's) checks the relay for chat messages, sends letters whose 24-hour hold has ended and opens received letters whose date has come, then shows local notifications: "New messages from {name}", never the text. No push service is involved, so it runs when the system allows (usually every 15 to 30 minutes). Tapping a notification opens its chat; coming back to the app reloads what arrived meanwhile. Permission is asked once the first chat exists. |
| Notes in the cloud | Settings › Notes in the cloud (HIP-0002 Section 6). **iPhone:** one tap turns on iCloud; each note is one file in the app's iCloud Drive container, encrypted on the phone with XChaCha20-Poly1305 (`src/logic/cloudNotes.ts`); deletions leave encrypted tombstones; a note changed on two devices keeps both versions. It needs the operator's iCloud container (`app.config.js`: `HUMANITY_ICLOUD=1`); until then the app says iCloud is not set up. **Android:** nothing to turn on; the personal database goes with the phone's own Google backup, end to end encrypted with the screen lock (backup rules in `modules/humanity-keys`), and the app warns when there is no screen lock. **Keys** (notes key, recovery code, letter key) are kept on the device and in iCloud Keychain or Android Block Store (`modules/humanity-keys`), so a new phone with the same account gets them; a new iPhone opens the notes in iCloud by itself. The 30-character recovery code is optional, for phones without iCloud Keychain or moving between platforms. Development builds offer a test folder on the phone. |
| Letters | Sealed letters in HMP (HIP-0002, HMP-2 Section 4.8), beside notes: who the letter is for, the text, and an opening date: any day from tomorrow to 100 years ahead, chosen on the system date wheel (iOS) or date dialog (Android), with quick choices of 1, 5, 10, 18 and 25 years. After a consent screen that states the risks, the letter is encrypted on the phone (drand tlock via `tlock-js`, X-Wing for the writer's own slot, one 30-character letter code for the recipient), signed with a fresh author key, held for 24 hours (withdrawable), then sent to the relay when the app is open. The writer keeps the text, the code, the time key (to open early) and the letter's author key (to retract it). A recipient opens a `humanity://letter/{id}#{code}` link or types the number and code; the letter is fetched, verified, kept on the phone and opens by itself on its date. Letters written before this stay on the phone until their writer seals them into the network. |
| Write | Public memory with the website's safeguards (Section 6.3): new key per memory by default (or a key kept in the device's secure storage, with the linkability warning), a full preview of every public field, four confirmations, proof of work at the relay's minimum computed in small chunks so the interface stays responsive, a 24-hour hold on the device, and publishing only by an explicit action. Publishing during the hold needs a separate confirmation. Relay refusals are explained in plain words; network failures and temporary refusals leave the memory held. |
| Explore | Memories from the chosen relay, each verified on the device (`v2.verifySignedEvent`) before it is shown. The claimed date is labeled as the author's statement. A memory, or everything from its author key, can be hidden on this phone, and reported to the relay's maintainers through a prefilled issue that names only the memory identifier. |
| Guardian | Off by default. Syncs while the app is open and, in an app build, as a system background task under the same conditions. A storage limit from 10 MB to 5 GB, Wi-Fi and charging conditions on by default, the whole archive or 1/4 … 1/256 of it, with the segment chosen from the relay's manifests to favor parts few Guardians announced. Syncing and storage are the node's own code (`@humanity/core/portable`), so every event is verified before it is kept. The copy is in its own database and can be deleted on its own. |
| Share menu | Text or a link shared from another app's share menu opens as a new private note marked "Saved from the share menu" (iOS share extension, Android `ACTION_SEND` for text). Only the raw text is kept; the app does not fetch the linked page. Needs an app build. |
| Transfer | Settings › Move to another device (Section 9: device-to-device transfer, no server). One file holds notes, letters (with the letter key and the codes and time keys of sealed letters), memories held or published from this phone and settings, and the author key only if the person switches it on. It is encrypted with XChaCha20-Poly1305 (`@noble/ciphers`) under a key derived by scrypt (`@noble/hashes`) from a one-time 100-bit code shown on screen, never stored in the file. The person sends the file by AirDrop, Nearby Share, a cable or anything else; the other device picks it and types the code. Nothing already on the receiving device is replaced, and keeping a transferred key is a separate confirmation. |
| Network | Default relay `https://humanmemoryprotocol.org` (development builds may start with another relay set at bundle time with `EXPO_PUBLIC_HUMANITY_RELAY`, so that test devices never write to the public network); the app uses the network the relay announces (`humanity`). Every screen that reads or publishes shows the network, and test networks are labeled as such. Any HMP 2 relay can be chosen in Settings. |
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

- Background Guardian sync runs only when the operating system schedules it (iOS decides how often; typically while charging on Wi-Fi), and only in an app build, not in Expo Go.
- No desktop build (Section 9). Serving the Guardian copy to others and exporting it as an HMP 2 archive are not implemented.
- Transfer files take a few seconds to encrypt or decrypt in a debug build, because scrypt runs in JavaScript; the interface waits with a spinner meanwhile.
- No retraction or key rotation from the app.
- Tested in the iOS Simulator (Expo Go and a development build) and on an Android 17 (API 37) emulator (development build): notes, letters, the share menu, writing with the hold and early publishing to a local relay, verified reading, the Guardian with its background task forced to run by JobScheduler, and the encrypted transfer (a file made on Android also opens in Node.js). iOS Simulator does not schedule background tasks, so there the task's work was run by hand. On the Android 17 emulator (development build, local relay, 2026-12-01) the same flows were checked: sealing a letter and sending it early (the relay holds only ciphertext), choosing an opening day 49 years ahead in the system date dialog, starting a chat from a contact link with the echo bot and exchanging messages, turning on notes in the test folder (only ciphertext there), refusing a wrong recovery code and restoring with the right one. That check found and fixed two Android problems: the message field was hidden behind the keyboard, and Google Drive was described as needing a sign-in instead of not being set up. Notifications were checked on the Android emulator: a reply received while the app was in the background (background job forced through JobScheduler) produced "New messages from Echo bot (1)", tapping it opened the chat, and the reply was shown; this found and fixed screens not reloading after the background task. In the iOS Simulator only the permission prompt was checked, because it does not run background tasks. Keys in the synced store were checked as synchronizable keychain items in the iOS Simulator and through Block Store on the Android emulator; the Android backup was checked with the system's local transport (screen lock set): after deleting and reinstalling the app, notes, letters and chats came back and the Guardian copy was left out. Real iCloud, real Google backup and moving to a second real phone are not checked. Notes in the cloud were checked in the iOS Simulator with the test folder: turning it on with a new recovery code, the folder holding only ciphertext, then erasing the phone's notes and key and restoring everything with the code typed in lower case with spaces (a wrong code is refused). Real iCloud is not checked: it needs the operator's iCloud container. Chats were checked in the iOS Simulator (development build) with the example echo bot on a local relay: the contact link opened from outside the app, the chat started, messages went both ways, and the relay held only ciphertext from one-time authors; then removing the bot, and leaving a chat so that the bot took over and removed the app. Sealed letters were checked in the iOS Simulator (development build) against a local relay: sealing, sending early, retracting, and opening a letter by its link with a real drand beacon fetched and verified on Hermes. Not tested on a physical device. No store build.

## Running it

Expo 58 needs Node.js 22.13 or newer (the rest of the repository tests on Node.js 20).

```bash
pnpm install
cd apps/mobile
npx expo start --go
```

Press `i` for the iOS Simulator or `a` for an Android emulator. Expo Go runs everything except the share extension and the background Guardian task; for those, build the app itself (iOS needs Xcode and CocoaPods, Android the Android SDK):

```bash
npx expo run:ios       # or: npx expo run:android
```

Android needs JDK 17 and the Android SDK with the platform, build tools and NDK versions React Native asks for (`node_modules/react-native/gradle/libs.versions.toml`); set `JAVA_HOME` and `ANDROID_HOME`. On an emulator, `adb reverse tcp:8870 tcp:8870` lets the app reach a local relay at `http://127.0.0.1:8870`.

If the app starts with "Cannot find native module 'ExpoSQLite'", the files in `node_modules` carry the macOS `hidden` flag (some tools set it on whole folders), and Expo's module scanner skips hidden files. Clear it and reinstall the pods:

```bash
chflags -R nohidden node_modules ../../node_modules
(cd ios && pod install)
```

The generated `ios/` and `android/` folders are not committed; `app.json` and its config plugins are the source. On iOS the share extension uses the app group `group.org.humanmemoryprotocol.app`, which must be registered with the Apple team before a device or store build.

To test publishing without touching the official relay, run a local relay and set `http://127.0.0.1:8870` in Settings (the Android emulator reaches the host as `http://10.0.2.2:8870`):

```bash
humanity node init --dir /tmp/relay --network humanity-local-test --mode relay --min-difficulty 12
humanity node start --config /tmp/relay/node.json
```

## Layout and tests

- `src/logic/` — platform-neutral logic (notes, letters, sealed letters and the drand time lock, transfer, held memories, relay client, writing form, Guardian), tested with Vitest in Node.js against the real relay code in-process (`test/`).
- `src/platform/` — expo-sqlite adapter for the portable `SqlDatabase` interface, device conditions, sharing, secure key storage, the `crypto.getRandomValues` polyfill.
- `src/ui/` — screens. `metro.config.js` lets Metro resolve the workspace packages' `.js` import specifiers to their TypeScript sources.

`pnpm test` and `pnpm typecheck` at the repository root include the app.
