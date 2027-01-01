//! Windows desktop notification backend via WinRT Toast notifications.

use crate::commands::error::CommandError;
use windows::Data::Xml::Dom::XmlDocument;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
use windows::core::HSTRING;

const APP_USER_MODEL_ID: &str = "com.auralune.player";

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn show_toast_sync(title: &str, body: &str) -> windows::core::Result<()> {
    let xml_text = format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
        escape_xml(title),
        escape_xml(body),
    );
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(xml_text))?;
    let toast = ToastNotification::CreateToastNotification(&doc)?;
    let notifier =
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_USER_MODEL_ID))?;
    notifier.Show(&toast)
}

/// Shows a native desktop notification (best-effort; callers check user preferences first).
pub async fn show_notification(
    title: String,
    body: String,
    _icon: Option<String>,
) -> Result<(), CommandError> {
    let _ = tokio::task::spawn_blocking(move || {
        if let Err(e) = show_toast_sync(&title, &body) {
            tracing::warn!("Windows Toast notification failed: {e}");
        }
    })
    .await;
    Ok(())
}
