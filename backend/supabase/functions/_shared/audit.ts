import { getServiceClient } from "./supabase.ts";
import type { Viewer } from "./tiers/types.ts";

export interface AuditInput {
  viewer: Viewer;
  endpoint: string;
  action: string;
  tier?: string | null;
  memoryId?: string | null;
  status?: "ok" | "error";
  detail?: Record<string, unknown>;
}

export async function logAudit(input: AuditInput): Promise<void> {
  try {
    const supabase = getServiceClient();
    const { error } = await supabase.from("audit_log").insert({
      owner_id: input.viewer.ownerId,
      agent_id: input.viewer.agentId,
      actor_type: input.viewer.isAdmin ? "admin" : "agent",
      endpoint: input.endpoint,
      action: input.action,
      tier: input.tier ?? null,
      memory_id: input.memoryId ?? null,
      status: input.status ?? "ok",
      detail: input.detail ?? {},
    });
    if (error) console.error("[audit] insert failed:", error.message);
  } catch (err) {
    console.error("[audit] insert threw:", err);
  }
}
