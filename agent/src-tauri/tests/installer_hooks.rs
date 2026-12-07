//! L'installateur Windows met Tactical RMM en liste blanche de Defender (windows/installer-hooks.nsh).
//! Ces tests gardent la commande de l'installateur identique au script commenté, et dans la limite de NSIS.

use std::path::PathBuf;

fn lire(nom: &str) -> String {
    let p: PathBuf = [env!("CARGO_MANIFEST_DIR"), "windows", nom].iter().collect();
    std::fs::read_to_string(p).expect("fichier de l'installateur")
}

fn ligne_script() -> String {
    lire("liste-blanche-rmm.ps1")
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn la_commande_de_l_installateur_est_celle_du_script() {
    let nsh = lire("installer-hooks.nsh");
    let attendu = format!("-Command \"{}\"", ligne_script().replace('$', "$$"));
    assert!(nsh.contains(&attendu), "installer-hooks.nsh ne reprend pas liste-blanche-rmm.ps1");
}

#[test]
fn la_commande_tient_dans_la_limite_de_nsis() {
    let nsh = lire("installer-hooks.nsh");
    let ligne = nsh.lines().find(|l| l.contains("ExecShellWait")).expect("ExecShellWait");
    assert!(ligne.len() < 1000, "ligne NSIS trop longue : {}", ligne.len());
    assert!(!ligne_script().contains('"'), "pas de guillemet double dans le script");
}

#[test]
fn jamais_lors_d_une_mise_a_jour_ni_de_dossier_temporaire() {
    let nsh = lire("installer-hooks.nsh");
    assert!(nsh.contains("${If} $UpdateMode <> 1"));
    let s = ligne_script().to_lowercase();
    assert!(!s.contains("temp"));
    assert!(s.contains("-exclusionprocess ($a+'tacticalagent\\tacticalrmm.exe')"));
}
