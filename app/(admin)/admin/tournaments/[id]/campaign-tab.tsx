"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send, Megaphone, Bell, Image as ImageIcon, Check, Clock, AlertTriangle } from "lucide-react";
import {
  listCampaignItems,
  updateCampaignItem,
  sendCampaignItemNow,
  getRegDriveSettings,
  updateRegDriveSettings,
} from "@/actions/admin-tournament-campaign";
// From the lib, not the action: a type exported from a "use server"
// module becomes a runtime server-action reference that does not exist.
import type { RegDriveSettings } from "@/lib/tournament-reg-drive";

type Item = {
  id: string;
  milestone: string;
  kind: string;
  title: string;
  body: string | null;
  enabled: boolean;
  status: string;
  sentAt: string | Date | null;
};

const MILESTONE_LABEL: Record<string, string> = {
  REG_DRIVE: "Daily registration drive — rotates until the draw fills",
  REG_OPEN: "Registrations Open (auto-fires on Reg Open)",
  REG_CLOSING: "Closing Soon (manual)",
  REVEAL_TONIGHT: "Reveal Tonight (manual)",
  REVEALED: "Pools Revealed (auto-fires on reveal)",
  LIVE: "Tournament Live (auto-fires on Live)",
  CHAMPION: "Champion (auto-fires on Completed)",
};

const inputCls =
  "w-full rounded-lg border border-zinc-700 bg-zinc-800 p-2 text-sm text-white focus:border-emerald-500/50 focus:outline-none";

/** "4:00 PM" — the venue reads wall-clock, not 16. */
function hourLabel(h: number): string {
  const suffix = h < 12 ? "AM" : "PM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:00 ${suffix}`;
}

/**
 * The drive's own settings: whether it runs, and at what hour.
 *
 * These two columns had no writer anywhere in the app until this
 * panel, so every tournament sat on the schema default of 19:00 —
 * which is also the everyday push's hour on production, meaning the
 * two automated messages were pointed at the same hour by default.
 * Hence the collision warning below rather than a silent default.
 */
function RegDrivePanel({ tournamentId }: { tournamentId: string }) {
  const [s, setS] = useState<RegDriveSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => setS(await getRegDriveSettings(tournamentId));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  const save = async (next: { enabled: boolean; hourIST: number }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await updateRegDriveSettings(tournamentId, next);
      if (!res.success) setError(res.error || "Failed");
      else await load();
    } finally {
      setBusy(false);
    }
  };

  if (!s) {
    return (
      <div className="mb-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3.5">
        <Loader2 className="h-4 w-4 animate-spin text-zinc-500" />
      </div>
    );
  }

  const collides = s.dailyPushEnabled && s.hourIST === s.dailyPushHourIST;
  const inQuiet = (h: number) =>
    s.quietFromHour === s.quietToHour
      ? false
      : s.quietFromHour < s.quietToHour
        ? h >= s.quietFromHour && h < s.quietToHour
        : h >= s.quietFromHour || h < s.quietToHour;
  // Quiet hours are rejected on save, so they are not offered. The
  // CURRENT hour is always offered even when it is one of them: these
  // columns were script-only until this panel existed, so a tournament
  // can be sitting on an hour the dropdown would otherwise not contain
  // — and a <select> whose value is absent from its options renders the
  // first option instead, quietly misreporting what is stored and
  // changing it on the next save.
  const choosable = Array.from({ length: 24 }, (_, h) => h).filter(
    (h) => !inQuiet(h) || h === s.hourIST
  );

  return (
    <div className="mb-2 rounded-xl border border-zinc-800 bg-zinc-900 p-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <label className="flex items-center gap-1.5 text-xs text-zinc-300">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-emerald-500"
            checked={s.enabled}
            disabled={busy}
            onChange={(e) => save({ enabled: e.target.checked, hourIST: s.hourIST })}
          />
          Drive on
        </label>

        <label className="flex items-center gap-2 text-xs text-zinc-300">
          <Clock className="h-3.5 w-3.5 text-zinc-500" />
          Sends at
          <select
            id="reg-drive-hour"
            className="rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs text-white focus:border-emerald-500/50 focus:outline-none"
            value={s.hourIST}
            disabled={busy}
            onChange={(e) => save({ enabled: s.enabled, hourIST: Number(e.target.value) })}
          >
            {choosable.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
                {inQuiet(h) ? " — quiet hours, cannot send" : ""}
              </option>
            ))}
          </select>
          IST
        </label>

        <span className="text-xs text-zinc-500">
          {s.confirmedTeams}/{s.totalTeams} confirmed · {s.enabledLines} line
          {s.enabledLines === 1 ? "" : "s"} on
        </span>

        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />}
      </div>

      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}

      {collides && (
        <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-amber-400">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          The everyday push also sends at {hourLabel(s.dailyPushHourIST)}, so a customer
          could get both in the same hour. Move one of them.
        </p>
      )}

      <p className="mt-2 text-xs leading-relaxed text-zinc-500">
        {s.refusal ? (
          <>
            <span className="text-zinc-400">Sending nothing today —</span> {s.refusal}.
          </>
        ) : (
          <>
            Goes out today at {hourLabel(s.hourIST)} to everyone without a team in this
            tournament, and stops on its own when the draw fills or registration closes.
          </>
        )}
      </p>
    </div>
  );
}

export function CampaignTab({ tournamentId }: { tournamentId: string }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, { title: string; body: string }>>({});

  const load = async () => {
    const rows = await listCampaignItems(tournamentId);
    setItems(rows as unknown as Item[]);
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  const save = async (item: Item, enabled?: boolean) => {
    setBusy(item.id);
    setError(null);
    try {
      const e = edits[item.id];
      const res = await updateCampaignItem(item.id, {
        title: e?.title ?? item.title,
        body: e?.body ?? item.body ?? "",
        enabled: enabled ?? item.enabled,
      });
      if (!res.success) setError(res.error || "Failed");
      else {
        await load();
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const sendNow = async (item: Item) => {
    setBusy(`send-${item.id}`);
    setError(null);
    try {
      const res = await sendCampaignItemNow(item.id);
      if (!res.success) setError(res.error || "Failed");
      else await load();
    } finally {
      setBusy(null);
    }
  };

  if (!items) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-500" />
      </div>
    );
  }

  const milestones = [...new Set(items.map((i) => i.milestone))];

  return (
    <div className="space-y-5">
      <p className="flex items-start gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs leading-relaxed text-zinc-400">
        <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        Auto-drafted marketing for this tournament. Edit the copy, toggle items on/off — items
        marked auto-fire go out when the tournament hits that stage; the rest have a Send-now
        button. Pushes go to all app devices; banners appear on the home screens.
      </p>
      {error && <p className="text-sm text-red-400">{error}</p>}

      {milestones.map((ms) => (
        <div key={ms}>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
            {MILESTONE_LABEL[ms] || ms}
          </h4>
          {/* The hour and the copy it sends are one decision, so the
              switch sits with the lines rather than in the wizard. */}
          {ms === "REG_DRIVE" && <RegDrivePanel tournamentId={tournamentId} />}
          <div className="space-y-2">
            {items
              .filter((i) => i.milestone === ms)
              .map((item) => {
                const e = edits[item.id] || { title: item.title, body: item.body || "" };
                const sent = item.status === "SENT";
                return (
                  <div key={item.id} className={`rounded-xl border p-3.5 ${sent ? "border-emerald-500/25 bg-emerald-500/[0.04]" : "border-zinc-800 bg-zinc-900"}`}>
                    <div className="flex items-center gap-2">
                      {item.kind === "PUSH" ? (
                        <Bell className="h-4 w-4 text-sky-400" />
                      ) : (
                        <ImageIcon className="h-4 w-4 text-violet-400" />
                      )}
                      <span className="text-xs font-medium text-zinc-400">{item.kind}</span>
                      {sent ? (
                        <span className="flex items-center gap-1 text-xs text-emerald-400">
                          <Check className="h-3 w-3" /> Sent
                          {item.sentAt && ` · ${new Date(item.sentAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}`}
                        </span>
                      ) : item.status === "SKIPPED" ? (
                        <span className="text-xs text-amber-400">Skipped (banner needs an image — edit to re-arm)</span>
                      ) : null}
                      <div className="ml-auto flex items-center gap-2">
                        {!sent && (
                          <>
                            <label className="flex items-center gap-1.5 text-xs text-zinc-400">
                              <input
                                type="checkbox"
                                className="h-3.5 w-3.5 accent-emerald-500"
                                checked={item.enabled}
                                onChange={(ev) => save(item, ev.target.checked)}
                              />
                              On
                            </label>
                            <button
                              onClick={() => sendNow(item)}
                              disabled={busy === `send-${item.id}` || !item.enabled}
                              className="flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2.5 py-1.5 text-xs text-emerald-400 hover:bg-emerald-600/10 disabled:opacity-40"
                            >
                              {busy === `send-${item.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                              Send now
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {!sent && (
                      <div className="mt-2.5 space-y-2">
                        <input
                          className={inputCls}
                          value={e.title}
                          onChange={(ev) => setEdits((s) => ({ ...s, [item.id]: { ...e, title: ev.target.value } }))}
                          onBlur={() => (edits[item.id] ? save(item) : undefined)}
                        />
                        {item.kind === "PUSH" && (
                          <textarea
                            className={inputCls}
                            rows={2}
                            value={e.body}
                            onChange={(ev) => setEdits((s) => ({ ...s, [item.id]: { ...e, body: ev.target.value } }))}
                            onBlur={() => (edits[item.id] ? save(item) : undefined)}
                          />
                        )}
                      </div>
                    )}
                    {sent && (
                      <p className="mt-2 text-sm text-zinc-300">
                        <span className="font-medium text-white">{item.title}</span>
                        {item.body && <span className="text-zinc-400"> — {item.body}</span>}
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      ))}
    </div>
  );
}
