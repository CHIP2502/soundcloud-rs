use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let exe_dir = env::current_exe().unwrap().parent().unwrap().to_path_buf();
    let as_exe = exe_dir.join("as.exe");
    let home = env::var("USERPROFILE").unwrap();
    let real_dlltool = PathBuf::from(home)
        .join(r".rustup\toolchains\stable-x86_64-pc-windows-gnu\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained\dlltool.exe");

    let status = Command::new(real_dlltool)
        .arg("-S")
        .arg(as_exe)
        .args(env::args().skip(1))
        .status()
        .expect("failed to spawn real GNU dlltool.exe");
    std::process::exit(status.code().unwrap_or(1));
}
