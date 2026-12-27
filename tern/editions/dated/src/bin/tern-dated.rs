//! The `tern-dated` executable: the same CLI and data, with this edition's parts installed.
fn main() {
    std::process::exit(tern::cli::main_with(tern_dated::customize));
}
