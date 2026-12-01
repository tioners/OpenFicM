//! Thin native Cargo wrapper: Windows cmd.exe cannot carry rustc's long feature lists.
//! Only host import-library/linker options change; Android rustc flags stay untouched.
use std::env;
use std::process::{Command, ExitCode};
#[cfg(windows)]
use std::os::windows::process::CommandExt;

fn main() -> ExitCode {
    let mut input = env::args_os().skip(1);
    let Some(compiler) = input.next() else {
        eprintln!("Missing rustc path");
        return ExitCode::FAILURE;
    };
    let args: Vec<_> = input.collect();
    let android = args.windows(2).any(|pair| pair[0] == "--target" && pair[1] == "aarch64-linux-android")
        || args.iter().any(|arg| arg == "--target=aarch64-linux-android");
    let mut command = Command::new(compiler);
    command.args(&args);
    if !android {
        let Some(tool) = env::var_os("OPENFICM_HOST_DLLTOOL") else {
            eprintln!("Missing pinned host import-library tool");
            return ExitCode::FAILURE;
        };
        let mut flag = std::ffi::OsString::from("dlltool=");
        flag.push(tool);
        command.arg("-C").arg(flag);
        command.args(["-C", "linker-flavor=ld.lld", "-C", "link-self-contained=yes"]);
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    match command.status() {
        // Preserve Windows exception/NTSTATUS codes instead of truncating to a byte.
        Ok(status) => std::process::exit(status.code().unwrap_or(1)),
        Err(error) => { eprintln!("Cannot launch rustc: {error}"); ExitCode::FAILURE }
    }
}
