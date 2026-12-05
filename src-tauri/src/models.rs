//! GameBanana data shapes, normalized from the API's underscore-prefixed JSON.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::util;

fn s(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .filter(|text| !text.trim().is_empty())
}

fn i(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|raw| {
        raw.as_i64()
            .or_else(|| raw.as_str().and_then(|text| text.parse::<i64>().ok()))
    })
}

fn b(v: &Value, key: &str) -> Option<bool> {
    v.get(key).and_then(Value::as_bool)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryRef {
    pub id: Option<i64>,
    pub name: String,
    pub profile_url: Option<String>,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryNode {
    pub id: i64,
    pub name: String,
    pub profile_url: Option<String>,
    pub icon_url: Option<String>,
    pub item_count: Option<i64>,
    pub children: Vec<CategoryNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionInfo {
    pub model: String,
    pub plural_title: String,
    pub item_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Submitter {
    pub id: Option<i64>,
    pub name: String,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    pub small: Option<String>,
    pub medium: Option<String>,
    pub large: Option<String>,
    pub full: Option<String>,
    pub caption: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisWarning {
    pub code: String,
    pub paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModFile {
    pub id: i64,
    pub file_name: String,
    pub size: Option<i64>,
    pub date_added: Option<i64>,
    pub download_count: Option<i64>,
    pub download_url: Option<String>,
    pub md5: Option<String>,
    pub analysis_state: Option<String>,
    pub analysis_result: Option<String>,
    pub analysis_verbose: Option<String>,
    pub av_state: Option<String>,
    pub av_result: Option<String>,
    pub is_archived: bool,
    pub has_contents: bool,
    pub warnings: Vec<AnalysisWarning>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Requirement {
    pub name: String,
    pub url: Option<String>,
    pub importance: Option<i64>,
    pub state: Option<String>,
}

impl Requirement {
    #[cfg(test)]
    pub fn importance_label(&self) -> &'static str {
        match self.importance {
            Some(1) => "Required",
            Some(2) => "Recommended",
            Some(3) => "Optional",
            _ => {
                let lower = self.name.to_ascii_lowercase();
                if lower.contains("optional") {
                    "Optional"
                } else if lower.contains("recommended") {
                    "Recommended"
                } else {
                    "Required"
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModSummary {
    pub id: i64,
    pub section: String,
    pub name: String,
    pub profile_url: String,
    pub category: Option<CategoryRef>,
    pub root_category: Option<CategoryRef>,
    pub thumbnail: Option<Image>,
    pub date_added: Option<i64>,
    pub date_modified: Option<i64>,
    pub version: Option<String>,
    pub submitter: Option<Submitter>,
    pub like_count: Option<i64>,
    pub download_count: Option<i64>,
    pub is_nsfw: Option<bool>,
    pub has_content_ratings: Option<bool>,
    pub has_files: bool,
    pub is_obsolete: bool,
}

impl ModSummary {
    /// Best-effort NSFW signal: list views often omit `_bIsNsfw`.
    #[cfg(test)]
    pub fn nsfw_signal(&self) -> bool {
        self.is_nsfw == Some(true)
            || self.is_nsfw.is_none() && self.has_content_ratings == Some(true)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModDetail {
    pub summary: ModSummary,
    pub description: String,
    pub images: Vec<Image>,
    pub files: Vec<ModFile>,
    pub archived_files: Vec<ModFile>,
    pub requirements: Vec<Requirement>,
    pub is_nsfw: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowsePage {
    pub section: String,
    pub page: u32,
    pub per_page: u32,
    pub total: i64,
    pub is_complete: bool,
    pub sort: String,
    pub category_id: Option<i64>,
    pub records: Vec<ModSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionMatchCount {
    pub section: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub query: String,
    pub section: Option<String>,
    pub page: u32,
    pub total: i64,
    pub is_complete: bool,
    pub section_counts: Vec<SectionMatchCount>,
    pub records: Vec<ModSummary>,
}

fn category_ref(value: Option<&Value>) -> Option<CategoryRef> {
    let value = value?;
    if value.is_null() {
        return None;
    }
    let name = s(value, "_sName")?;
    let profile_url = s(value, "_sProfileUrl");
    let id = i(value, "_idRow").or_else(|| {
        profile_url
            .as_deref()
            .and_then(|url| url.trim_end_matches('/').rsplit('/').next())
            .and_then(|tail| tail.parse::<i64>().ok())
    });
    Some(CategoryRef {
        id,
        name,
        profile_url,
        icon_url: s(value, "_sIconUrl"),
    })
}

fn submitter(value: Option<&Value>) -> Option<Submitter> {
    let value = value?;
    if value.is_null() {
        return None;
    }
    Some(Submitter {
        id: i(value, "_idRow"),
        name: s(value, "_sName")?,
        avatar_url: s(value, "_sAvatarUrl"),
        profile_url: s(value, "_sProfileUrl"),
    })
}

fn join_url(base: &str, file: &str) -> String {
    format!("{}/{}", base.trim_end_matches('/'), file.trim_start_matches('/'))
}

fn images_from(value: Option<&Value>) -> Vec<Image> {
    let Some(media) = value else {
        return Vec::new();
    };
    let Some(entries) = media.get("_aImages").and_then(Value::as_array) else {
        return Vec::new();
    };

    entries
        .iter()
        .filter_map(|entry| {
            let base = s(entry, "_sBaseUrl")?;
            let small = s(entry, "_sFile220")
                .or_else(|| s(entry, "_sFile100"))
                .or_else(|| s(entry, "_sFile"));
            let medium = s(entry, "_sFile530").or_else(|| s(entry, "_sFile"));
            let large = s(entry, "_sFile");
            Some(Image {
                small: small.map(|file| join_url(&base, &file)),
                medium: medium.map(|file| join_url(&base, &file)),
                large: large.as_ref().map(|file| join_url(&base, file)),
                full: large.map(|file| join_url(&base, &file)),
                caption: s(entry, "_sCaption"),
            })
        })
        .collect()
}

fn parse_warnings(file: &Value) -> Vec<AnalysisWarning> {
    let Some(warnings) = file.get("_aAnalysisWarnings") else {
        return Vec::new();
    };

    let mut out = Vec::new();
    match warnings {
        Value::Object(map) => {
            for (code, paths) in map {
                let paths = match paths {
                    Value::Array(items) => items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect(),
                    Value::String(path) => vec![path.clone()],
                    _ => Vec::new(),
                };
                out.push(AnalysisWarning {
                    code: code.clone(),
                    paths,
                });
            }
        }
        Value::Array(items) => {
            for item in items {
                if let Some(code) = item.as_str() {
                    out.push(AnalysisWarning {
                        code: code.to_string(),
                        paths: Vec::new(),
                    });
                }
            }
        }
        _ => {}
    }
    out
}

fn parse_file(value: &Value) -> Option<ModFile> {
    Some(ModFile {
        id: i(value, "_idRow")?,
        file_name: s(value, "_sFile").unwrap_or_else(|| "(unnamed file)".to_string()),
        size: i(value, "_nFilesize"),
        date_added: i(value, "_tsDateAdded"),
        download_count: i(value, "_nDownloadCount"),
        download_url: s(value, "_sDownloadUrl"),
        md5: s(value, "_sMd5Checksum"),
        analysis_state: s(value, "_sAnalysisState"),
        analysis_result: s(value, "_sAnalysisResult"),
        analysis_verbose: s(value, "_sAnalysisResultVerbose"),
        av_state: s(value, "_sAvState"),
        av_result: s(value, "_sAvResult"),
        is_archived: b(value, "_bIsArchived").unwrap_or(false),
        has_contents: b(value, "_bHasContents").unwrap_or(true),
        warnings: parse_warnings(value),
    })
}

fn parse_files(value: Option<&Value>) -> Vec<ModFile> {
    value
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(parse_file).collect())
        .unwrap_or_default()
}

fn parse_requirements(value: Option<&Value>) -> Vec<Requirement> {
    let Some(rows) = value.and_then(Value::as_array) else {
        return Vec::new();
    };

    rows.iter()
        .filter_map(|row| {
            let cells = row.as_array()?;
            let name = cells.first()?.as_str()?.to_string();
            let url = cells.get(1).and_then(Value::as_str).map(str::to_string);
            let importance = cells.get(2).and_then(|v| {
                v.as_i64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
            });
            let state = cells.get(3).and_then(Value::as_str).map(str::to_string);
            Some(Requirement {
                name,
                url,
                importance,
                state,
            })
        })
        .collect()
}

/// Parse a listing/search record into a summary. `section` may be overridden by
/// the record's own `_sModelName` when present.
pub fn parse_summary(value: &Value, section: &str) -> Option<ModSummary> {
    let id = i(value, "_idRow")?;
    let name = s(value, "_sName")?;
    let section = s(value, "_sModelName").unwrap_or_else(|| section.to_string());
    let profile_url = s(value, "_sProfileUrl").unwrap_or_default();
    let preview = value.get("_aPreviewMedia");
    let images = images_from(preview);
    let thumbnail = images.into_iter().next();

    Some(ModSummary {
        id,
        section,
        name,
        profile_url,
        category: category_ref(value.get("_aSubCategory")),
        root_category: category_ref(value.get("_aRootCategory")),
        thumbnail,
        date_added: i(value, "_tsDateAdded").or_else(|| i(value, "_tsDateSubmitted")),
        date_modified: i(value, "_tsDateModified").or_else(|| i(value, "_tsDateUpdated")),
        version: s(value, "_sVersion"),
        submitter: submitter(value.get("_aSubmitter")),
        like_count: i(value, "_nLikeCount"),
        download_count: i(value, "_nDownloadCount"),
        is_nsfw: b(value, "_bIsNsfw"),
        has_content_ratings: b(value, "_bHasContentRatings"),
        has_files: b(value, "_bHasFiles").unwrap_or(true),
        is_obsolete: b(value, "_bIsObsolete").unwrap_or(false),
    })
}

pub fn parse_browse(value: &Value, section: &str, page: u32) -> BrowsePage {
    let metadata = value.get("_aMetadata").cloned().unwrap_or(Value::Null);
    let records: Vec<ModSummary> = value
        .get("_aRecords")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| parse_summary(item, section))
                .collect()
        })
        .unwrap_or_default();

    BrowsePage {
        section: section.to_string(),
        page,
        per_page: i(&metadata, "_nPerpage").unwrap_or(records.len() as i64) as u32,
        total: i(&metadata, "_nRecordCount").unwrap_or(0),
        is_complete: b(&metadata, "_bIsComplete").unwrap_or(false),
        sort: String::new(),
        category_id: None,
        records,
    }
}

pub fn parse_search(value: &Value, query: &str, page: u32) -> SearchPage {
    let metadata = value.get("_aMetadata").cloned().unwrap_or(Value::Null);
    let records: Vec<ModSummary> = value
        .get("_aRecords")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| parse_summary(item, ""))
                .collect()
        })
        .unwrap_or_default();

    let section_counts = metadata
        .get("_aSectionMatchCounts")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(SectionMatchCount {
                        section: item.get("_sModelName")?.as_str()?.to_string(),
                        count: i(item, "_nMatchCount")?,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    SearchPage {
        query: query.to_string(),
        section: None,
        page,
        total: i(&metadata, "_nRecordCount").unwrap_or(0),
        is_complete: b(&metadata, "_bIsComplete").unwrap_or(false),
        section_counts,
        records,
    }
}

pub fn parse_detail(value: &Value, section: &str, id: i64) -> Option<ModDetail> {
    let mut summary = parse_summary(value, section).or_else(|| {
        // Detail responses may omit `_idRow` when `_csvProperties` is partial.
        s(value, "_sName").map(|name| ModSummary {
            id,
            section: section.to_string(),
            name,
            profile_url: format!("https://gamebanana.com/mods/{id}"),
            category: category_ref(value.get("_aCategory")),
            root_category: category_ref(value.get("_aRootCategory")),
            thumbnail: None,
            date_added: i(value, "_tsDateAdded"),
            date_modified: i(value, "_tsDateUpdated"),
            version: s(value, "_sVersion"),
            submitter: submitter(value.get("_aSubmitter")),
            like_count: i(value, "_nLikeCount"),
            download_count: i(value, "_nDownloadCount"),
            is_nsfw: b(value, "_bIsNsfw"),
            has_content_ratings: b(value, "_bHasContentRatings"),
            has_files: b(value, "_bHasFiles").unwrap_or(true),
            is_obsolete: b(value, "_bIsObsolete").unwrap_or(false),
        })
    })?;

    // Detail responses carry `_aCategory` rather than the list-only `_aSubCategory`.
    if summary.category.is_none() {
        summary.category = category_ref(value.get("_aCategory"));
    }

    let images = images_from(value.get("_aPreviewMedia"));
    let mut files = parse_files(value.get("_aFiles"));
    // Newest file first is the API's natural order; keep it but drop archived ones.
    files.sort_by(|a, b| b.date_added.cmp(&a.date_added));

    Some(ModDetail {
        summary,
        description: util::html_to_text(&s(value, "_sText").unwrap_or_default()),
        images,
        files,
        archived_files: parse_files(value.get("_aArchivedFiles")),
        requirements: parse_requirements(value.get("_aRequirements")),
        is_nsfw: b(value, "_bIsNsfw"),
    })
}

pub fn parse_categories(value: &Value) -> Vec<CategoryNode> {
    fn node(item: &Value) -> Option<CategoryNode> {
        let id = i(item, "_idRow")?;
        let name = s(item, "_sName")?;
        let children = item
            .get("_aChildren")
            .and_then(Value::as_array)
            .map(|kids| kids.iter().filter_map(node).collect())
            .unwrap_or_default();
        Some(CategoryNode {
            id,
            name,
            profile_url: s(item, "_sProfileUrl"),
            icon_url: s(item, "_sIconUrl"),
            item_count: i(item, "_nItemCount"),
            children,
        })
    }

    value
        .as_array()
        .map(|items| items.iter().filter_map(node).collect())
        .unwrap_or_default()
}

pub fn parse_sections(value: &Value) -> Vec<SectionInfo> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(SectionInfo {
                        model: s(item, "_sModelName")?,
                        plural_title: s(item, "_sPluralTitle")?,
                        item_count: i(item, "_nItemCount").unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_list_record() {
        let record = json!({
            "_idRow": 751017,
            "_sModelName": "Mod",
            "_sName": "Jane over Disguise Kit",
            "_sProfileUrl": "https://gamebanana.com/mods/751017",
            "_tsDateAdded": 1796429284,
            "_tsDateModified": 1796429437,
            "_bHasFiles": true,
            "_aPreviewMedia": {
                "_aImages": [{
                    "_sBaseUrl": "https://images.gamebanana.com/img/ss/mods",
                    "_sFile": "full.jpg",
                    "_sFile220": "220.jpg",
                    "_sFile530": "530.jpg"
                }]
            },
            "_aSubmitter": {"_idRow": 1, "_sName": "Author"},
            "_aRootCategory": {"_sName": "Skins", "_sProfileUrl": "https://gamebanana.com/mods/cats/7951"},
            "_aSubCategory": {"_sName": "Disguise Case", "_sProfileUrl": "https://gamebanana.com/mods/cats/7997"},
            "_sVersion": "1.0",
            "_bHasContentRatings": false
        });

        let summary = parse_summary(&record, "Mod").expect("summary");
        assert_eq!(summary.id, 751017);
        assert_eq!(summary.name, "Jane over Disguise Kit");
        assert_eq!(summary.category.as_ref().unwrap().id, Some(7997));
        assert_eq!(summary.root_category.as_ref().unwrap().name, "Skins");
        assert_eq!(
            summary.thumbnail.as_ref().unwrap().medium.as_deref(),
            Some("https://images.gamebanana.com/img/ss/mods/530.jpg")
        );
        assert_eq!(summary.submitter.as_ref().unwrap().name, "Author");
        assert!(summary.has_files);
        assert!(!summary.nsfw_signal());
    }

    #[test]
    fn nsfw_signal_falls_back_to_content_ratings() {
        let record = json!({
            "_idRow": 1, "_sName": "x", "_sProfileUrl": "", "_bHasContentRatings": true
        });
        let summary = parse_summary(&record, "Mod").unwrap();
        assert!(summary.nsfw_signal());
    }

    #[test]
    fn parses_detail_files_and_warnings() {
        let detail = json!({
            "_idRow": 671637,
            "_sName": "The Ankle Biter",
            "_sProfileUrl": "https://gamebanana.com/mods/671637",
            "_sText": "<p>Nice mod</p>",
            "_bIsNsfw": false,
            "_aFiles": [{
                "_idRow": 1918738,
                "_sFile": "ankle_biter.zip",
                "_nFilesize": 694146,
                "_sDownloadUrl": "https://gamebanana.com/dl/1918738",
                "_sMd5Checksum": "abc",
                "_aAnalysisWarnings": {"contains_exe": ["a.exe"]}
            }],
            "_aRequirements": [["TF2", "https://x", 1, "Installed"]]
        });

        let parsed = parse_detail(&detail, "Mod", 671637).expect("detail");
        assert_eq!(parsed.files.len(), 1);
        assert_eq!(parsed.files[0].warnings[0].code, "contains_exe");
        assert_eq!(parsed.files[0].warnings[0].paths, vec!["a.exe"]);
        assert_eq!(parsed.requirements[0].importance_label(), "Required");
        assert_eq!(parsed.description, "Nice mod");
        assert_eq!(parsed.is_nsfw, Some(false));
    }

    #[test]
    fn parses_category_tree_nodes() {
        let value = json!([{
            "_idRow": 163, "_sName": "Castaways", "_nItemCount": 574,
            "_aChildren": [{"_idRow": 164, "_sName": "Maps", "_aChildren": []}]
        }]);
        let nodes = parse_categories(&value);
        assert_eq!(nodes.len(), 1);
        assert_eq!(nodes[0].children[0].name, "Maps");
        assert_eq!(nodes[0].item_count, Some(574));
    }
}
