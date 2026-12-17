; Custom NSIS include for Allusion.
;
; electron-builder 26.x (app-builder-lib/templates/nsis/include/
; allowOnlyOneInstallerInstance.nsh) considers every process whose image path
; starts with $INSTDIR to be "the application". Allusion ships a bundled
; exiftool.exe and may leave an exiftool child behind, so a helper process was
; enough to make the installer show
;   "$(appCannotBeClosed)" ("Allusion cannot be closed. Please close it manually
;   and click Retry to continue.")
; even when no Allusion window was open.
;
; CHECK_APP_RUNNING calls this macro when it is defined, before the default
; PowerShell/$INSTDIR path scan is used. We only treat the real application image
; (${APP_EXECUTABLE_FILENAME}) as the app and close/kill its whole process tree.
; Helper processes no longer block installation, and the slow
; Get-CimInstance path scan (which has a single-result .Count bug on Windows
; PowerShell 5.1) is not used for the decision.
;
; After the app is gone, helpers launched from $INSTDIR (exiftool.exe) are killed
; best-effort so the installer/uninstaller can replace their files.

; Sets the given result register to 0 when the app image is running, non-zero
; otherwise. tasklist matches the image name exactly, so exiftool.exe and other
; helpers are ignored.
!macro ALLUSION_APP_IS_RUNNING _RESULT
  nsExec::Exec `"$CmdPath" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV | "$FindPath" "${APP_EXECUTABLE_FILENAME}"`
  Pop ${_RESULT}
!macroend

; Best-effort, silent force-kill of exiftool.exe processes whose executable lives
; inside $INSTDIR. Failures (no PowerShell, access denied, etc.) are ignored.
!macro ALLUSION_KILL_INSTALL_DIR_HELPERS
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -Command "$$p = @(Get-CimInstance Win32_Process | Where-Object { $$_.Name -eq 'exiftool.exe' -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith('$INSTDIR', 'CurrentCultureIgnoreCase') }); if ($$p.Count -gt 0) { $$p | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue } }"`
  Pop $R0
!macroend

!macro customCheckAppRunning
  StrCpy $R1 0

  appCheckLoop:
    !insertmacro ALLUSION_APP_IS_RUNNING $R0
    ${If} $R0 != 0
      Goto appNotRunning
    ${EndIf}

    ${If} ${isUpdated}
      ; Auto-update: the running instance was already asked to quit by the updater.
      Sleep 1000
      Goto closeApp
    ${EndIf}

    ${If} $R1 == 0
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK closeApp
      Quit
    ${EndIf}

  closeApp:
    DetailPrint "$(appClosing)"
    ; Graceful close first: taskkill without /F posts WM_CLOSE.
    nsExec::Exec `"$CmdPath" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /T`
    Pop $R0
    Sleep 1000

    !insertmacro ALLUSION_APP_IS_RUNNING $R0
    ${If} $R0 == 0
      ; Still running: force-kill the process tree (includes renderer children).
      nsExec::Exec `"$CmdPath" /C taskkill /F /IM "${APP_EXECUTABLE_FILENAME}" /T`
      Pop $R0
      Sleep 1000
    ${EndIf}

    !insertmacro ALLUSION_APP_IS_RUNNING $R0
    ${If} $R0 == 0
      IntOp $R1 $R1 + 1
      ${If} $R1 >= 2
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY appCheckLoop
        Quit
      ${EndIf}
      Goto appCheckLoop
    ${EndIf}

  appNotRunning:
    !insertmacro ALLUSION_KILL_INSTALL_DIR_HELPERS
!macroend
