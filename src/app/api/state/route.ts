import { json, fail } from '@/lib/api';
import { listWorkspaces } from '@/lib/workspaces';
import { providerStatus } from '@/lib/ai/providers';
import { baselineIsProtected } from '@/lib/actions';
import { isInitialised, baselineLocked, get } from '@/db/client';
import { SUGGESTED_QUESTIONS } from '@/lib/ai/copilot';
import { EVENT_2027 } from '@/lib/plan';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    if (!isInitialised()) {
      return json({
        initialised: false,
        message: 'Database not initialised. Run "npm run setup" in the project root, then reload.',
      });
    }
    const ai = providerStatus();
    return json({
      initialised: true,
      workspaces: listWorkspaces().map((w) => ({
        ws: w.ws,
        label: w.label,
        kind: w.kind,
        dataClass: w.data_class,
        dataNote: w.data_note,
        eventName: w.event_name,
        historyStart: w.history_start,
        historyEnd: w.history_end,
        eventStartsAt: w.event_starts_at,
        eventEndsAt: w.event_ends_at,
        defaultAsOf: w.default_as_of,
        immutable: !!w.immutable,
        resettable: !!w.resettable,
        currency: w.currency,
        timezone: w.timezone,
        seededFrom: w.seeded_from,
      })),
      ai: {
        enabled: ai.enabled,
        provider: ai.provider,
        model: ai.model,
        reason: ai.reason,
        setup: ai.setup,
        available: ai.available,
      },
      suggestedQuestions: SUGGESTED_QUESTIONS,
      baseline: { ...baselineIsProtected(), dbTriggersLocked: baselineLocked() },
      source: {
        sha256: get<{ value: string }>("SELECT value FROM settings WHERE key='source.sha256'")?.value ?? null,
        file: get<{ value: string }>("SELECT value FROM settings WHERE key='source.file'")?.value ?? null,
        importedAt: get<{ value: string }>("SELECT value FROM settings WHERE key='import.finished_at'")?.value ?? null,
      },
      event2027: EVENT_2027,
    });
  } catch (err) {
    return fail(err);
  }
}
