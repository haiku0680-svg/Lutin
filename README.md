# Lutin

Lutin is a Windows desktop app for OpenCode. Open a project folder, work with a coding assistant, review file changes, and use the integrated terminal in one window.

[**Download the Windows x64 installer (0.3.13)**](https://github.com/haiku0680-svg/Lutin/releases/download/v0.3.13/Lutin-Public-0.3.13-x64-setup.exe) · [Release notes and checksums](https://github.com/haiku0680-svg/Lutin/releases/tag/v0.3.13) · [Source code](https://github.com/haiku0680-svg/Lutin/tree/main)

## Install on Windows

1. Download **Lutin-Public-0.3.13-x64-setup.exe**. The installer includes OpenCode. You do not need Node.js or Rust to run it.
2. Run the installer and follow the prompts. It installs for your Windows account and may download WebView2 if missing. The installer is unsigned, so Windows may display a publisher warning.
3. Launch **Lutin Public** from the Start menu and open a project folder you trust.
4. Choose a model. If the provider requires credentials, connect your own account in the provider settings. Lutin uses your local OpenCode profile.

The desktop interface is in French. To verify the download, run this command in the download folder and compare the result with SHA256SUMS.txt on the release page.

~~~powershell
Get-FileHash .\Lutin-Public-0.3.13-x64-setup.exe -Algorithm SHA256
~~~

## Build from source

The 0.3.13 installer was built before the first GitHub import. The published sources include later edits and are not an exact snapshot of that build. The standard desktop configuration uses version 0.3.11. The public packaging configuration overrides it with 0.3.13.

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
