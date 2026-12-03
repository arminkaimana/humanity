# Store privacy answers and compliance notes

Draft answers for App Store Connect ("App Privacy") and the Google Play Console ("Data safety"), derived from what the app does (`apps/mobile`, [PRIVACY.md](../../PRIVACY.md)). The operator submits them and is responsible for them; they are not legal advice. Review them again whenever the app changes.

## What leaves the phone

| Data | Where it goes | Readable by others | Kept |
| --- | --- | --- | --- |
| Public memories the person publishes | The relay the person chose (by default humanmemoryprotocol.org), then anyone who copies it | Yes, by design: public | Indefinitely, unless retracted; copies cannot be recalled |
| Chat messages, photos and files | Relays, as MLS ciphertext | No: end-to-end encrypted | At most 30 days |
| Key packages (to let others start a chat) | Relays | Public key material and the role person/bot | At most 90 days |
| Sealed letters | Relays and copies, as ciphertext | No, except the opening date and approximate size | Indefinitely |
| Notes | The person's own iCloud Drive container (iPhone) or the phone's Google backup (Android) | No: encrypted on the phone | Under the person's own cloud account |
| Keys (notes key, letter key, messaging key) | iCloud Keychain or Android Block Store | No: end-to-end encrypted by the platform | Under the person's own account |
| Network connection (IP address) | The relay | The relay operator sees connections; the official relay stores no IP addresses and counts submissions with a daily keyed hash | Not stored by the official relay |

The project receives no analytics, no crash reports, no advertising identifiers and no contact lists. There is no account.

## App Store Connect: App Privacy

- **Data used to track you:** none.
- **Data linked to you:** none. The app has no account and the project cannot link anything to a person.
- **Data not linked to you:**
  - *User Content › Other User Content:* public memories the person chooses to publish. Purpose: App Functionality. Not used for tracking.
- **Not declared, with the reason:**
  - Messages, photos, files and sealed letters: end-to-end encrypted; neither the project nor relay operators can read them (Apple's definition of collection excludes data that is end-to-end encrypted and not readable by the developer).
  - Notes and keys: stored in the person's own iCloud account, encrypted on the phone; the project cannot access them.
  - Photos: only those the person picks are read, resized on the phone and sent end-to-end encrypted; location metadata is removed.

## Google Play: Data safety

- **Data collected:** *App activity › Other user-generated content* (public memories the person publishes). Optional, chosen by the person each time. Purpose: App functionality. Not shared with third parties beyond its publication, which the person requests.
- **Data shared:** none beyond the public publication above.
- **Encrypted in transit:** yes (HTTPS to the official relay; chats, letters and notes are also end-to-end encrypted).
- **Deletion:** notes, letters and chats are deleted on the phone; a published memory can be retracted, which relays honour, but copies already made by others cannot be recalled. The app says so before publishing.
- **Not collected:** location, personal info, financial info, contacts, photos (only end-to-end encrypted when sent), audio, files (only end-to-end encrypted when sent), device identifiers.

## Encryption export compliance

The app uses encryption beyond HTTPS: MLS (X-Wing, ML-DSA-65, ChaCha20-Poly1305), XChaCha20-Poly1305, HKDF, scrypt, Ed25519 and ML-DSA signatures, all published standards in open-source libraries. In App Store Connect set `ITSAppUsesNonExemptEncryption` accordingly and answer the export questions; for end-to-end encrypted messaging this usually means the mass-market classification (5D992) and, in the United States, an annual self-classification report to BIS. The operator decides and files this; nothing here is legal advice.

## User-generated content (App Store guideline 1.2, Google Play UGC policy)

Both stores require apps with user-generated content to filter objectionable material, let people report it and block abusive users, and publish contact information.

| Requirement | In the app |
| --- | --- |
| Filtering | The official relay refuses illegal content in memories (moderation policy 2.0, Llama Guard 3). Chats are end-to-end encrypted and cannot be filtered by anyone but their members |
| Hide and block | Explore: hide a memory, or every memory of its author key, on this phone. Chats: leave a chat; block a contact so that their chats and messages are no longer shown |
| Report | Explore: "Report" opens a prefilled report to the official relay's maintainers through the repository's issue tracker, naming only the memory identifier |
| Contact | Support URL and the security policy (private vulnerability reporting) |

## Before submitting

- Release builds: `eas build` or Xcode/Gradle release builds with the operator's signing identities; development builds read `EXPO_PUBLIC_HUMANITY_RELAY`, release builds always use the official relay.
- Screenshots: [screenshots/](screenshots/README.md).
- iCloud: the container `iCloud.org.humanmemoryprotocol.app` must exist in the operator's Apple developer account before notes in iCloud work (`HUMANITY_ICLOUD=1`).
