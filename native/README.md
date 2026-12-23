# Lutin Studio 0.5.1 · Windows x64

The native client uses Rust, egui and a separate OpenCode process. The interface is in French. You can install Studio alongside Lutin Public. Both clients use your local OpenCode profile, so changes to provider connections, permissions or global settings may affect both.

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

## First session

1. Open a trusted folder with **Ctrl + O**. Start a session with **Ctrl + N**.
2. Open **Modèles et fournisseurs**. Choose **Connexion Go par navigateur** and select the workspace with your Go subscription. Pick an **opencode-go/** model.
3. Review the outgoing text in **Aperçu**, then send with **Ctrl + Enter**. OpenCode can run tools in the project. Review command and file permissions before granting access.
4. Use **Ctrl + K** for commands, **Ctrl + ,** for settings and **Ctrl + 2** for usage. The dashboard groups activity by project, time period, tool and model. It reports cache reads separately.

## Voice, animation and workspace

- Click **Lire** on an assistant reply or press **Ctrl + Shift + S** to read the latest one. Escape stops playback. Under **Voix**, choose an installed Windows voice, test it and adjust rate, pitch and volume. Automatic reading and child-agent replies are optional. Synthesis runs locally and skips fenced code.
- **Ctrl + Shift + M** starts or ends dictation. The first use offers a separate download of roughly 157 MB for Whisper and its multilingual model. Once installed, transcription runs locally. Check the draft before sending it.
- Six palettes use the original Lutin colors and typefaces. The pixel mascot has eight animated states. Preview them in **Le lutin** or turn motion off in **Apparence**.
- Open PowerShell or CMD tabs with the terminal controls. Shift + Escape returns focus to the app. A hidden tab keeps its process and working directory. Terminal output stays local unless you copy it into a message. OpenCode tools have their own execution context.
- Inspect project files and Git or session diffs in the workshop. File previews are read-only. The client lists up to 100 recent project sessions and 80 recent messages per session.
- Settings also cover the local server, providers, agents, skills, commands, MCP servers, saved permission rules, OpenCode configuration, keyboard shortcuts, version information and token budgets. Only configure MCP servers you trust.

## Control what you send

Project memory uses a local SQLite database at %LOCALAPPDATA%\LutinStudio\memory.db. Notes are stored in plain text. Avoid storing secrets. Recall starts off and selects notes by shared terms when enabled. The selected provider receives any notes and attachments included in the outgoing request.

The default shared budget is 1,024 estimated tokens for notes and excerpts. The initial limits are 160 for notes and 512 for excerpts. For UTF-8 files up to 512 KiB, the client can select lines matching the question. Check the preview for missing context. Choose **Entier** when the whole file matters. Full attachments and the typed prompt are outside the budget.

Identical excerpts can be reused from the last eight visible user messages since compaction. Notes already present in those messages, the prompt or the excerpt are skipped. The app asks before repeating the same text-only request. Short replies and a lower reasoning variant are configurable. The o200k_base estimate excludes history, tools and server instructions. Provider billing can differ. Compaction itself may cost tokens.

## Build and test

Use Windows x64, stable Rust with MSVC, Visual Studio C++ Build Tools and the Windows SDK. Run these commands in the directory containing Cargo.toml.

~~~powershell
cargo build --release --locked
cargo test --release --locked
cargo clippy --release --all-targets --locked -- -D warnings
~~~

Set LUTIN_OPENCODE to the absolute path of a compatible OpenCode executable or put engine\opencode-cli.exe next to lutin-native.exe. The app also checks Lutin Public and opencode.exe on PATH. The release includes OpenCode 2.4.2.

The full suite runs with `cargo test --release --locked -- --include-ignored --skip live_download --skip release_signature`. It can download offline dictation components, transcribe silence, synthesize speech in memory, start local shells, read OpenCode settings and statistics, and create and delete an empty session. The Go test uses a mock server.

## Build the installer

Use NSIS 3 with makensis.exe on PATH. From this directory in the repository, point LUTIN_OPENCODE at the engine binary and run the following after the release build. In the compact source archive, use LICENSE and OpenCode-LICENSE.txt in the extracted directory instead of the two parent paths.

~~~powershell
makensis.exe "/DAPP=$PWD\target\release\lutin-native.exe" "/DENGINE=$env:LUTIN_OPENCODE" "/DOUT=$PWD\Lutin-Studio-0.5.1-x64-setup.exe" "/DLICENSE=$PWD\..\LICENSE" "/DENGINE_LICENSE=$PWD\..\src-tauri\engine\LICENSE.txt" installer.nsi
~~~

The installer creates a Start menu shortcut and a Windows uninstall entry for the current user. Use /S for silent setup. For an isolated unpack without registration, use /S /PORTABLE with /D= followed by an absolute destination as the final argument. Running an unpacked copy still uses the normal user profile. Uninstalling Studio leaves local data and OpenCode credentials in place.

Font licenses are in assets. Lutin and OpenCode retain their separate MIT notices.

## Publishing a signed update

Build the x64 installer with the exact version in Cargo.toml, the NSIS version fields and the filename. On the original release workstation, run this from the native directory using PowerShell 7.

~~~powershell
.\sign-update.ps1 -Installer .\Lutin-Studio-0.5.1-x64-setup.exe
$env:LUTIN_TEST_SETUP = (Resolve-Path .\Lutin-Studio-0.5.1-x64-setup.exe).Path
cargo test --release --locked update::tests::release_signature -- --ignored
~~~

Publish the installer, its adjacent .exe.sig and the checksum list on the matching stable vX.Y.Z release. GitHub provides the asset digest used in signature verification. Test the public download with `cargo test --release --locked update::tests::live_download -- --ignored`. This test downloads and verifies the latest installer without executing it.

Only update-public.der is distributed. The signing key is stored in the Windows user’s CNG key store on the release workstation. Keep access to that account and machine. A new key requires a manual installation to establish trust. The -Initialize switch is for a new distribution without an existing public key. Do not initialize a replacement key for routine releases.
