; Winglass installer hooks (Tauri v2 NSIS).
; Goal: the installer/uninstaller never leaves the Windows shell modified.
; Jumps use labels (not +N): a plug-in call compiles to several NSIS instructions.
; nsExec::Exec pushes its exit code, so each call is followed by a Pop ($0 is saved and restored).

!macro NSIS_HOOK_PREINSTALL
  ; An older Winglass may still be running, or may have crashed with the taskbar hidden.
  ; --restore stops a running instance (guard first, so it is not relaunched) and puts
  ; Windows back; taskkill only removes leftovers so the exe is not locked.
  Push $0
  IfFileExists "$INSTDIR\winglass.exe" 0 winglass_pre_no_old
    nsExec::Exec '"$INSTDIR\winglass.exe" --restore'
    Pop $0
  winglass_pre_no_old:
  nsExec::Exec 'taskkill /F /IM winglass.exe'
  Pop $0
  Sleep 400
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; "Start Winglass when I sign in": the same per-user Run entry that Settings > Startup toggles.
  ; The app reads it back on start, so the Settings switch always shows the real state.
  ; A silent install leaves an existing choice alone.
  IfSilent winglass_autostart_done
  MessageBox MB_YESNO|MB_ICONQUESTION "Start Winglass automatically when you sign in to Windows?$\r$\n$\r$\nYou can change this later in Winglass Settings > Startup." IDNO winglass_autostart_off
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Winglass" '"$INSTDIR\winglass.exe" --autostart'
    Goto winglass_autostart_done
  winglass_autostart_off:
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Winglass"
  winglass_autostart_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Stops a running Winglass and restores taskbar, wallpaper, Windows theme and cursors
  ; from the saved snapshot.
  Push $0
  nsExec::Exec '"$INSTDIR\winglass.exe" --restore'
  Pop $0
  nsExec::Exec 'taskkill /F /IM winglass.exe'
  Pop $0
  Sleep 400
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Remove "start with Windows" entry.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Winglass"
!macroend
