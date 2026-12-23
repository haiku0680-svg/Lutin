# Lutin Studio

Lutin Studio is a Windows desktop client for OpenCode. Version 0.5.1 fixes OpenCode Go discovery and adds browser sign-in and a Go-only mode. The interface is in French.

[**Download the Windows x64 installer**](https://github.com/haiku0680-svg/Lutin/releases/download/v0.5.1/Lutin-Studio-0.5.1-x64-setup.exe) · [Release notes and checksums](https://github.com/haiku0680-svg/Lutin/releases/tag/v0.5.1) · [Native source and build instructions](native/README.md)

## Install on Windows

1. Download **Lutin-Studio-0.5.1-x64-setup.exe**. The installer includes OpenCode 2.4.2. The native app runs without Node.js, Rust or WebView2 installed.
2. Compare the SHA-256 hash with **SHA256SUMS.txt** on the release page. The installer has a separate update signature. It has no Windows publisher certificate.
3. Close any running copy of Studio, run the installer and open **Lutin Studio** from the Start menu. It installs for your account alongside Lutin Public. Both use your existing OpenCode profile.
4. Open a trusted folder with **Ctrl + O**, select a model and connect your own provider if required. Choose **Connexion Go par navigateur** and select the workspace with your Go subscription. Pick an **opencode-go/** model.

~~~powershell
Get-FileHash .\Lutin-Studio-0.5.1-x64-setup.exe -Algorithm SHA256
~~~

For unattended installation, run this from the download directory after checking the hash.

~~~powershell
Start-Process .\Lutin-Studio-0.5.1-x64-setup.exe -ArgumentList '/S' -Wait
~~~

## OpenCode Go in 0.5.1

Open the **Modèles** tab. Studio waits for OpenCode to load the workspace catalog and counts active Go chat models. Use **Actualiser les modèles** to refresh the list if the account takes longer to load. **Go uniquement** defaults on when Go models are detected. Turn it off to use other providers. Studio checks the session provider and model before sending a Go prompt and cancels the send on a mismatch.

A listed model can still be restricted by workspace privacy settings or quotas. Review **Use balance** in your [OpenCode Go subscription](https://opencode.ai/docs/console/go/) to control charges beyond the allowance. Decision and embedding endpoints are separate from chat.

## Background updates

**Upgrading from 0.4.0 or Lutin Public?** Install 0.5.1 once using the setup program. The installed Studio client checks the latest stable release on this GitHub repository about ten seconds after launch and every six hours while it runs. If a newer version is available, Studio downloads it in the background. A message in the status bar tells you when it is ready. Close Studio normally to apply it silently. The new version opens the next time you launch Studio.

Open **Réglages → À propos** to check manually or disable automatic updates, including a pending installation. A standalone executable outside the normal installation folder only checks on request. No background service runs while Studio is closed.

The client verifies a detached RSA signature over the installer filename and SHA-256 digest using its embedded public key. It checks the downloaded bytes again before launching setup. Update signatures are separate from Windows Authenticode. Windows may show an unknown-publisher warning for the installer.

## Motion and interaction

The activity scanner uses eight cells, a 70 ms step, a three-step trail, and different colors and pulses for work, questions, errors and completion. The mascot celebrates for 4.5 seconds and falls asleep three minutes after completing a task. Speech adds four animated level bars and a two-pixel hop. The dashboard shows a dithered loading grid. File previews support line numbers, direct navigation and a temporary line highlight. A floating button returns to the latest message in a long conversation.

Turn off **Apparence → Animations** for static poses and indicators. The native layout and font rendering can still differ from the original web client.

## What moved to Rust

| Area | Native features |
| --- | --- |
| Conversations | Project sessions, provider and model selection, tool output, permissions, questions and child agents |
| Voice | Local Windows speech synthesis, optional automatic reading and offline Whisper dictation after a first-use download |
| Workspace | PowerShell and CMD tabs via ConPTY, file previews, attachments, Git and session changes |
| Appearance | Six palettes, original fonts, eight animated mascot states and motion controls |
| Settings | Command palette, shortcuts, server controls, agents, skills, commands, MCP, permission rules and configuration |
| Usage | Activity dashboard with date ranges, models, tools, token types and cache reads |
| Project memory | Local SQLite notes, opt-in recall, targeted file excerpts, context preview and shared token limits |

**Ctrl + K** opens the command palette. **Ctrl + ,** opens settings. See the [native guide](native/README.md) for all shortcuts, limits, tests and packaging instructions.

The native client has its own layout and local terminal sessions. It does not reproduce every web animation or xterm.js feature. OpenCode and the optional Whisper runtime are separate programs. The original Tauri and React client remains available in this repository and in the [0.3.14 release](https://github.com/haiku0680-svg/Lutin/releases/tag/v0.3.14).

## Build Studio

~~~powershell
git clone https://github.com/haiku0680-svg/Lutin.git
cd Lutin/native
cargo build --release --locked
~~~

## Build the original Lutin Public client

Install Node.js with npm, Rust 1.100 or later with the MSVC toolchain, Visual Studio C++ Build Tools, WebView2, and OpenCode CLI 2 or later. Put opencode or opencode-cli on PATH, or set LUTIN_OPENCODE_BIN to its full executable path.

~~~powershell
git clone https://github.com/haiku0680-svg/Lutin.git
cd Lutin
npm ci
npm run tauri dev
~~~

For browser-only development, follow [.env.example](.env.example). Keep provider keys out of VITE_ variables because the browser can read them. Desktop mode generates its own server password.

### Test and package

~~~powershell
npm run check
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
~~~

The standard build uses a separately installed OpenCode CLI. To package the public edition, place a compatible Windows x64 OpenCode executable at src-tauri/engine/opencode-cli.exe, retain its license, and run:

~~~powershell
npm run tauri build -- --config src-tauri/tauri.public.json
~~~

Find the installer under src-tauri/target/release/bundle/nsis/.

## License

Lutin is available under the [MIT License](LICENSE). Third-party components retain their own licenses, including [OpenCode](src-tauri/engine/LICENSE.txt).
