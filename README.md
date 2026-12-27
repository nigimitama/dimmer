![dimmer-logo](assets/logo/dimmer-logo.png)

# Dimmer

GUI application to control luminance of monitors.

![app-window](assets/app-window.png)

## ✨️ Features

- Manage the brightness of external monitors collectively or individually (DDC/CI)
- The schedule function automatically adjusts brightness at specified times
- Catches up after sleep, startup, or reconnecting a monitor: the brightness scheduled for the current time is applied automatically
- Runs in the system tray and can start automatically at login
- Updates itself: checks for new versions in the background and installs them with one click

## 📩 Download

Download the latest installer (`Dimmer_x.y.z_x64-setup.exe`) from the [releases](https://github.com/nigimitama/dimmer/releases) page.

## 🔄 Updates

Dimmer checks for a new version shortly after it starts and then once a day while it runs. When one is found, it shows a Windows notification and a banner in the main window; click **Update** to download and install it, and Dimmer restarts on the new version. You can also check right away from the tray menu (**Check for updates**), and turn the automatic check off in Settings. Network errors during a check are only logged.

Versions 1.0.2 and older don't include the updater, so users on them need to install a newer version manually once; after that, updates arrive automatically.

## 💻️ Supported Platform

- Windows 11
- Windows 10

## 🛠️ Development

Requirements: Rust via rustup (the version pinned in `src-tauri/rust-toolchain.toml` is installed automatically), Node.js 22+, pnpm, Visual Studio Build Tools with the C++ workload.

```sh
pnpm install
pnpm tauri dev                     # run the app
pnpm lint && pnpm typecheck && pnpm test
cd src-tauri && cargo test         # run `pnpm build` first so that dist/ exists
pnpm tauri build --bundles nsis    # build the installer (needs the signing key, see below)
```

Settings are stored in `%APPDATA%\io.github.nigimitama.dimmer\settings.json` and logs in `%LOCALAPPDATA%\io.github.nigimitama.dimmer\logs\`.

### Releases and updates

1. Bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, merge, then push a tag such as `v1.2.3`.
2. GitHub Actions (`release.yml`) builds the NSIS installer, signs it with the updater key, and creates a **draft** release with the installer, its `.sig` file and `latest.json`.
3. Publish the draft. The app reads `https://github.com/nigimitama/dimmer/releases/latest/download/latest.json`, which only resolves to published releases, so updates reach users only after the draft is published.

The installer is signed with the updater key pair. The public key is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`); the private key and its password are stored as the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Because `bundle.createUpdaterArtifacts` is on, a local `pnpm tauri build` also needs these two values as environment variables. If the private key is lost, installed apps can no longer verify new versions and users have to reinstall manually.
