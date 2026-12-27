fn main() -> std::process::ExitCode {
    // The official assistant with one more strategy, and that one selected by
    // `nib set context passages`. Everything else is untouched.
    nib::cli::main(nib::Edition::standard().context("passages", nib_passages::Passages::default()))
}
