# AliasMail

Write from a SimpleLogin alias and read replies in one place. An alias is an email address you can give someone while keeping your personal mailbox private.

**[Download AliasMail](https://github.com/ya27hw/aliasmail/releases)** · [First message](#send-your-first-message) · [Privacy](#what-stays-on-your-device) · [Build from source](#build-from-source)

AliasMail is an independent app. It connects directly to SimpleLogin and your email provider. You do not need to run a server or set up an AI account.

![AliasMail showing a new message to Alex, with the alias and sending mailbox selected automatically](docs/images/compose.png)

## Choose your download

| Device | File to download |
| --- | --- |
| Mac | [Apple Silicon](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Mac-Apple-Silicon.zip) · [Intel](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Mac-Intel.zip) |
| Windows | [Most PCs](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Windows-x64.exe) · [ARM PCs](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Windows-arm64.exe) |
| Android phones and tablets | [Universal APK](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Android-universal.apk) |
| Linux on most PCs | [Ubuntu or Debian](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-x64.deb) · [RPM](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-x64.rpm) · [AppImage](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-x64.AppImage) |
| Linux on ARM64 | [Ubuntu or Debian](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-arm64.deb) · [RPM](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-arm64.rpm) · [AppImage](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-Linux-arm64.AppImage) |

On a Mac, check **Apple menu → About This Mac** for your chip. Unzip the download and drag AliasMail to Applications. On Windows, open the installer. The Mac builds are ad hoc signed and have no Apple notarization. The Windows installers have no publisher signature. Your system may show a warning or block launch. Only use downloads you trust.

On Android, open the APK on your device. It is signed for direct installation. On Linux, open the package for your distribution or mark the AppImage as executable and run it.

**iPhone and iPad** have developer builds only. The [unsigned IPA](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-iOS-unsigned.ipa) requires Apple signing and provisioning. The [simulator ZIP](https://github.com/ya27hw/aliasmail/releases/download/v0.1.0/AliasMail-0.1.0-iOS-Simulator-arm64.zip) is for Xcode Simulator on Apple Silicon. There is no App Store or TestFlight installation.

## Before you begin

Have these two things handy.

1. **Your SimpleLogin API key.** Open [API Keys in SimpleLogin](https://app.simplelogin.io/dashboard/api_key), sign in and create a key named AliasMail. This lets the app work with your aliases. Keep the key private.
2. **The mailbox that receives your forwarded email.** Use the address you registered as a mailbox in SimpleLogin. Your email provider may require an app password, a separate password made for this app. Sign-in through a browser and providers that require OAuth alone are unsupported.

## Send your first message

1. Paste your key and choose **Save and check**.
2. Enter your mailbox address and the password your provider requires. Check the suggested server names. If you see **Review server settings**, get those details from your email provider before typing a password.
3. Choose **Connect mailbox**. The app checks the connection and loads your aliases. This step sends no email.
4. Choose **New message**. Enter a contact in **To** and press Enter. The app asks SimpleLogin for a forwarding address for that contact. This can create a contact before you send.
5. Check **Send as** for the alias the recipient will see. **From** is the mailbox used to send. For a new contact, check that the mailbox is linked to that alias. Write your message and choose **Send**.

**Auto** looks up your last successful alias and mailbox for the first person in **To**. Everyone in the message uses that same sender. Choose either address yourself to switch to manual selection. Check your signature and quoted text for details you want to keep private.

## If you get stuck

- **The key was rejected.** Copy the full key again. On the mailbox or sync screen, choose **Replace API key**. Leave the advanced server address alone unless you run your own SimpleLogin server.
- **No aliases appear.** Open **Aliases** and sync. You can also choose **Send as → New alias**. Hiding an alias here only changes what the app offers. A sync refreshes that list.
- **Replies are missing.** In **Accounts**, turn on **Show replies in the Inbox** and test receiving. IMAP reads incoming mail. SMTP sends outgoing mail. Use encrypted connections for both.
- **Still writing?** Use **Save draft** before you quit. Keep the app open until sending finishes. If delivery is uncertain, check with your provider before trying again.

## What stays on your device

The app saves settings, mail, drafts, aliases and sending history locally. Passwords and API keys are encrypted. The key file lives beside the database, so protect the entire folder and your backups. Cached mail and drafts are readable by anyone who can access those files.

Remote pictures are blocked by default. Loading them may tell a sender that you opened a message. Opening mail can mark it read on your server. Moving or deleting messages can affect other devices.

**Getting help from an AI assistant?** Describe the step and replace addresses with examples. Try “My email provider asks for an app password. What does that mean?” Keep keys, passwords, messages and screenshots of your inbox out of chats and public issues. Auto uses local history. It does not send your messages to an AI service.

## Build from source

Install Node.js 24, Rust stable and the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/). OpenSSL development files are required. The desktop workflow shows the platform-specific build settings.

```sh
cd frontend
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

For a clean native profile, set `SCM_DATA_DIR` to an empty directory before launch. A normal launch can access an existing AliasMail profile.

The Python backend supports browser tests. It is separate from the installed app. From the repository root, on macOS or Linux with Python 3.11+ and Chrome installed, run the following.

```sh
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -e 'backend[dev]'
(cd backend && .venv/bin/python -m pytest -q)
(cd frontend && npm run e2e)
```

The browser tests use local fake services. Two optional checks use private response samples and skip without them. Never commit account data or captured responses.

### Mobile builds

**Android** uses the project in `frontend/src-tauri/gen/android`. Set up the [Android prerequisites](https://v2.tauri.app/start/prerequisites/#android), use rustup’s Cargo and run `npm run tauri android build -- --apk` from `frontend`. The release here uses JDK 17, SDK 37 and NDK 28.2. If the OpenSSL build cannot find the archiver, point `AR` and `RANLIB` at the NDK’s `llvm-ar` and `llvm-ranlib`. Use your own signing key for distribution.

**iPhone and iPad** builds require an Apple Silicon Mac, Xcode and the [iOS prerequisites](https://v2.tauri.app/start/prerequisites/#ios). After `npm ci` in `frontend`, run `scripts/apple-mobile.sh simulator` or `scripts/apple-mobile.sh device` from the repository root. The script initializes Tauri’s Apple project if needed. It prints the output folder. The simulator ZIP runs in Xcode Simulator. The device IPA needs your own Apple signing identity and provisioning profile before installation.

### Galaxy Z Fold installation

**AliasMail Fold** is an optional ARM64 build with its own Android package, `com.simplelogin.contactmailer.fold`. It can coexist with the universal APK. It starts with an empty profile. Use **Import from desktop** or enter the API key and mailbox details on the phone. The public APK cannot update this package.

With the reading pane enabled, the cover screen shows one view at a time. From 640 CSS pixels, the list and message appear together. Drag the divider to adjust the list. Android Back dismisses the open menu, dialog, drawer, composer or message before returning to normal navigation. Save a draft before leaving the app. Resizing retains the open editor while the app is running, but Android can stop a background process.

For a Linux x86-64 build, install the Android prerequisites above, including Android SDK platform 37.0, Build Tools 37.0.0 and NDK 28.2.13676358. Set `JAVA_HOME` for Gradle. From the repository root run

```sh
rustup target add aarch64-linux-android
(cd frontend && npm ci)
scripts/android-fold.sh
```

To sign, point `FOLD_SIGNING_DIR` at a private directory outside the checkout with a PKCS12 keystore named `release.p12`, key alias `fold`, and a file named `password` holding the store password. Restrict access to the owner and keep the signing material for upgrades. Then run

```sh
scripts/sign-fold.sh AliasMail-Fold7-arm64.apk
```

The signer checks the application ID, ARM64 ABI, alignment and APK signature. Install the signed APK on the phone. To run the adaptive layout tests with the local test harness described above, use `npm run e2e -- --grep "Fold continuity"` from `frontend`. Set `CHROMIUM_PATH` to a local Chromium executable if Google Chrome is unavailable.

### Transfer accounts from desktop to Android

Use version 0.1.1 or newer on both devices. The phone must have an empty AliasMail profile. Keep your computer and phone with you during the transfer.

1. On the phone’s first setup screen choose **Import from desktop**. Leave the screen open. The code works for one successful import and expires after 15 minutes.
2. On your computer open **Settings → Data → Transfer to phone**. Enter the nine groups from your own phone and choose **Save encrypted file**. Treat the code like a password. Anyone with both the file and the code could recover your credentials, even after the app stops accepting the file.
3. Move the new `.aliasmail` file from Downloads to your phone using a trusted local transfer method. Keep the code separate.
4. On the phone tap **Choose transfer file**, select the file in Downloads, then tap **Import accounts**. Wait for **Transfer complete**. Delete both file copies.
5. **Open inbox** refreshes aliases and may check for mail. The transfer verifies local storage only. Use Accounts to test your provider connections if necessary.

The transfer includes the SimpleLogin server and key, sender identities, default mailbox, SMTP and IMAP settings, their saved passwords and selected folders. Each phone stores credentials under its own local key. Mail, draft contents, address history, aliases cached on the desktop and display preferences stay out of the file. **Copy settings** still handles preferences separately.

If a code expires, go back to setup and generate a new code and file. A cancelled or restarted session cannot use the old file. If the desktop reports a missing password, check the saved accounts and encrypted connection settings. An existing phone profile cannot be merged or overwritten by import.
