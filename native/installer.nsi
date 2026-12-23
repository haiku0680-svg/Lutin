Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "FileFunc.nsh"
!define APPNAME "Lutin Studio"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LutinStudio"
!define MUI_ICON "assets\icon.ico"
!define MUI_UNICON "assets\icon.ico"
Name "${APPNAME}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\Lutin Studio"
SetCompressor zlib
VIProductVersion "0.4.0.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "Lutin Studio for Windows x64"
VIAddVersionKey "FileVersion" "0.4.0"
VIAddVersionKey "LegalCopyright" "Lutin contributors"
Var portable
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Lutin-Studio.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "French"

Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PORTABLE" $1
  IfErrors done
  StrCpy $portable "1"
  done:
  ClearErrors
FunctionEnd

Section "Lutin Studio"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "/oname=Lutin-Studio.exe" "${APP}"
  File "/oname=LICENSE.txt" "${LICENSE}"
  File "assets\*-LICENSE.txt"
  SetOutPath "$INSTDIR\engine"
  File "/oname=opencode-cli.exe" "${ENGINE}"
  File "/oname=LICENSE.txt" "${ENGINE_LICENSE}"
  SetOutPath "$INSTDIR"
  StrCmp $portable "1" done
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Lutin Studio.lnk" "$INSTDIR\Lutin-Studio.exe"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "0.4.0"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\Lutin-Studio.exe"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Lutin Studio.lnk"
  Delete "$INSTDIR\Lutin-Studio.exe"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\bricolage-grotesque-LICENSE.txt"
  Delete "$INSTDIR\jetbrains-mono-LICENSE.txt"
  Delete "$INSTDIR\pixelify-sans-LICENSE.txt"
  Delete "$INSTDIR\engine\opencode-cli.exe"
  Delete "$INSTDIR\engine\LICENSE.txt"
  RMDir "$INSTDIR\engine"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${UNKEY}"
  RMDir "$INSTDIR"
SectionEnd
