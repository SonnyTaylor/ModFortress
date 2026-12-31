export interface CategoryRef {
  id: number | null;
  name: string;
  profileUrl: string | null;
  iconUrl: string | null;
}

export interface CategoryNode {
  id: number;
  name: string;
  profileUrl: string | null;
  iconUrl: string | null;
  itemCount: number | null;
  children: CategoryNode[];
}

export interface SectionInfo {
  model: string;
  pluralTitle: string;
  itemCount: number;
}

export interface Submitter {
  id: number | null;
  name: string;
  avatarUrl: string | null;
  profileUrl: string | null;
}

export interface GameBananaImage {
  small: string | null;
  medium: string | null;
  large: string | null;
  full: string | null;
  caption: string | null;
}

export interface AnalysisWarning {
  code: string;
  paths: string[];
}

export interface ModFile {
  id: number;
  fileName: string;
  size: number | null;
  dateAdded: number | null;
  downloadCount: number | null;
  downloadUrl: string | null;
  md5: string | null;
  analysisState: string | null;
  analysisResult: string | null;
  analysisVerbose: string | null;
  avState: string | null;
  avResult: string | null;
  isArchived: boolean;
  hasContents: boolean;
  warnings: AnalysisWarning[];
}

export interface Requirement {
  name: string;
  url: string | null;
  importance: number | null;
  state: string | null;
}

export interface ModSummary {
  id: number;
  section: string;
  name: string;
  profileUrl: string;
  category: CategoryRef | null;
  rootCategory: CategoryRef | null;
  thumbnail: GameBananaImage | null;
  dateAdded: number | null;
  dateModified: number | null;
  version: string | null;
  submitter: Submitter | null;
  likeCount: number | null;
  downloadCount: number | null;
  isNsfw: boolean | null;
  hasContentRatings: boolean | null;
  hasFiles: boolean;
  isObsolete: boolean;
}

export interface ModDetail {
  summary: ModSummary;
  description: string;
  images: GameBananaImage[];
  files: ModFile[];
  archivedFiles: ModFile[];
  requirements: Requirement[];
  isNsfw: boolean | null;
}

export interface BrowsePage {
  section: string;
  page: number;
  perPage: number;
  total: number;
  isComplete: boolean;
  sort: string;
  categoryId: number | null;
  records: ModSummary[];
}

export interface SectionMatchCount {
  section: string;
  count: number;
}

export interface SearchPage {
  query: string;
  section: string | null;
  page: number;
  total: number;
  isComplete: boolean;
  sectionCounts: SectionMatchCount[];
  records: ModSummary[];
}

export interface Tf2State {
  steamFound: boolean;
  steamPath: string | null;
  libraries: string[];
  tf2Path: string | null;
  customPath: string | null;
  customEntryCount: number;
  source: "auto" | "override" | "none";
  issues: string[];
}

export interface AppStatus {
  version: string;
  dataDir: string;
  dbPath: string;
  tf2: Tf2State;
}

export interface ManifestSummary {
  modId: number;
  section: string;
  modName: string;
  thumbnail: string | null;
  order: number | null;
  profileUrl: string | null;
  installedAt: number | null;
}

export interface InstalledEntry {
  name: string;
  path: string;
  kind: "folder" | "vpk";
  sizeBytes: number | null;
  modified: number | null;
  managed: boolean;
  enabled: boolean;
  /** Best-effort class attribution produced by the Rust scanner. */
  classes: string[];
  /** Present when ModFortress installed the mod (manifest.json). */
  manifest: ManifestSummary | null;
  /** Files this mod shares with other enabled mods. */
  conflictCount: number;
  /** VPKs shipped inside the mod's folder. */
  vpks: string[];
  /** The ones unpacked where TF2 can see them. */
  activeVpks: string[];
}

export interface RepairReport {
  unpacked: number;
  renamed: number;
  failed: string[];
}

export type InstallPhase =
  | "queued"
  | "downloading"
  | "verifying"
  | "extracting"
  | "installing"
  | "done"
  | "error";

export interface InstallProgress {
  jobId: string;
  phase: InstallPhase;
  received: number;
  total: number;
  message: string | null;
}

export interface InstallReport {
  folderName: string;
  path: string;
  kind: string;
  bytes: number;
  modId: number;
  modName: string;
}

/** A managed mod whose GameBanana upload changed since it was installed. */
export interface InstalledUpdate {
  path: string;
  folderName: string;
  section: string;
  modId: number;
  modName: string;
  installedFileId: number;
  update: {
    fileId: number;
    fileName: string;
    size: number | null;
    md5: string | null;
    reason: "missing_file" | "checksum_changed";
  };
}

export interface ConflictGroup {
  file: string;
  mods: string[];
  winner: string | null;
}

export interface ConflictReport {
  groups: ConflictGroup[];
  totalFiles: number;
}

export interface ProfileEntry {
  key: string;
  order: number;
  enabled: boolean;
}

export interface Profile {
  id: string;
  name: string;
  createdAt: number;
  entries: ProfileEntry[];
}

export interface ApplyProfileReport {
  enabled: number;
  disabled: number;
  missing: number;
}

export interface VanillaStatus {
  active: boolean;
  count: number;
  stashedAt: number | null;
  /** Whether TF2 is up right now. */
  gameRunning: boolean;
}

export interface VanillaRestoreReport {
  restored: number;
  skipped: number;
  error: string | null;
}

export interface LaunchResult {
  vanilla: boolean;
  stashed: number;
}

export interface Settings {
  tf2Path: string | null;
  showNsfw: boolean;
  blurNsfw: boolean;
  proxy: string | null;
  defaultSort: string;
  defaultSection: string;
}

export type Section = "Mod" | "Sound" | "Spray" | "Script";

/** A parsed `modfortress://Mod,<modId>[,<fileId>]` one-click link. */
export interface DeepLink {
  raw: string;
  section: Section;
  modId: number;
  /** Absent when the link only names a mod. */
  fileId: number | null;
}

export interface MastercomfigRelease {
  tag: string;
  published: string | null;
  url: string;
  assets: { name: string; size: number; url: string }[];
}

export interface MastercomfigPreset {
  id: string;
  name: string;
  blurb: string;
}

export interface MastercomfigAddon {
  id: string;
  name: string;
  asset: string;
  size: number;
  exclusiveGroup: string | null;
}

export interface MastercomfigInstalled {
  path: string;
  folder: string;
  version: string | null;
  preset: string | null;
  addons: string[];
}

export interface MastercomfigCatalog {
  release: MastercomfigRelease;
  presets: MastercomfigPreset[];
  addons: MastercomfigAddon[];
  installed: MastercomfigInstalled | null;
}

export interface SchemeStatus {
  registered: boolean;
  command: string | null;
}

/** A category filter handed from Locker (or elsewhere) to the Browse view. */
export interface BrowsePreset {
  section: Section;
  categoryId: number;
  label: string;
  nonce: number;
}

export const SECTIONS: { id: Section; label: string }[] = [
  { id: "Mod", label: "Mods" },
  { id: "Sound", label: "Sounds" },
  { id: "Spray", label: "Sprays" },
  { id: "Script", label: "Scripts" },
];

export const SORTS: { id: string; label: string }[] = [
  { id: "Generic_MostLiked", label: "Most liked" },
  { id: "Generic_MostDownloaded", label: "Most downloaded" },
  { id: "Generic_Newest", label: "Newest" },
  { id: "Generic_LatestUpdated", label: "Recently updated" },
  { id: "Generic_MostViewed", label: "Most viewed" },
  { id: "Generic_MostCommented", label: "Most discussed" },
];
