export interface EntrySnapshotLite {
  id: string;
  status: string;
  clarifications?: Array<{ question?: string }>;
}

export interface ClarificationPushPayload {
  title: string;
  body: string;
  data: {
    type: "needs_clarification";
    entryId: string;
  };
}

export function buildClarificationNotification(
  before: EntrySnapshotLite | undefined,
  after: EntrySnapshotLite | undefined,
): ClarificationPushPayload | null {
  if (!after || after.status !== "needs_clarification") {
    return null;
  }
  if (before?.status === "needs_clarification") {
    return null;
  }
  const firstQuestion = after.clarifications?.[0]?.question?.trim();
  return {
    title: "DishSense needs a quick detail",
    body: firstQuestion || "Tap to answer a quick question so your meal log can finish.",
    data: {
      type: "needs_clarification",
      entryId: after.id,
    },
  };
}
