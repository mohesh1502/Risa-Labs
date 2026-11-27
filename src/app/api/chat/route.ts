import { json, fail, readJson, requireString, BadRequest } from '@/lib/api';
import { runCopilot } from '@/lib/ai/copilot';
import { listWorkspaces } from '@/lib/workspaces';
import type { ChatTurn } from '@/lib/ai/providers';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

interface Body {
  ws?: string;
  asOf?: string;
  campaignIds?: string[];
  message?: string;
  history?: ChatTurn[];
}

export async function POST(req: Request) {
  try {
    const body = await readJson<Body>(req);
    const ws = requireString(body.ws, 'ws');
    if (!listWorkspaces().some((w) => w.ws === ws)) throw new BadRequest(`Unknown workspace "${ws}".`);
    const asOf = requireString(body.asOf, 'asOf');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new BadRequest('asOf must be YYYY-MM-DD.');

    const history = Array.isArray(body.history)
      ? body.history
        .filter((t): t is ChatTurn =>
          !!t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
        .slice(-8)
        .map((t) => ({ role: t.role, content: t.content.slice(0, 4000) }))
      : [];

    const res = await runCopilot({
      ws,
      asOf,
      campaignIds: Array.isArray(body.campaignIds) ? body.campaignIds.filter((c) => typeof c === 'string') : undefined,
      message: requireString(body.message, 'message'),
      history,
    });
    return json(res);
  } catch (err) {
    return fail(err);
  }
}
