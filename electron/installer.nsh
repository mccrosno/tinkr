; Extra steps for the Windows installer (included by electron-builder.yml).
;
; electron-builder only replaces an earlier install that it made itself. Tinkr 2.x was a Tauri app whose
; installer registered under a different key and folder, so installing 3.x over it left two copies of Tinkr
; side by side. This looks for the Tauri one when the installer starts and offers to remove it first.
; Settings, chats and plugins live outside the install folder, so they are not touched.

!define TAURI_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tinkr"

!ifndef BUILD_UNINSTALLER
Function RemoveTauriTinkr
  ReadRegStr $R0 HKCU "${TAURI_UNINSTALL_KEY}" "UninstallString"
  StrCmp $R0 "" done

  ; The value is usually quoted: "C:\Users\...\Tinkr\uninstall.exe"
  StrCpy $R1 $R0 1
  StrCmp $R1 '"' 0 +2
  StrCpy $R0 $R0 "" 1
  StrLen $R2 $R0
  IntOp $R2 $R2 - 1
  StrCpy $R1 $R0 1 $R2
  StrCmp $R1 '"' 0 +2
  StrCpy $R0 $R0 $R2

  ; A stale entry whose uninstaller is already gone has nothing to run.
  IfFileExists $R0 +2 0
  Goto done

  MessageBox MB_YESNO|MB_ICONQUESTION "An older version of Tinkr is already installed. It has to be removed before this one can be installed.$\n$\nRemove it now? Your settings, chats and plugins are kept." /SD IDYES IDYES remove
  Abort

  remove:
  ; Find the folder the uninstaller sits in, so it can run in place and we can wait for it to finish.
  StrCpy $R3 $R0
  StrLen $R2 $R3
  trim:
    IntOp $R2 $R2 - 1
    StrCpy $R1 $R3 1 $R2
    StrCmp $R1 "\" cut
    IntCmp $R2 0 done trim trim
  cut:
  StrCpy $R4 $R3 $R2

  ExecWait '"$R0" /S _?=$R4' $R5
  Delete $R0
  RMDir $R4

  done:
FunctionEnd
!endif

!macro customInit
  Call RemoveTauriTinkr
!macroend
