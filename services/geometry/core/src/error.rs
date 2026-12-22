use std::fmt;

/// What can go wrong, as the caller sees it. The message is for an
/// administrator: it never holds an address, a path or file content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub code: Code,
    pub message: String,
}

pub type Outcome<T> = Result<T, Failure>;

macro_rules! codes {
    ($($name:ident = $text:literal, $status:literal;)*) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum Code { $($name),* }

        impl Code {
            pub fn as_str(self) -> &'static str {
                match self { $(Code::$name => $text),* }
            }

            pub fn status(self) -> u16 {
                match self { $(Code::$name => $status),* }
            }

            pub fn parse(text: &str) -> Option<Code> {
                match text { $($text => Some(Code::$name),)* _ => None }
            }
        }
    };
}

codes! {
    BadRequest = "bad_request", 400;
    HostNotAllowed = "host_not_allowed", 400;
    Unauthorized = "unauthorized", 401;
    FileTooLarge = "file_too_large", 413;
    TooManyParts = "too_many_parts", 413;
    TooManyTriangles = "too_many_triangles", 413;
    MemoryLimit = "memory_limit", 413;
    OutputTooLarge = "output_too_large", 413;
    UnknownFormat = "unknown_format", 415;
    Unreadable = "unreadable", 422;
    Empty = "empty", 422;
    Crashed = "crashed", 422;
    SourceUnavailable = "source_unavailable", 422;
    Busy = "busy", 429;
    Internal = "internal", 500;
    TimeLimit = "time_limit", 504;
}

impl Failure {
    pub fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn unreadable(message: impl Into<String>) -> Self {
        Self::new(Code::Unreadable, message)
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(Code::BadRequest, message)
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code.as_str(), self.message)
    }
}

impl std::error::Error for Failure {}
