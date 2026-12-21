//! Telegram as a client. Placeholder until the adapter lands.
pub struct Telegram;
impl crate::part::Part for Telegram {
    fn name(&self) -> &str {
        "telegram"
    }
    fn about(&self) -> &str {
        "lets you talk to the assistant from Telegram"
    }
}
