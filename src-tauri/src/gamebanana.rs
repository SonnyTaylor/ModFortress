//! GameBanana API client: rate limiting, retries, URL building.

use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use reqwest::Client;
use serde_json::Value;

use crate::error::AppError;
use crate::util;

pub const API_BASE: &str = "https://gamebanana.com/apiv11";
pub const TF2_GAME_ID: i64 = 297;
pub const BROWSE_PER_PAGE: u32 = 50;
pub const SEARCH_PER_PAGE: u32 = 15;

/// Client-side budget: 10 req/s with a burst of 20, matching Grimoire's numbers.
const RATE_PER_SECOND: f64 = 10.0;
const BURST: f64 = 20.0;

pub fn model_for(section: &str) -> Result<&'static str, AppError> {
    match section {
        "Mod" => Ok("Mod"),
        "Sound" => Ok("Sound"),
        "Spray" => Ok("Spray"),
        "Script" => Ok("Script"),
        other => Err(AppError::InvalidInput(format!(
            "unsupported GameBanana section: {other}"
        ))),
    }
}

/// Category model used by `/Util/{model}/NestedStructure`.
pub fn category_model_for(section: &str) -> Result<&'static str, AppError> {
    match section {
        "Mod" => Ok("ModCategory"),
        "Sound" => Ok("SoundCategory"),
        "Spray" => Ok("SprayCategory"),
        "Script" => Ok("ScriptCategory"),
        other => Err(AppError::InvalidInput(format!(
            "unsupported GameBanana section: {other}"
        ))),
    }
}

fn with_query(base: &str, params: &[(&str, String)]) -> String {
    let mut url = String::from(base);
    let mut separator = '?';
    for (key, value) in params {
        url.push(separator);
        separator = '&';
        url.push_str(key);
        url.push('=');
        url.push_str(&util::encode_component(value));
    }
    url
}

pub fn browse_url(
    section: &str,
    page: u32,
    sort: &str,
    category_id: Option<i64>,
) -> Result<String, AppError> {
    let model = model_for(section)?;
    let mut params: Vec<(&str, String)> = vec![
        ("_aFilters[Generic_Game]", TF2_GAME_ID.to_string()),
        ("_nPage", page.to_string()),
        ("_nPerpage", BROWSE_PER_PAGE.to_string()),
        ("_sSort", sort.to_string()),
    ];
    if let Some(category) = category_id {
        params.push(("_aFilters[Generic_Category]", category.to_string()));
    }
    Ok(with_query(&format!("{API_BASE}/{model}/Index"), &params))
}

pub fn search_url(query: &str, section: Option<&str>, page: u32) -> Result<String, AppError> {
    let mut params: Vec<(&str, String)> = vec![
        ("_sSearchString", query.to_string()),
        ("_idGameRow", TF2_GAME_ID.to_string()),
        ("_nPage", page.to_string()),
        ("_nPerpage", SEARCH_PER_PAGE.to_string()),
    ];
    if let Some(section) = section {
        params.push(("_sModelName", model_for(section)?.to_string()));
    }
    Ok(with_query(&format!("{API_BASE}/Util/Search/Results"), &params))
}

/// Properties accepted by `/{model}/{id}?_csvProperties=...`. The API rejects the
/// whole request with `UNKNOWN_PROPERTY` when one name is not valid for that
/// section, so the list is split: sound/spray/script submissions have no
/// version, archived files or `_bHasFiles` fields.
fn detail_properties(section: &str) -> Result<&'static str, AppError> {
    const COMMON: &str = "_idRow,_sName,_sProfileUrl,_sText,_aFiles,_aCategory,_aSuperCategory,_aRootCategory,_bIsNsfw,_nDownloadCount,_nLikeCount,_tsDateAdded,_tsDateUpdated,_aPreviewMedia,_aSubmitter,_aRequirements,_bIsObsolete";
    let model = model_for(section)?;
    Ok(match model {
        "Mod" => {
            "_idRow,_sName,_sProfileUrl,_sText,_aFiles,_aCategory,_aSuperCategory,_aRootCategory,_sVersion,_bIsNsfw,_nDownloadCount,_nLikeCount,_tsDateAdded,_tsDateUpdated,_aPreviewMedia,_aSubmitter,_aRequirements,_bIsObsolete"
        }
        _ => COMMON,
    })
}

pub fn detail_url(section: &str, id: i64) -> Result<String, AppError> {
    let model = model_for(section)?;
    Ok(with_query(
        &format!("{API_BASE}/{model}/{id}"),
        &[("_csvProperties", detail_properties(section)?.to_string())],
    ))
}

pub fn category_tree_url(section: &str) -> Result<String, AppError> {
    let model = category_model_for(section)?;
    Ok(with_query(
        &format!("{API_BASE}/Util/{model}/NestedStructure"),
        &[("_idGameRow", TF2_GAME_ID.to_string())],
    ))
}

pub struct GameBanana {
    client: RwLock<Client>,
    limiter: RateLimiter,
    proxy: RwLock<Option<String>>,
}

impl GameBanana {
    pub fn new(proxy: Option<String>) -> Result<Self, AppError> {
        let client = Self::build_client(proxy.as_deref())?;
        Ok(Self {
            client: RwLock::new(client),
            limiter: RateLimiter::new(RATE_PER_SECOND, BURST),
            proxy: RwLock::new(proxy),
        })
    }

    fn build_client(proxy: Option<&str>) -> Result<Client, AppError> {
        let mut builder = Client::builder()
            .user_agent(format!(
                "ModFortress/{} (+https://github.com/modfortress/modfortress)",
                env!("CARGO_PKG_VERSION")
            ))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(40))
            .gzip(true);

        if let Some(proxy_url) = proxy {
            let proxy = reqwest::Proxy::all(proxy_url)
                .map_err(|err| AppError::InvalidInput(format!("invalid proxy URL: {err}")))?;
            builder = builder.proxy(proxy);
        }

        builder
            .build()
            .map_err(|err| AppError::Network(err.to_string()))
    }

    pub fn set_proxy(&self, proxy: Option<String>) -> Result<(), AppError> {
        let client = Self::build_client(proxy.as_deref())?;
        *self.client.write().unwrap() = client;
        *self.proxy.write().unwrap() = proxy;
        Ok(())
    }

    pub fn proxy(&self) -> Option<String> {
        self.proxy.read().unwrap().clone()
    }

    /// GET a GameBanana endpoint and parse the JSON body, retrying on
    /// 429/5xx and defending against the API's empty-body quirk.
    /// GET a GameBanana endpoint and parse the JSON body.
    pub async fn get_json(&self, url: &str) -> Result<Value, AppError> {
        self.get_json_labeled(url, "GameBanana").await
    }

    /// Same request pipeline for other JSON APIs (GitHub, for the mastercomfig
    /// source). `label` only affects error text so failures name the right service.
    pub async fn get_json_labeled(&self, url: &str, label: &str) -> Result<Value, AppError> {
        const MAX_ATTEMPTS: u32 = 4;

        for attempt in 1..=MAX_ATTEMPTS {
            self.limiter.acquire().await;

            let client = self.client.read().unwrap().clone();
            let response = match client.get(url).send().await {
                Ok(response) => response,
                Err(err) => {
                    if attempt == MAX_ATTEMPTS {
                        return Err(AppError::Network(err.to_string()));
                    }
                    tokio::time::sleep(backoff(attempt)).await;
                    continue;
                }
            };

            let status = response.status();
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|text| text.parse::<u64>().ok())
                .map(Duration::from_secs);

            if status.as_u16() == 429 || status.is_server_error() {
                if attempt == MAX_ATTEMPTS {
                    return Err(AppError::Network(format!(
                        "{label} returned HTTP {status} after {MAX_ATTEMPTS} attempts"
                    )));
                }
                tokio::time::sleep(retry_after.unwrap_or_else(|| backoff(attempt))).await;
                continue;
            }

            let bytes = response
                .bytes()
                .await
                .map_err(|err| AppError::Network(err.to_string()))?;

            if bytes.is_empty() {
                // Documented API quirk: errors sometimes arrive as 0-byte bodies.
                if attempt == MAX_ATTEMPTS {
                    return Err(AppError::EmptyResponse);
                }
                tokio::time::sleep(backoff(attempt)).await;
                continue;
            }

            let value: Value = serde_json::from_slice(&bytes).map_err(|err| {
                AppError::Other(format!(
                    "{label} returned an unparsable response (HTTP {status}): {err}"
                ))
            })?;

            // The API reports many failures as a 200 body carrying `_sErrorCode`.
            if let Some(code) = value.get("_sErrorCode").and_then(Value::as_str) {
                return Err(AppError::GameBanana {
                    code: code.to_string(),
                    detail: describe_error(&value),
                });
            }

            if status.is_client_error() {
                return Err(AppError::GameBanana {
                    code: "HTTP_ERROR".to_string(),
                    detail: format!("HTTP {status}"),
                });
            }

            return Ok(value);
        }

        Err(AppError::EmptyResponse)
    }
    /// GET a raw resource (downloads). Shares the user agent, proxy and
    /// rate budget with API calls, but does not attempt JSON parsing.
    pub async fn get_response(&self, url: &str) -> Result<reqwest::Response, AppError> {
        self.limiter.acquire().await;
        let client = self.client.read().unwrap().clone();
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|err| AppError::Network(err.to_string()))?;

        if !response.status().is_success() {
            return Err(AppError::Network(format!(
                "download failed with HTTP {}",
                response.status()
            )));
        }
        Ok(response)
    }
}

fn backoff(attempt: u32) -> Duration {
    Duration::from_millis(400u64.saturating_mul(1u64 << attempt.min(4)))
}

fn describe_error(value: &Value) -> String {
    if let Some(data) = value.get("_aErrorData") {
        if let Some(object) = data.as_object() {
            let mut parts = Vec::new();
            for (field, info) in object {
                let message = info
                    .get("_sErrorMessage")
                    .or_else(|| info.get("_sErrorCode"))
                    .and_then(Value::as_str)
                    .unwrap_or("invalid value");
                parts.push(format!("{field}: {message}"));
            }
            if !parts.is_empty() {
                return parts.join("; ");
            }
        }
        return data.to_string();
    }
    value.to_string()
}

struct RateLimiter {
    state: Mutex<LimiterState>,
    rate: f64,
    burst: f64,
}

struct LimiterState {
    tokens: f64,
    last: Instant,
}

impl RateLimiter {
    fn new(rate: f64, burst: f64) -> Self {
        Self {
            state: Mutex::new(LimiterState {
                tokens: burst,
                last: Instant::now(),
            }),
            rate,
            burst,
        }
    }

    async fn acquire(&self) {
        loop {
            let wait = {
                let mut state = self.state.lock().unwrap();
                let elapsed = state.last.elapsed().as_secs_f64();
                state.last = Instant::now();
                state.tokens = (state.tokens + elapsed * self.rate).min(self.burst);
                if state.tokens >= 1.0 {
                    state.tokens -= 1.0;
                    None
                } else {
                    Some(Duration::from_secs_f64((1.0 - state.tokens) / self.rate))
                }
            };

            match wait {
                Some(duration) => tokio::time::sleep(duration).await,
                None => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_browse_url_with_filters() {
        let url = browse_url("Mod", 3, "Generic_LatestUpdated", Some(7951)).unwrap();
        assert_eq!(
            url,
            "https://gamebanana.com/apiv11/Mod/Index?_aFilters[Generic_Game]=297&_nPage=3&_nPerpage=50&_sSort=Generic_LatestUpdated&_aFilters[Generic_Category]=7951"
        );
    }

    #[test]
    fn builds_search_url() {
        let url = search_url("scout cap", Some("Sound"), 2).unwrap();
        assert_eq!(
            url,
            "https://gamebanana.com/apiv11/Util/Search/Results?_sSearchString=scout%20cap&_idGameRow=297&_nPage=2&_nPerpage=15&_sModelName=Sound"
        );
    }

    #[test]
    fn builds_detail_url() {
        let url = detail_url("Mod", 671637).unwrap();
        assert!(url.starts_with("https://gamebanana.com/apiv11/Mod/671637?_csvProperties="));
        assert!(url.contains("_sVersion"), "mod detail should request the version field: {url}");

        // Sound submissions do not accept `_sVersion` (UNKNOWN_PROPERTY).
        let sound = detail_url("Sound", 96512).unwrap();
        assert!(!sound.contains("_sVersion"), "sound detail must not request _sVersion: {sound}");
    }

    #[test]
    fn rejects_unknown_sections() {
        assert!(model_for("Thread").is_err());
        assert!(category_tree_url("Thread").is_err());
    }

    /// Hits the real API. Run with: cargo test -- --ignored
    #[tokio::test]
    #[ignore = "requires network access to gamebanana.com"]
    async fn live_endpoints_parse() {
        let client = GameBanana::new(None).expect("client");

        let url = browse_url("Mod", 1, "Generic_Newest", None).unwrap();
        let value = client.get_json(&url).await.expect("browse");
        let page = crate::models::parse_browse(&value, "Mod", 1);
        assert!(page.total > 30_000, "TF2 mod total was {}", page.total);
        assert!(!page.records.is_empty());
        assert!(
            page.records.iter().any(|record| record.thumbnail.is_some()),
            "expected at least one thumbnail in the first page"
        );

        let url = search_url("scout", None, 1).unwrap();
        let value = client.get_json(&url).await.expect("search");
        let results = crate::models::parse_search(&value, "scout", 1);
        assert!(!results.records.is_empty());
        assert!(!results.section_counts.is_empty());

        let url = detail_url("Mod", 671637).unwrap();
        let value = client.get_json(&url).await.expect("detail");
        let detail = crate::models::parse_detail(&value, "Mod", 671637).expect("parsed detail");
        assert!(!detail.files.is_empty());
        assert!(!detail.files[0].md5.as_deref().unwrap_or_default().is_empty());

        let url = category_tree_url("Mod").unwrap();
        let value = client.get_json(&url).await.expect("categories");
        let tree = crate::models::parse_categories(&value);
        assert!(!tree.is_empty());
        assert!(tree.iter().any(|node| !node.children.is_empty()));
    }
}
