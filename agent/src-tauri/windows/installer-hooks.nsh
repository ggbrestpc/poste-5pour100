; Crochets de l'installateur Windows (NSIS) du Poste 5pour100.
; Après la première installation (jamais lors d'une mise à jour automatique), met l'assistance à distance
; (Tactical RMM) en liste blanche de Microsoft Defender, en administrateur (fenêtre UAC).
; La commande est la ligne de liste-blanche-rmm.ps1 (version commentée), avec « $ » doublé pour NSIS.
; Passée en ligne de commande, et non par un fichier temporaire qu'un autre programme pourrait modifier avant l'élévation.
; Si la personne refuse la fenêtre d'administration, l'installation du Poste continue normalement.

!macro NSIS_HOOK_POSTINSTALL
  ${If} $UpdateMode <> 1
    ExecShellWait "runas" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$s=Get-MpComputerStatus -EA 0;if($$s.AntivirusEnabled){$$d='C:\ProgramData\TacticalRMM';if(!(Test-Path $$d)){md $$d|Out-Null;icacls $$d /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX'|Out-Null};$$a='C:\Program Files\';Add-MpPreference -ExclusionPath ($$a+'TacticalAgent\'),($$a+'Mesh Agent\'),($$d+'\') -ExclusionProcess ($$a+'TacticalAgent\tacticalrmm.exe'),($$a+'Mesh Agent\MeshAgent.exe')}"` SW_HIDE
  ${EndIf}
!macroend
