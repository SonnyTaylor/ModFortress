import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { api } from "../lib/api";
import { complain, say } from "../lib/toast";
import type { AppStatus, SchemeStatus, Settings } from "../lib/types";
import { Button, Notice, PageHeader, Switch, TextInput } from "./ui";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-display mb-2.5 text-[18px]">{title}</h2>
      <div className="divide-y divide-line rounded-[6px] bg-panel px-5">{children}</div>
    </section>
  );
}

function Row({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-6 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        {note && <p className="mt-0.5 break-words text-[13px] text-muted">{note}</p>}
      </div>
      {children}
    </div>
  );
}

/** A text setting that saves on Enter or when a button is pressed. */
function PathForm({
  value,
  placeholder,
  label,
  busy,
  onSave,
}: {
  value: string | null;
  placeholder: string;
  label: string;
  busy: boolean;
  onSave: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  const changed = draft.trim() !== (value ?? "");
  return (
    <form
      className="flex gap-2 pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) onSave(draft.trim() || null);
      }}
    >
      <TextInput value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={placeholder} aria-label={label} />
      <Button type="submit" tone="primary" busy={busy} disabled={!changed}>
        Save
      </Button>
    </form>
  );
}

export default function SettingsView({
  status,
  settings,
  onSaved,
}: {
  status: AppStatus;
  settings: Settings;
  onSaved: (next: Settings) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [scheme, setScheme] = useState<SchemeStatus | null>(null);
  const tf2 = status.tf2;

  useEffect(() => {
    api.schemeStatus().then(setScheme).catch(() => undefined);
  }, []);

  const save = async (changes: Partial<Settings>) => {
    setSaving(true);
    try {
      onSaved(await api.saveSettings({ ...settings, ...changes }));
    } catch (err) {
      complain(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Settings" />
      <div className="max-w-[820px] space-y-7 px-6 pb-10">
        <Group title="Team Fortress 2">
          <Row
            title={tf2.tf2Path ? "Game folder" : "TF2 was not found"}
            note={tf2.tf2Path ?? "Paste the folder that contains the tf folder."}
          >
            {tf2.customPath && (
              <Button onClick={() => void api.openFolder(tf2.customPath ?? "").catch(complain)}>Open mods folder</Button>
            )}
          </Row>
          <div>
            <p className="pb-2 pt-3.5 text-[13px] text-muted">
              Use a different folder. Leave this empty to find TF2 through Steam.
            </p>
            <PathForm
              value={settings.tf2Path}
              placeholder="D:\SteamLibrary\steamapps\common\Team Fortress 2"
              label="TF2 folder"
              busy={saving}
              onSave={(tf2Path) => void save({ tf2Path })}
            />
          </div>
          {tf2.issues.length > 0 && (
            <div className="py-3.5">
              <Notice tone="warn">
                {tf2.issues.map((issue) => (
                  <p key={issue}>{issue}</p>
                ))}
              </Notice>
            </div>
          )}
        </Group>

        <Group title="Browsing">
          <Row title="Show mature content" note="Mods GameBanana marks as not safe for work.">
            <Switch
              checked={settings.showNsfw}
              disabled={saving}
              onChange={(showNsfw) => void save({ showNsfw })}
              label="Show mature content"
            />
          </Row>
          {settings.showNsfw && (
            <Row title="Blur mature pictures" note="Until you open the mod.">
              <Switch
                checked={settings.blurNsfw}
                disabled={saving}
                onChange={(blurNsfw) => void save({ blurNsfw })}
                label="Blur mature pictures"
              />
            </Row>
          )}
          <Row
            title="Install from the GameBanana website"
            note="Lets modfortress:// links open here. You always confirm before anything downloads."
          >
            <Switch
              checked={scheme?.registered ?? false}
              disabled={!scheme}
              onChange={(enabled) => void api.setSchemeRegistered(enabled).then(setScheme).catch(complain)}
              label="Install from the GameBanana website"
            />
          </Row>
        </Group>

        <Group title="Network and storage">
          <div>
            <p className="pt-3.5 font-semibold">Proxy</p>
            <p className="mb-2 text-[13px] text-muted">Only needed if you can't reach GameBanana directly.</p>
            <PathForm
              value={settings.proxy}
              placeholder="http://127.0.0.1:8080"
              label="Proxy address"
              busy={saving}
              onSave={(proxy) => void save({ proxy })}
            />
          </div>
          <Row title="Saved GameBanana pages" note="Clear these if a listing looks out of date.">
            <Button
              onClick={() =>
                void api
                  .clearCache()
                  .then(() => say("Cleared."))
                  .catch(complain)
              }
            >
              Clear
            </Button>
          </Row>
          <Row title="App data" note={status.dataDir}>
            <Button onClick={() => void api.openFolder(status.dataDir).catch(complain)}>Open</Button>
          </Row>
        </Group>

        <p className="text-[13px] text-muted">
          ModFortress {status.version} is a free fan project under the MIT licence. Team Fortress 2 and its artwork belong
          to Valve, who are not involved. Mods come from GameBanana and belong to their authors.
        </p>
      </div>
    </div>
  );
}
