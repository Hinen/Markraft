use encoding_rs::EUC_KR;
use serde::{Deserialize, Serialize};

const UNSUPPORTED_ENCODING: &str =
    "지원하지 않거나 손상된 인코딩입니다. UTF 또는 CP949/EUC-KR 파일을 열 수 있습니다.";
pub const CP949_UNMAPPABLE: &str =
    "CP949로 저장할 수 없는 문자가 있습니다. UTF-8로 저장하면 모든 문자를 유지할 수 있습니다.";
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub enum Encoding {
    #[serde(rename = "UTF-8")]
    Utf8,
    #[serde(rename = "UTF-8 BOM")]
    Utf8Bom,
    #[serde(rename = "UTF-16 LE")]
    Utf16Le,
    #[serde(rename = "UTF-16 BE")]
    Utf16Be,
    #[serde(rename = "CP949")]
    Cp949,
}
pub fn decode(bytes: &[u8]) -> Result<(String, Encoding), String> {
    let (data, mut encoding) = if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        (&bytes[3..], Encoding::Utf8Bom)
    } else if bytes.starts_with(&[0xff, 0xfe]) {
        (&bytes[2..], Encoding::Utf16Le)
    } else if bytes.starts_with(&[0xfe, 0xff]) {
        (&bytes[2..], Encoding::Utf16Be)
    } else {
        (bytes, Encoding::Utf8)
    };
    let text = match encoding {
        Encoding::Utf8 => match std::str::from_utf8(data) {
            Ok(text) => text.to_owned(),
            Err(_) => {
                // EUC-KR is a subset of CP949. Only accept a lossless decode;
                // malformed bytes must never turn into replacement characters.
                let text = EUC_KR
                    .decode_without_bom_handling_and_without_replacement(data)
                    .ok_or(UNSUPPORTED_ENCODING)?;
                encoding = Encoding::Cp949;
                text.into_owned()
            }
        },
        Encoding::Utf8Bom => std::str::from_utf8(data)
            .map_err(|_| UNSUPPORTED_ENCODING)?
            .to_owned(),
        Encoding::Utf16Le | Encoding::Utf16Be => {
            if data.len() % 2 != 0 {
                return Err("잘못된 UTF-16 파일입니다.".into());
            }
            let words: Vec<u16> = data
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| {
                    if encoding == Encoding::Utf16Le {
                        u16::from_le_bytes([b[0], b[1]])
                    } else {
                        u16::from_be_bytes([b[0], b[1]])
                    }
                })
                .collect();
            String::from_utf16(&words).map_err(|_| "잘못된 UTF-16 문자열입니다.")?
        }
        Encoding::Cp949 => unreachable!("CP949 is detected only after UTF-8 fails"),
    };
    if text.contains('\0') {
        return Err("바이너리 파일은 열 수 없습니다.".into());
    }
    Ok((text, encoding))
}
pub fn encode(text: &str, encoding: Encoding) -> Result<Vec<u8>, String> {
    Ok(match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => [vec![0xef, 0xbb, 0xbf], text.as_bytes().to_vec()].concat(),
        Encoding::Utf16Le | Encoding::Utf16Be => {
            let mut bytes = if encoding == Encoding::Utf16Le {
                vec![0xff, 0xfe]
            } else {
                vec![0xfe, 0xff]
            };
            for word in text.encode_utf16() {
                bytes.extend(if encoding == Encoding::Utf16Le {
                    word.to_le_bytes()
                } else {
                    word.to_be_bytes()
                });
            }
            bytes
        }
        Encoding::Cp949 => {
            let (bytes, _, had_errors) = EUC_KR.encode(text);
            if had_errors {
                return Err(CP949_UNMAPPABLE.into());
            }
            bytes.into_owned()
        }
    })
}
pub fn line_ending(text: &str) -> &'static str {
    if text.contains("\r\n") {
        "CRLF"
    } else {
        "LF"
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_encodings_round_trip() {
        for e in [
            Encoding::Utf8,
            Encoding::Utf8Bom,
            Encoding::Utf16Le,
            Encoding::Utf16Be,
        ] {
            let text = "한글 🦀\r\nhello\n";
            assert_eq!(decode(&encode(text, e).unwrap()).unwrap(), (text.into(), e));
        }
    }
    #[test]
    fn reads_euc_kr_and_cp949_extension_bytes() {
        // Independent fixtures: EUC-KR "한글" and CP949-only "힣".
        for (bytes, text) in [(&b"\xc7\xd1\xb1\xdb"[..], "한글"), (&b"\xc6\x52"[..], "힣")] {
            assert_eq!(decode(bytes).unwrap(), (text.into(), Encoding::Cp949));
            assert_eq!(encode(text, Encoding::Cp949).unwrap(), bytes);
        }
        assert_eq!(decode(b"plain ASCII").unwrap().1, Encoding::Utf8);
        assert_eq!(decode("한글".as_bytes()).unwrap().1, Encoding::Utf8);
    }
    #[test]
    fn rejects_malformed_korean_and_utf8_bom_without_fallback() {
        for bytes in [&b"\xc7"[..], &b"\xc7\xff"[..], &b"\xef\xbb\xbf\xc7\xd1"[..]] {
            assert!(decode(bytes).is_err());
        }
        assert!(decode(b"\xc7\xd1\0").is_err());
        assert_eq!(
            encode("한글 🦀", Encoding::Cp949).unwrap_err(),
            CP949_UNMAPPABLE
        );
    }
    #[test]
    fn rejects_invalid_and_binary() {
        assert!(decode(&[0xff]).is_err());
        assert!(decode(&[0xff, 0xfe, 1]).is_err());
        assert!(decode(b"a\0b").is_err());
    }
    #[test]
    fn endings() {
        assert_eq!(line_ending("a\r\nb"), "CRLF");
        assert_eq!(line_ending("a\nb"), "LF");
    }
}
