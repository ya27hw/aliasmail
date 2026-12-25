use lettre::message::header::ContentType;
use lettre::address::{Address, Envelope};
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{Message, SmtpTransport, Transport};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug)]
pub struct SmtpSendConfig {
    pub host: String,
    pub port: u16,
    pub tls: String,
    pub username: String,
}

pub fn test_smtp(
    host: &str,
    port: u16,
    tls_mode: &str,
    username: &str,
    password: &str,
) -> Result<String, String> {
    let mut builder = match tls_mode {
        "ssl" => SmtpTransport::relay(host)
            .map_err(|e| e.to_string())?
            .port(port)
            .tls(Tls::Wrapper(
                TlsParameters::builder(host.to_string())
                    .build()
                    .map_err(|e| e.to_string())?,
            )),
        "starttls" => SmtpTransport::relay(host)
            .map_err(|e| e.to_string())?
            .port(port)
            .tls(Tls::Required(
                TlsParameters::builder(host.to_string())
                    .build()
                    .map_err(|e| e.to_string())?,
            )),
        "none" => SmtpTransport::builder_dangerous(host)
            .port(port)
            .tls(Tls::None),
        _ => return Err("Invalid tls_mode (expected starttls, ssl, or none)".to_string()),
    };

    if !username.is_empty() && !password.is_empty() {
        builder = builder.credentials(Credentials::new(username.to_string(), password.to_string()));
    }

    let transport = builder
        .timeout(Some(Duration::from_secs(15)))
        .build();

    let connected = transport
        .test_connection()
        .map_err(|e| format!("SMTP connection test failed: {}", e))?;

    if !connected { return Err("The sending server did not confirm the connection.".into()); }
    Ok("Connected to the sending server.".to_string())
}

// `bytes` random bytes as lower-case hex. A computer without a random device
// falls back to a hash of the time, the process and a counter, which is unique enough for an ID that is not a secret.
fn random_hex(bytes: usize) -> String {
    let mut random = vec![0u8; bytes.min(32)];
    let filled = std::fs::File::open("/dev/urandom").and_then(|mut device| device.read_exact(&mut random)).is_ok();
    if !filled {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let seed = format!(
            "{:?}-{}-{}",
            SystemTime::now().duration_since(UNIX_EPOCH),
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        random = Sha256::digest(seed.as_bytes())[..random.len()].to_vec();
    }
    random.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A new Message-ID for a message sent from `from_email`: `<random@domain>`, with the domain of the sending address. The
/// mail server would add one if there were none, but then the app would not know it, and a reply could not be tied to
/// the message it answers. Only letters, digits, dots and hyphens are kept in the domain, so no address can break the
/// header. An address with no usable domain gets "localhost".
pub fn new_message_id(from_email: &str) -> String {
    let domain: String = from_email
        .rsplit_once('@')
        .map_or("", |(_, domain)| domain)
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
        .collect();
    let domain = if domain.is_empty() { "localhost" } else { domain.as_str() };
    format!("<{}@{}>", random_hex(16), domain)
}

/// One person a message is sent to. The address is the one the mail is delivered to, which for SimpleLogin is a reverse
/// alias. The name is the one the header shows, and it may be empty.
pub struct Addressee<'a> {
    pub name: &'a str,
    pub address: &'a str,
}

fn mailbox_of(person: &Addressee) -> Result<Mailbox, String> {
    let address: Address = person.address.parse().map_err(|e| format!("Invalid recipient address: {:?}", e))?;
    let name = (!person.name.is_empty()).then(|| person.name.to_string());
    Ok(Mailbox::new(name, address))
}

/// Builds the message to send. Without HTML it is plain text. With HTML it is a multipart/alternative message with the
/// plain text first and the HTML second, so a reader that cannot show HTML still has the text. The Message-ID is set
/// here, so the one that is stored for the send is the one in the header. Bcc people are not named here.
#[allow(clippy::too_many_arguments)]
pub fn build_message(
    from_email: &str,
    from_name: &str,
    to: &[Addressee],
    cc: &[Addressee],
    subject: &str,
    body: &str,
    body_html: &str,
    message_id: &str,
) -> Result<Message, String> {
    let from_header = if from_name.is_empty() {
        from_email.parse().map_err(|e| format!("Invalid from address: {:?}", e))?
    } else {
        format!("{} <{}>", from_name, from_email)
            .parse()
            .map_err(|e| format!("Invalid from header: {:?}", e))?
    };

    let mut builder = Message::builder()
        .from(from_header)
        .subject(subject)
        .message_id(Some(message_id.to_string()));
    for person in to {
        builder = builder.to(mailbox_of(person)?);
    }
    for person in cc {
        builder = builder.cc(mailbox_of(person)?);
    }
    let message = if body_html.trim().is_empty() {
        builder.header(ContentType::TEXT_PLAIN).body(body.to_string())
    } else {
        builder.multipart(MultiPart::alternative_plain_html(body.to_string(), body_html.to_string()))
    };
    message.map_err(|e| format!("Failed to build message: {}", e))
}

/// Hands a message to the SMTP server, with the envelope it is given. The envelope names every recipient, Bcc included.
fn deliver(config: &SmtpSendConfig, password: &str, envelope: &Envelope, raw: &[u8]) -> Result<(), String> {
    let mut builder = match config.tls.as_str() {
        "ssl" => SmtpTransport::relay(&config.host)
            .map_err(|e| e.to_string())?
            .port(config.port)
            .tls(Tls::Wrapper(
                TlsParameters::builder(config.host.clone())
                    .build()
                    .map_err(|e| e.to_string())?,
            )),
        "starttls" => SmtpTransport::relay(&config.host)
            .map_err(|e| e.to_string())?
            .port(config.port)
            .tls(Tls::Required(
                TlsParameters::builder(config.host.clone())
                    .build()
                    .map_err(|e| e.to_string())?,
            )),
        "none" => SmtpTransport::builder_dangerous(&config.host)
            .port(config.port)
            .tls(Tls::None),
        _ => return Err("Invalid tls mode".to_string()),
    };

    if !config.username.is_empty() && !password.is_empty() {
        builder = builder.credentials(Credentials::new(config.username.clone(), password.to_string()));
    }

    let transport = builder
        .timeout(Some(Duration::from_secs(20)))
        .build();

    transport
        .send_raw(envelope, raw)
        .map_err(|e| format!("Failed to deliver email: {}", e))?;
    Ok(())
}

// The envelope the server gets: the sender, then every recipient. A Bcc person is in it and in no header.
fn envelope_for(from_email: &str, people: &[&Addressee]) -> Result<Envelope, String> {
    let from: Address = from_email.parse().map_err(|e| format!("Invalid from address: {:?}", e))?;
    let mut to = Vec::new();
    for person in people {
        to.push(person.address.parse::<Address>().map_err(|e| format!("Invalid recipient address: {:?}", e))?);
    }
    Envelope::new(Some(from), to).map_err(|e| format!("Failed to build the envelope: {}", e))
}

/// Builds and sends one message, and returns the Message-ID it went out with. `body_html` may be empty. The To, Cc and
/// Bcc people all receive it. Only the To and Cc people are named in the message.
#[allow(clippy::too_many_arguments)]
pub fn send_message(
    config: &SmtpSendConfig,
    password: &str,
    from_email: &str,
    from_name: &str,
    to: &[Addressee],
    cc: &[Addressee],
    bcc: &[Addressee],
    subject: &str,
    body: &str,
    body_html: &str,
) -> Result<String, String> {
    let message_id = new_message_id(from_email);
    let email = build_message(from_email, from_name, to, cc, subject, body, body_html, &message_id)?;
    let everyone: Vec<&Addressee> = to.iter().chain(cc).chain(bcc).collect();
    let envelope = envelope_for(from_email, &everyone)?;
    deliver(config, password, &envelope, &email.formatted())?;
    Ok(message_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::fake_smtp;

    fn addressee(address: &str) -> Addressee<'_> {
        Addressee { name: "", address }
    }

    fn built(body_html: &str) -> Message {
        build_message("me@example.org", "Me", &[addressee("rev-abc@sl.example")], &[], "Hello", "Plain version", body_html, "<fixed-id@example.org>").unwrap()
    }

    fn text_of(message: &Message) -> String {
        String::from_utf8(message.formatted()).unwrap()
    }

    #[test]
    fn a_message_without_html_is_plain_text() {
        let raw = text_of(&built(""));
        assert!(raw.contains("Content-Type: text/plain"), "got: {raw}");
        assert!(!raw.contains("multipart/alternative"));
        assert!(!raw.contains("text/html"));
        assert!(raw.contains("Plain version"));
    }

    #[test]
    fn html_that_is_only_spaces_counts_as_none() {
        let raw = text_of(&built("  \n "));
        assert!(!raw.contains("multipart/alternative"));
    }

    #[test]
    fn a_message_with_html_has_a_text_part_and_then_an_html_part() {
        let message = built("<p><b>Bold</b> version</p>");
        let raw = text_of(&message);
        assert!(raw.contains("Content-Type: multipart/alternative"), "got: {raw}");
        let text_at = raw.find("Content-Type: text/plain").expect("a text part");
        let html_at = raw.find("Content-Type: text/html").expect("an HTML part");
        assert!(text_at < html_at, "the text comes first, so a reader that cannot show HTML still has it");
        // Read it back the way a mail client would.
        let bytes = message.formatted();
        let parsed = mail_parser::MessageParser::default().parse(&bytes).expect("a message");
        assert_eq!(parsed.body_text(0).unwrap().trim(), "Plain version");
        assert!(parsed.body_html(0).unwrap().contains("<b>Bold</b> version"));
        assert_eq!(parsed.text_body_count(), 1);
        assert_eq!(parsed.html_body_count(), 1);
    }

    #[test]
    fn text_and_html_in_other_scripts_survive() {
        let message = build_message(
            "me@example.org",
            "",
            &[addressee("rev-abc@sl.example")],
            &[],
            "Café ☕",
            "Texte: café ☕ مرحبا",
            "<p>HTML: café ☕ مرحبا</p>",
            "<fixed-id@example.org>",
        )
        .unwrap();
        let bytes = message.formatted();
        let parsed = mail_parser::MessageParser::default().parse(&bytes).expect("a message");
        assert_eq!(parsed.subject().unwrap(), "Café ☕");
        assert_eq!(parsed.body_text(0).unwrap().trim(), "Texte: café ☕ مرحبا");
        assert!(parsed.body_html(0).unwrap().contains("HTML: café ☕ مرحبا"));
    }

    #[test]
    fn the_message_carries_the_id_it_was_built_with() {
        let raw = text_of(&built(""));
        assert!(raw.contains("Message-ID: <fixed-id@example.org>"), "got: {raw}");
        assert!(raw.contains("To: rev-abc@sl.example"));
        assert!(raw.contains("Subject: Hello"));
        assert!(raw.contains("From: Me <me@example.org>"));
    }

    #[test]
    fn a_bad_address_is_refused_before_anything_is_sent() {
        assert!(build_message("not an address", "", &[addressee("rev@sl.example")], &[], "x", "y", "", "<i@e.org>").is_err());
        assert!(build_message("me@example.org", "", &[addressee("no-at-sign")], &[], "x", "y", "", "<i@e.org>").is_err());
    }

    #[test]
    fn a_new_message_id_is_unique_and_uses_the_domain_of_the_sending_address() {
        let first = new_message_id("me@example.org");
        let second = new_message_id("me@example.org");
        assert_ne!(first, second);
        assert!(first.starts_with('<') && first.ends_with("@example.org>"), "got: {first}");
        let random = &first[1..first.len() - "@example.org>".len()];
        assert!(random.len() >= 32 && random.chars().all(|c| c.is_ascii_hexdigit()), "got: {random}");
    }

    #[test]
    fn a_message_id_falls_back_to_localhost_when_the_address_has_no_usable_domain() {
        assert!(new_message_id("nobody").ends_with("@localhost>"));
        assert!(new_message_id("me@>>>").ends_with("@localhost>"));
        // A domain cannot carry characters that would break the header.
        let id = new_message_id("me@exa mple.org>\r\nBcc: x@example.net");
        assert!(!id.contains('\r') && !id.contains('\n') && !id.contains(' '), "got: {id:?}");
    }

    #[test]
    fn send_message_hands_the_html_message_to_the_server_and_returns_its_id() {
        let smtp = fake_smtp();
        let config = SmtpSendConfig {
            host: "127.0.0.1".to_string(),
            port: smtp.port,
            tls: "none".to_string(),
            username: String::new(),
        };
        let id = send_message(
            &config,
            "",
            "me@example.org",
            "Me",
            &[addressee("rev-abc@sl.example")],
            &[],
            &[],
            "Hello",
            "Plain version",
            "<p><b>Bold</b> version</p>",
        )
        .unwrap();
        let delivery = smtp.received.recv_timeout(Duration::from_secs(5)).expect("the server got a message");
        assert_eq!(delivery.mail_from, "me@example.org");
        assert_eq!(delivery.rcpt_to, vec!["rev-abc@sl.example".to_string()]);
        assert!(delivery.data.contains("multipart/alternative"), "got: {}", delivery.data);
        assert!(delivery.data.contains("<b>Bold</b> version"));
        // The ID that is returned, and stored for the send, is the one in the header the server received.
        assert!(delivery.data.contains(&format!("Message-ID: {id}")), "id {id} in: {}", delivery.data);
    }

    #[test]
    fn a_cc_person_is_named_and_a_bcc_person_is_only_in_the_envelope() {
        let smtp = fake_smtp();
        let config = SmtpSendConfig {
            host: "127.0.0.1".to_string(),
            port: smtp.port,
            tls: "none".to_string(),
            username: String::new(),
        };
        let cc = [Addressee { name: "Dad", address: "cc-rev@sl.example" }];
        let bcc = [addressee("bcc-rev@sl.example")];
        send_message(&config, "", "me@example.org", "Me", &[addressee("to-rev@sl.example")], &cc, &bcc, "Hello", "Plain", "").unwrap();
        let delivery = smtp.received.recv_timeout(Duration::from_secs(5)).expect("the server got a message");
        assert_eq!(delivery.rcpt_to, ["to-rev@sl.example", "cc-rev@sl.example", "bcc-rev@sl.example"]);
        assert!(delivery.data.contains("Cc: Dad <cc-rev@sl.example>"), "got: {}", delivery.data);
        assert!(!delivery.data.contains("Bcc:"), "got: {}", delivery.data);
        assert!(!delivery.data.contains("bcc-rev"), "the Bcc address must not appear in the message: {}", delivery.data);
    }

    #[test]
    fn send_message_reports_a_server_that_cannot_be_reached() {
        let config = SmtpSendConfig {
            host: "127.0.0.1".to_string(),
            // Port 1 is not served on a normal computer, so the connection is refused.
            port: 1,
            tls: "none".to_string(),
            username: String::new(),
        };
        let error = send_message(&config, "", "me@example.org", "", &[addressee("rev@sl.example")], &[], &[], "x", "y", "").unwrap_err();
        assert!(error.starts_with("Failed to deliver email"), "got: {error}");
    }
}
