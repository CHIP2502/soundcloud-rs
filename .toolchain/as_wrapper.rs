use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut out_obj: Option<String> = None;
    let mut in_asm: Option<String> = None;
    let mut i = 0;
    while i < args.len() {
        if args[i] == "-o" && i + 1 < args.len() {
            out_obj = Some(args[i + 1].clone());
            i += 2;
        } else if args[i].starts_with('-') {
            i += 1;
        } else {
            in_asm = Some(args[i].clone());
            i += 1;
        }
    }
    let out_path = PathBuf::from(out_obj.expect("missing -o"));
    let asm_text = fs::read_to_string(in_asm.expect("missing input .s")).expect("read .s");

    let pid = std::process::id();
    let tmp_rs = env::temp_dir().join(format!("as_shim_{}.rs", pid));
    let escaped = asm_text.replace('\\', "\\\\").replace('"', "\\\"");
    let rs_code = format!(
        "#![no_std]\n#![allow(unused)]\ncore::arch::global_asm!(\"{}\", options(att_syntax));\n",
        escaped
    );
    fs::write(&tmp_rs, rs_code).expect("write tmp rs");

    let status = Command::new("rustc")
        .arg("--crate-name=as_shim")
        .arg("--crate-type=rlib")
        .arg("--emit=obj")
        .arg("-C")
        .arg("panic=abort")
        .arg("-o")
        .arg(&out_path)
        .arg(&tmp_rs)
        .status()
        .expect("invoke rustc assembler");

    let _ = fs::remove_file(&tmp_rs);
    std::process::exit(status.code().unwrap_or(1));
}
