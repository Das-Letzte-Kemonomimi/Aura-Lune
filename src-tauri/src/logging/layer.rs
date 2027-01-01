//! The `tracing` layer that hands events to the writer without blocking.

use super::*;

#[derive(Default)]
struct EventMessageVisitor {
    message: String,
    fields: String,
}

impl EventMessageVisitor {
    fn finish(self) -> String {
        match (self.message.is_empty(), self.fields.is_empty()) {
            (false, false) => format!("{} | {}", self.message, self.fields),
            (true, _) => self.fields,
            (false, true) => self.message,
        }
    }
}

impl Visit for EventMessageVisitor {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.record_debug(field, &format_args!("{value}"));
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            self.message = format!("{value:?}");
            return;
        }
        if !self.fields.is_empty() {
            self.fields.push(' ');
        }
        let _ = write!(self.fields, "{}={value:?}", field.name());
    }
}

pub(super) struct FileLogLayer {
    pub(super) writer: Arc<LogWriterHandle>,
}

impl<S: Subscriber> Layer<S> for FileLogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        let mut visitor = EventMessageVisitor::default();
        event.record(&mut visitor);
        self.writer.try_log(
            meta.level().as_str(),
            meta.target().to_string(),
            visitor.finish(),
        );
    }
}
