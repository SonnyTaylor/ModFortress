//! Minimal Valve KeyValues (VDF) parser, enough for `libraryfolders.vdf`.
//!
//! Supports nested objects, quoted strings, `//` comments and unquoted tokens.

#[derive(Debug, Clone, PartialEq)]
pub enum Vdf {
    Object(Vec<(String, Vdf)>),
    String(String),
}

impl Vdf {
    #[cfg(test)]
    pub fn get(&self, key: &str) -> Option<&Vdf> {
        match self {
            Vdf::Object(pairs) => pairs
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(key))
                .map(|(_, v)| v),
            Vdf::String(_) => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Vdf::String(s) => Some(s),
            Vdf::Object(_) => None,
        }
    }

    #[cfg(test)]
    pub fn as_object(&self) -> Option<&[(String, Vdf)]> {
        match self {
            Vdf::Object(pairs) => Some(pairs),
            Vdf::String(_) => None,
        }
    }
}

pub fn parse(text: &str) -> Result<Vdf, String> {
    let mut parser = Parser {
        bytes: text.as_bytes(),
        pos: 0,
    };
    parser.parse_document()
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl Parser<'_> {
    fn parse_document(&mut self) -> Result<Vdf, String> {
        let mut pairs = Vec::new();
        loop {
            self.skip_ws();
            if self.pos >= self.bytes.len() {
                break;
            }
            if self.peek() == Some(b'}') {
                return Err("unexpected '}' at top level".to_string());
            }
            let key = self.read_token()?;
            self.skip_ws();
            let value = self.read_value()?;
            pairs.push((key, value));
        }
        Ok(Vdf::Object(pairs))
    }

    fn read_value(&mut self) -> Result<Vdf, String> {
        self.skip_ws();
        match self.peek() {
            Some(b'{') => {
                self.pos += 1;
                let mut pairs = Vec::new();
                loop {
                    self.skip_ws();
                    match self.peek() {
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(Vdf::Object(pairs));
                        }
                        None => return Err("unterminated object".to_string()),
                        _ => {}
                    }
                    let key = self.read_token()?;
                    self.skip_ws();
                    let value = self.read_value()?;
                    pairs.push((key, value));
                }
            }
            _ => Ok(Vdf::String(self.read_token()?)),
        }
    }

    fn read_token(&mut self) -> Result<String, String> {
        self.skip_ws();
        match self.peek() {
            Some(b'"') => {
                self.pos += 1;
                let start = self.pos;
                while let Some(b) = self.peek() {
                    if b == b'"' {
                        let token = String::from_utf8_lossy(&self.bytes[start..self.pos]).into_owned();
                        self.pos += 1;
                        return Ok(token);
                    }
                    self.pos += 1;
                }
                Err("unterminated quoted string".to_string())
            }
            Some(b'{') | Some(b'}') => Err("expected a token, found a brace".to_string()),
            Some(_) => {
                let start = self.pos;
                while let Some(b) = self.peek() {
                    if b.is_ascii_whitespace() || b == b'{' || b == b'}' {
                        break;
                    }
                    self.pos += 1;
                }
                Ok(String::from_utf8_lossy(&self.bytes[start..self.pos]).into_owned())
            }
            None => Err("unexpected end of input".to_string()),
        }
    }

    fn skip_ws(&mut self) {
        loop {
            while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
                self.pos += 1;
            }
            if self.pos + 1 < self.bytes.len()
                && self.bytes[self.pos] == b'/'
                && self.bytes[self.pos + 1] == b'/'
            {
                while self.pos < self.bytes.len() && self.bytes[self.pos] != b'\n' {
                    self.pos += 1;
                }
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }
}

/// Collect every `path` value inside the parsed tree (libraryfolders.vdf shape).
pub fn collect_paths(value: &Vdf, out: &mut Vec<String>) {
    if let Vdf::Object(pairs) = value {
        for (key, child) in pairs {
            if key.eq_ignore_ascii_case("path") {
                if let Some(path) = child.as_str() {
                    out.push(path.replace('\\', "/"));
                }
            }
            collect_paths(child, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

	const SAMPLE: &str = r#"
"libraryfolders"
{
	"0"
	{
		"path"		"C:\Program Files (x86)\Steam"
		"label"		""
		"contentid"		"12345"
		"apps"
		{
			"440"		"12345678"
		}
	}
	"1"
	{
		"path"		"D:/SteamLibrary"
		"apps" { }
	}
}
"#;

    #[test]
    fn parses_libraryfolders() {
        let root = parse(SAMPLE).expect("parse");
        let folders = root.get("libraryfolders").expect("node");
        assert_eq!(folders.as_object().unwrap().len(), 2);
        let first = folders.get("0").expect("0");
        assert_eq!(first.get("path").and_then(Vdf::as_str), Some("C:\\Program Files (x86)\\Steam"));
        assert_eq!(first.get("contentid").and_then(Vdf::as_str), Some("12345"));
        assert_eq!(first.get("apps").and_then(|a| a.get("440")).and_then(Vdf::as_str), Some("12345678"));

        let mut paths = Vec::new();
        collect_paths(&root, &mut paths);
        assert_eq!(paths, vec!["C:/Program Files (x86)/Steam", "D:/SteamLibrary"]);
    }

    #[test]
    fn rejects_unclosed_object() {
        assert!(parse("\"a\" { \"b\" \"c\"").is_err());
    }

    #[test]
    fn handles_comments_and_unquoted() {
        let parsed = parse("// comment\nkey value\n").unwrap();
        assert_eq!(parsed.get("key").and_then(Vdf::as_str), Some("value"));
    }
}
