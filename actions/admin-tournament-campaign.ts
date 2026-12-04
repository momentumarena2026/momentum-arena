"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { fireMilestone, draftCampaign } from "@/lib/tournament-campaign";
// The TYPE lives in the plain lib module, never here: every export of a
// "use server" file is compiled into a server-action reference — including
// a bare type export — which produces a runtime export that does not
// exist. TypeScript erases it, so it fails at build/render and never at
// `tsc`. Same reason TournamentWizardInput is not re-exported from
// actions/admin-tournaments.ts.
import type { RegDriveSettings } from "@/lib/tournament-reg-drive";

async function gate() {
  return requireAdmin("MANAGE_TOURNAMENTS");
}

export async function listCampaignItems(tournamentId: string) {
  await gate();
  await draftCampaign(tournamentId).catch(() => {}); // backfill older tournaments
  return db.tournamentCampaignItem.findMany({
    where: { tournamentId },
    orderBy: [{ milestone: "asc" }, { kind: "asc" }],
  });
}

const editSchema = z.object({
  title: z.string().trim().min(1).max(100),
  body: z.string().trim().max(500).optional(),
  enabled: z.boolean(),
});

export async function updateCampaignItem(
  itemId: string,
  input: unknown
): Promise<{ success: boolean; error?: string }> {
  await gate();
  const parsed = editSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid" };
  }
  const item = await db.tournamentCampaignItem.findUnique({
    where: { id: itemId },
    select: { tournamentId: true, status: true },
  });
  if (!item) return { success: false, error: "Item not found" };
  await db.tournamentCampaignItem.update({
    where: { id: itemId },
    data: {
      title: parsed.data.title,
      body: parsed.data.body || null,
      enabled: parsed.data.enabled,
      // Editing a skipped banner re-arms it (e.g. after adding an image).
      status: item.status === "SKIPPED" ? "DRAFT" : item.status,
    },
  });
  revalidatePath(`/admin/tournaments/${item.tournamentId}`);
  return { success: true };
}

/** Manual "Send now" for a single item's milestone entry. */
export async function sendCampaignItemNow(
  itemId: string
): Promise<{ success: boolean; error?: string }> {
  await gate();
  const item = await db.tournamentCampaignItem.findUnique({
    where: { id: itemId },
    select: { id: true, tournamentId: true, milestone: true, kind: true, status: true, enabled: true, recurring: true },
  });
  if (!item) return { success: false, error: "Item not found" };
  // A recurring drive line is not a thing you fire. fireMilestone
  // filters them out, so without this the button would park its
  // siblings, send nothing and report "check the item (banner needs an
  // image)" — a confusing answer to a reasonable click.
  if (item.recurring) {
    return {
      success: false,
      error: "This line belongs to the daily registration drive — the cron sends it. Switch it off here to take it out of the rotation.",
    };
  }
  if (item.status === "SENT") return { success: false, error: "Already sent" };
  if (!item.enabled) return { success: false, error: "Enable the item first" };

  // Fire just this item: temporarily scope by marking others of the
  // milestone untouched — fireMilestone only touches DRAFT/SCHEDULED
  // enabled items, so isolate by re-checking after.
  const before = await db.tournamentCampaignItem.findMany({
    where: {
      tournamentId: item.tournamentId,
      milestone: item.milestone,
      id: { not: item.id },
      status: { in: ["DRAFT", "SCHEDULED"] },
      enabled: true,
    },
    select: { id: true },
  });
  // Park siblings so only this item fires.
  await db.tournamentCampaignItem.updateMany({
    where: { id: { in: before.map((x) => x.id) } },
    data: { status: "PARKED" },
  });
  const res = await fireMilestone(item.tournamentId, item.milestone);
  await db.tournamentCampaignItem.updateMany({
    where: { id: { in: before.map((x) => x.id) } },
    data: { status: "DRAFT" },
  });
  revalidatePath(`/admin/tournaments/${item.tournamentId}`);
  if (res.fired === 0) {
    return { success: false, error: "Nothing sent — check the item (banner needs an image)" };
  }
  return { success: true };
}

// ── The registration drive's own settings ────────────────────────────
//
// `regDriveEnabled` and `regDriveHourIST` had no writer anywhere in the
// app: the create/edit wizard does not carry them, so every tournament
// ever made sat on the schema default and the only way to move one was
// a script against the database.
//
// They live here rather than in the wizard because the hour and the
// copy it sends are one decision — the drive's lines are edited a few
// inches below this panel — and because the wizard is already long
// enough that a field used once per tournament would be noise in it.
//
// `driveSettingsRefusal` already existed, fully tested, with no caller.
// It was written for this screen.

const driveSettingsSchema = z.object({
  enabled: z.boolean(),
  hourIST: z.number().int().min(0).max(23),
});

export async function getRegDriveSettings(
  tournamentId: string
): Promise<RegDriveSettings> {
  await gate();
  const t = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: {
      status: true,
      regDriveEnabled: true,
      regDriveHourIST: true,
      regCloseAt: true,
      totalTeams: true,
    },
  });
  if (!t) throw new Error("Tournament not found");

  const [settings, confirmedTeams, pendingTeams, enabledLines] = await Promise.all([
    db.dailyPushSettings.findUnique({ where: { id: "singleton" } }),
    db.tournamentTeam.count({ where: { tournamentId, status: "CONFIRMED" } }),
    db.tournamentTeam.count({ where: { tournamentId, status: "PENDING_PAYMENT" } }),
    db.tournamentCampaignItem.count({
      where: { tournamentId, recurring: true, kind: "PUSH", enabled: true },
    }),
  ]);

  const { driveRefusal, driveSendTimeToday } = await import("@/lib/tournament-reg-drive");
  const refusal = driveRefusal(
    {
      status: t.status,
      regDriveEnabled: t.regDriveEnabled,
      regDriveHourIST: t.regDriveHourIST,
      regCloseAt: t.regCloseAt,
      totalTeams: t.totalTeams,
      confirmedTeams,
      pendingTeams,
      enabledLines,
    },
    driveSendTimeToday(t.regDriveHourIST, new Date())
  );

  return {
    enabled: t.regDriveEnabled,
    hourIST: t.regDriveHourIST,
    status: t.status,
    quietFromHour: settings?.quietFromHour ?? 22,
    quietToHour: settings?.quietToHour ?? 8,
    dailyPushHourIST: settings?.sendHourIST ?? 19,
    dailyPushEnabled: settings?.enabled ?? false,
    confirmedTeams,
    totalTeams: t.totalTeams,
    enabledLines,
    refusal,
  };
}

export async function updateRegDriveSettings(
  tournamentId: string,
  input: unknown
): Promise<{ success: boolean; error?: string }> {
  await gate();
  const parsed = driveSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || "Invalid data" };
  }
  const { enabled, hourIST } = parsed.data;

  // Quiet hours belong to the daily push's settings row; the drive
  // borrows them rather than keeping a second copy that could drift.
  const settings = await db.dailyPushSettings.findUnique({
    where: { id: "singleton" },
    select: { quietFromHour: true, quietToHour: true },
  });
  const { driveSettingsRefusal } = await import("@/lib/tournament-reg-drive");
  const refusal = driveSettingsRefusal(hourIST, {
    quietFromHour: settings?.quietFromHour ?? 22,
    quietToHour: settings?.quietToHour ?? 8,
  });
  // Refused even when the drive is being switched OFF: saving an hour
  // that can never fire would sit there looking configured until
  // somebody switched it on months later and wondered why.
  if (refusal) return { success: false, error: refusal };

  await db.tournament.update({
    where: { id: tournamentId },
    data: { regDriveEnabled: enabled, regDriveHourIST: hourIST },
  });
  revalidatePath(`/admin/tournaments/${tournamentId}`);
  return { success: true };
}
