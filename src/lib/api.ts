import { invoke } from "@tauri-apps/api/core";

import type {
  AppStatus,
  ApplyProfileReport,
  BrowsePage,
  CategoryNode,
  ConflictReport,
  DeepLink,
  InstallReport,
  InstalledEntry,
  InstalledUpdate,
  LaunchResult,
  MastercomfigCatalog,
  ModDetail,
  Profile,
  RepairReport,
  SchemeStatus,
  SearchPage,
  SectionInfo,
  Settings,
  Tf2State,
  VanillaStatus,
} from "./types";

export class CommandError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CommandError";
    this.code = code;
  }
}

function toCommandError(raw: unknown): CommandError {
  if (raw && typeof raw === "object" && "message" in raw) {
    const value = raw as { code?: unknown; message?: unknown };
    return new CommandError(
      typeof value.code === "string" ? value.code : "unknown",
      typeof value.message === "string" ? value.message : "Unknown error",
    );
  }
  return new CommandError("unknown", String(raw));
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    throw toCommandError(raw);
  }
}

export const api = {
  appStatus: () => call<AppStatus>("app_status"),
  detectTf2: () => call<Tf2State>("detect_tf2"),
  getSettings: () => call<Settings>("get_settings"),
  saveSettings: (settings: Settings) => call<Settings>("save_settings", { settings }),
  scanCustom: () => call<InstalledEntry[]>("scan_custom"),
  browse: (section: string, page: number, sort: string, categoryId: number | null) =>
    call<BrowsePage>("browse", { section, page, sort, categoryId }),
  search: (query: string, section: string | null, page: number) =>
    call<SearchPage>("search", { query, section, page }),
  modDetail: (section: string, id: number) => call<ModDetail>("mod_detail", { section, id }),
  categoryTree: (section: string) => call<CategoryNode[]>("category_tree", { section }),
  sections: () => call<SectionInfo[]>("sections"),
  clearCache: () => call<void>("clear_cache"),
  installMod: (jobId: string, section: string, modId: number, fileId: number) =>
    call<InstallReport>("install_mod", { jobId, section, modId, fileId }),
  importLocalArchive: (jobId: string, path: string) =>
    call<InstallReport>("import_local_archive", { jobId, path }),
  mastercomfigCatalog: (refresh = false) =>
    call<MastercomfigCatalog>("mastercomfig_catalog", { refresh }),
  installMastercomfig: (jobId: string, preset: string, addons: string[]) =>
    call<InstallReport>("install_mastercomfig", { jobId, preset, addons }),
  checkUpdates: (fresh: boolean) => call<InstalledUpdate[]>("check_updates", { fresh }),
  updateMod: (jobId: string, path: string, fileId: number) =>
    call<InstallReport>("update_mod", { jobId, path, fileId }),
  takePendingDeepLinks: () => call<DeepLink[]>("take_pending_deep_links"),
  schemeStatus: () => call<SchemeStatus>("scheme_status"),
  setSchemeRegistered: (enabled: boolean) =>
    call<SchemeStatus>("set_scheme_registered", { enabled }),
  setModEnabled: (path: string, enabled: boolean) =>
    call<string>("set_mod_enabled", { path, enabled }),
  setActiveVpks: (path: string, names: string[]) =>
    call<void>("set_active_vpks", { path, names }),
  repairMods: () => call<RepairReport>("repair_mods"),
  openFolder: (path: string) => call<void>("open_folder", { path }),
  uninstallMod: (path: string) => call<void>("uninstall_mod", { path }),
  modConflicts: () => call<ConflictReport>("mod_conflicts"),
  setModOrder: (paths: string[]) => call<string[]>("set_mod_order", { paths }),
  listProfiles: () => call<Profile[]>("list_profiles"),
  saveProfile: (name: string) => call<Profile>("save_profile", { name }),
  applyProfile: (id: string) => call<ApplyProfileReport>("apply_profile", { id }),
  deleteProfile: (id: string) => call<void>("delete_profile", { id }),
  launchGame: (vanilla: boolean) => call<LaunchResult>("launch_game", { vanilla }),
  vanillaStatus: () => call<VanillaStatus>("vanilla_status"),
  restoreVanilla: () => call<number>("restore_vanilla"),
};
