; Extra page and steps for the SuperTrade installer (picked up by electron-builder from build/installer.nsh).
; The page offers Sentinel, the separate Ethereum wallet app. If ticked, the freshly installed SuperTrade is run once
; with --install-sentinel: it downloads sentinel.exe from Sentinel's latest GitHub release, checks it against the
; published sha256 file, and saves it in %LOCALAPPDATA%\Programs\Sentinel (outside the install folder, so app updates keep it).
; This file is included BEFORE electron-builder's template loads MUI2, so anything that uses MUI macros lives
; inside the customPageAfterChangeDir macro (expanded later, after MUI2 is loaded).
!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh
!include LogicLib.nsh

Var SentinelChk
Var SentinelWant

!macro customPageAfterChangeDir
  Page custom SentinelPageCreate SentinelPageLeave

  Function SentinelPageCreate
    ${If} ${Silent}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Optional components" "Choose what to install alongside SuperTrade."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 8u 100% 12u "Also install Sentinel (Ethereum wallet)"
    Pop $SentinelChk
    ${NSD_CreateLabel} 12u 26u 95% 48u "Sentinel is a separate app with its own saved wallet. It is downloaded from its GitHub page during setup (an internet connection is needed), checked against its published checksum, and saved in your user programs folder. You can also add it later from SuperTrade's menu."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function SentinelPageLeave
    ${NSD_GetState} $SentinelChk $SentinelWant
  FunctionEnd
!macroend

!macro customInstall
  ${If} $SentinelWant == "1"
    DetailPrint "Downloading Sentinel from GitHub..."
    ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --install-sentinel' $0
    ${If} $0 == 0
      CreateShortCut "$SMPROGRAMS\Sentinel.lnk" "$LOCALAPPDATA\Programs\Sentinel\sentinel.exe" "" "$LOCALAPPDATA\Programs\Sentinel\sentinel.exe" 0
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "SuperTrade was installed, but Sentinel could not be downloaded (check your internet connection). You can add it later from SuperTrade's menu: Open Sentinel."
    ${EndIf}
  ${EndIf}
!macroend
!endif

!ifdef BUILD_UNINSTALLER
!macro customUnInstall
  ; Not on an update: the old version is uninstalled first, and Sentinel must stay.
  ${ifNot} ${isUpdated}
    Delete "$SMPROGRAMS\Sentinel.lnk"
    RMDir /r "$LOCALAPPDATA\Programs\Sentinel"
  ${endIf}
!macroend
!endif
