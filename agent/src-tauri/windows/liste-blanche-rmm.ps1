# Liste blanche de l'assistance à distance (Tactical RMM) dans Microsoft Defender.
# Lancé une fois par l'installateur Windows du Poste, en administrateur (fenêtre UAC), jamais lors d'une mise à jour.
# Ce fichier est la version lisible : l'installateur passe la ligne ci-dessous en -Command (installer-hooks.nsh),
# un test (cargo test) vérifie que les deux restent identiques et que la ligne tient dans la limite de NSIS (1024).
# Même liste que les exclusions officielles de Tactical RMM, en plus prudent :
#  - pas de dossier temporaire (un dossier exclu où tout le monde peut écrire serait une porte pour un virus) ;
#  - processus exclus par chemin complet, jamais par simple nom ;
#  - C:\ProgramData\TacticalRMM créé d'avance, réservé aux administrateurs (lecture seule pour les utilisateurs).
# Rien n'est fait si Defender n'est pas l'antivirus actif : un autre antivirus (ESET, Bitdefender, Sophos...)
# ne se règle pas par script, le technicien s'en occupe à la première intervention.
$s=Get-MpComputerStatus -EA 0;if($s.AntivirusEnabled){$d='C:\ProgramData\TacticalRMM';if(!(Test-Path $d)){md $d|Out-Null;icacls $d /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX'|Out-Null};$a='C:\Program Files\';Add-MpPreference -ExclusionPath ($a+'TacticalAgent\'),($a+'Mesh Agent\'),($d+'\') -ExclusionProcess ($a+'TacticalAgent\tacticalrmm.exe'),($a+'Mesh Agent\MeshAgent.exe')}
