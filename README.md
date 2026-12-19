# Lutin

Application de bureau Tauri pour OpenCode.

## Développement sous Windows

Installer Node.js avec npm, Rust stable (MSVC), les outils de compilation C++ de Visual Studio, WebView2 et OpenCode CLI 2 ou supérieur. Placer opencode ou opencode-cli dans le PATH, ou définir LUTIN_OPENCODE_BIN avec le chemin complet du programme.

~~~powershell
npm ci
npm run tauri dev
~~~

Chaque utilisateur configure ses fournisseurs dans ses paramètres OpenCode. Le serveur de bureau génère son mot de passe à chaque lancement. Pour le développement dans le navigateur uniquement, suivre .env.example et utiliser un mot de passe temporaire local. Les variables VITE_ sont accessibles au navigateur. Ne jamais y placer une clé fournisseur.

## Vérification et compilation

~~~powershell
npm test
npm run build
npm run tauri build
~~~

La compilation standard utilise le CLI installé séparément. La configuration facultative tauri.public.json nécessite un exécutable fourni séparément dans src-tauri/engine/opencode-cli.exe. Le fichier de licence du dossier engine concerne ce composant.

## Licence

Lutin est distribué sous [licence MIT](LICENSE). Les composants tiers conservent leurs licences respectives.
