//! The official assistant plus the page. `nib on web`, then `nib up`.

fn main() -> std::process::ExitCode {
    nib::cli::main(nib::Edition::standard().part(nib_web::Web))
}
