# Publishing the app

Material for the App Store and Google Play. The app is `apps/mobile` (Expo, iOS and Android); its identifier is `org.humanmemoryprotocol.app` on both platforms.

| File | Content |
| --- | --- |
| [listing.md](listing.md) | Name, subtitle, descriptions and keywords in English, Russian and Spanish |
| [privacy.md](privacy.md) | App Privacy and Data safety answers, encryption export notes, user-generated content requirements |
| [screenshots/](screenshots/README.md) | Draft screenshots |

## State (2026-12-03)

| Item | State |
| --- | --- |
| iOS | Checked in the iOS Simulator: chats with the post-quantum suite, messages in parts, photos, letters, memories |
| Android | Checked in the Android emulator (API 37): chats with the echo bot, messages in parts, signing a memory with 16 bits of proof of work (about 10 s in a debug build). A release APK builds (`./gradlew assembleRelease`); its permissions are listed below |
| Hide, block, report | Explore: hide a memory or an author, report through a prefilled issue. Chats: block a member (`Messenger.block`, tested) |
| Release builds | Development builds can start with a local relay (`EXPO_PUBLIC_HUMANITY_RELAY`); release builds always start with humanmemoryprotocol.org |
| Not checked | Physical phones; iCloud notes with the real container |

Permissions of the Android release build (`aapt dump permissions`), each with its reason:

| Permission | Why |
| --- | --- |
| `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` | Relays; the Guardian's Wi-Fi-only setting |
| `POST_NOTIFICATIONS`, `VIBRATE`, `READ_APP_BADGE` | "New messages" notifications, never with their text |
| `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `FOREGROUND_SERVICE` | The background task that checks messages and runs the Guardian |
| `USE_BIOMETRIC`, `USE_FINGERPRINT` | Declared by the secure key storage library; the app does not ask for them |

Development builds also declare `ACCESS_LOCAL_NETWORK` (React Native's connection to the development server), which Android 17 shows as "nearby devices"; release builds do not.

## Steps only the operator can take

1. Enrol in the Apple Developer Program and create a Google Play developer account (both paid, both need the operator's identity).
2. Create the iCloud container `iCloud.org.humanmemoryprotocol.app` and build with `HUMANITY_ICLOUD=1`.
3. Create the signing identities: an Apple distribution certificate and profile; an Android upload key, kept offline (never in the repository).
4. Answer App Privacy, Data safety and export compliance with [privacy.md](privacy.md), and decide on the encryption export filing.
5. Decide who answers reports (the issue tracker label `report`) and how quickly; both stores expect action on objectionable content.
6. Take final screenshots on release builds and submit.
