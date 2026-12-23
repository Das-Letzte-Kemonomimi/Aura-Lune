//! The `tracing` layer that hands events to the writer without blocking.

use super::*;

struct EventMessageVisitor {
    message: Option<String>,
    fields: String,
}

impl EventMessageVisitor {
    pub(super) fn new() -> Self {
        Self {
            message: None,
            fields: String::new(),
        }
    }

    fn push_field(&mut self, name: &str, value: String) {
        if name == "message" {
            self.message = Some(value);
            return;
        }
        if !self.fields.is_empty() {
            self.fields.push(' ');
        }
        let _ = write!(self.fields, "{name}={value}");
    }

    fn finish(self) -> String {
        match (self.message, self.fields.is_empty()) {
            (Some(msg), true) => msg,
            (Some(msg), false) => format!("{msg} | {}", self.fields),
            (None, false) => self.fields,
            (None, true) => String::new(),
        }
    }
}

impl Visit for EventMessageVisitor {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.push_field(field.name(), value.to_string());
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.push_field(field.name(), format!("{value:?}"));
    }
}

pub(super) struct FileLogLayer {
    pub(super) writer: Arc<LogWriterHandle>,
}

impl<S: Subscriber> Layer<S> for FileLogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        let level = match *meta.level() {
            Level::ERROR => "ERROR",
            Level::WARN => "WARN",
            Level::INFO => "INFO",
            Level::DEBUG => "DEBUG",
            Level::TRACE => "TRACE",
        };
        let mut visitor = EventMessageVisitor::new();
        event.record(&mut visitor);
        let message = visitor.finish();
        self.writer
            .try_log(level, meta.target().to_string(), message);
    }
}
