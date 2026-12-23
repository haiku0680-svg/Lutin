# Lutin Studio

Lutin Studio is a Windows desktop client for OpenCode. Version 0.4.0 brings the workspace to a native Rust and egui interface, with local speech, project memory and controls for the context sent to your model. The interface is in French.

[**Download the Windows x64 installer**](https://github.com/haiku0680-svg/Lutin/releases/download/v0.4.0/Lutin-Studio-0.4.0-x64-setup.exe) · [Release notes and checksums](https://github.com/haiku0680-svg/Lutin/releases/tag/v0.4.0) · [Native source and build instructions](native/README.md)

## Install on Windows

1. Download **Lutin-Studio-0.4.0-x64-setup.exe**. The installer includes OpenCode 2.4.2. The native app runs without Node.js, Rust or WebView2 installed.
2. Compare the SHA-256 hash with **SHA256SUMS.txt** on the release page. The installer is unsigned and Windows may display a publisher warning.
3. Close any running copy of Studio, run the installer and open **Lutin Studio** from the Start menu. It installs for your account alongside Lutin Public. Both use your existing OpenCode profile.
4. Open a trusted folder with **Ctrl + O**, select a model and connect your own provider if required. To use OpenCode Go, choose **Connecter Go**, enter your subscribed workspace’s API key and pick an **opencode-go/** model.

~~~powershell
Get-FileHash .\Lutin-Studio-0.4.0-x64-setup.exe -Algorithm SHA256
~~~

For unattended installation, run this from the download directory after checking the hash.

~~~powershell
Start-Process .\Lutin-Studio-0.4.0-x64-setup.exe -ArgumentList '/S' -Wait
~~~

To upgrade, close Studio and run the new installer. Windows Settings can uninstall Studio while keeping your local data. This version does not install a background updater.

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
