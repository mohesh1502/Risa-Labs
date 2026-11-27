/** Single write endpoint. Every action is validated, audited and workspace-scoped. */
import { json, fail, readJson, requireString, requireInt, BadRequest } from '@/lib/api';
import {
  createTask, updateTask, deleteTask, executeApprovedTask, executeApprovedTransfer,
  rejectApproval, createApproval, budgetStateHash, upsertCampaign, addCheckin, addDailyMetric,
  addRegistrationStatus, addPersonAndRegistration, resetSandbox, recordExperimentDecision,
} from '@/lib/actions';
import { simulateTransfer } from '@/lib/metrics/budget';
import { listWorkspaces } from '@/lib/workspaces';

export const dynamic = 'force-dynamic';

interface Body { action?: string; ws?: string; [k: string]: unknown }

function ws(body: Body): string {
  const v = requireString(body.ws, 'ws');
  if (!listWorkspaces().some((w) => w.ws === v)) throw new BadRequest(`Unknown workspace "${v}".`);
  return v;
}

export async function POST(req: Request) {
  try {
    const body = await readJson<Body>(req);
    const action = requireString(body.action, 'action');

    switch (action) {
      // ----------------------------------------------------------- tasks
      case 'task.create': {
        const r = createTask({
          ws: ws(body),
          title: requireString(body.title, 'title'),
          description: (body.description as string) ?? null,
          ownerId: (body.ownerId as string) || null,
          campaignId: (body.campaignId as string) || null,
          dueDate: (body.dueDate as string) || null,
          priority: body.priority as never,
          status: body.status as never,
          origin: 'human',
        });
        return r.ok ? json({ ok: true, task: r.task }) : json({ ok: false, errors: r.errors }, { status: 400 });
      }
      case 'task.update': {
        const r = updateTask(ws(body), requireString(body.id, 'id'), {
          title: body.title as string | undefined,
          description: body.description as string | undefined,
          ownerId: body.ownerId as string | undefined,
          campaignId: body.campaignId as string | undefined,
          dueDate: body.dueDate as string | undefined,
          priority: body.priority as never,
          status: body.status as never,
        });
        return r.ok ? json({ ok: true, task: r.task }) : json({ ok: false, errors: r.errors }, { status: 400 });
      }
      case 'task.delete': {
        const r = deleteTask(ws(body), requireString(body.id, 'id'));
        return json({ ok: r.ok, message: r.message }, { status: r.ok ? 200 : 404 });
      }

      // ------------------------------------------------------ approvals
      case 'approval.approve': {
        const token = requireString(body.token, 'token');
        const kind = requireString(body.kind, 'kind');
        if (kind === 'create_task') {
          const r = executeApprovedTask(token);
          return json({ ok: true, created: r.created, task: r.task });
        }
        if (kind === 'budget_transfer') {
          const r = executeApprovedTransfer(token);
          return json({ ok: true, created: r.created, transferId: r.id, simulation: r.simulation });
        }
        throw new BadRequest(`Unsupported approval kind "${kind}".`);
      }
      case 'approval.dismiss': {
        const r = rejectApproval(requireString(body.token, 'token'));
        return json({ ok: r.ok, message: r.message }, { status: r.ok ? 200 : 409 });
      }

      // --------------------------------------------------------- budget
      case 'budget.simulate': {
        const w = ws(body);
        return json({
          ok: true,
          simulation: simulateTransfer({
            ws: w,
            asOf: requireString(body.asOf, 'asOf'),
            fromCampaignId: requireString(body.fromCampaignId, 'fromCampaignId'),
            toCampaignId: requireString(body.toCampaignId, 'toCampaignId'),
            amountInr: requireInt(body.amountInr, 'amountInr'),
          }),
        });
      }
      case 'budget.propose': {
        const w = ws(body);
        const asOf = requireString(body.asOf, 'asOf');
        const proposal = {
          asOf,
          fromCampaignId: requireString(body.fromCampaignId, 'fromCampaignId'),
          toCampaignId: requireString(body.toCampaignId, 'toCampaignId'),
          amountInr: requireInt(body.amountInr, 'amountInr'),
        };
        const sim = simulateTransfer({ ws: w, ...proposal });
        if (!sim.valid) return json({ ok: false, errors: sim.errors, simulation: sim }, { status: 400 });
        const approval = createApproval(w, 'budget_transfer', proposal, budgetStateHash(w, asOf));
        return json({ ok: true, token: approval.token, simulation: sim });
      }

      // ------------------------------------------------------ campaigns
      case 'campaign.save': {
        const r = upsertCampaign(ws(body), (body.campaignId as string) || null, {
          campaignName: body.campaignName as string | undefined,
          channel: body.channel as string | undefined,
          ownerId: body.ownerId as string | undefined,
          status: body.status as never,
          allocatedInr: body.allocatedInr === undefined ? undefined : requireInt(body.allocatedInr, 'allocatedInr'),
          committedInr: body.committedInr === undefined ? undefined : requireInt(body.committedInr, 'committedInr'),
          goalProspects: body.goalProspects === undefined ? undefined : requireInt(body.goalProspects, 'goalProspects'),
          goalRegistrations: body.goalRegistrations === undefined ? undefined : requireInt(body.goalRegistrations, 'goalRegistrations'),
          goalAttendees: body.goalAttendees === undefined ? undefined : requireInt(body.goalAttendees, 'goalAttendees'),
          plannedStart: body.plannedStart as string | undefined,
          plannedEnd: body.plannedEnd as string | undefined,
          notes: body.notes as string | undefined,
        });
        return r.ok ? json({ ok: true, campaignId: r.campaignId }) : json({ ok: false, errors: r.errors }, { status: 400 });
      }

      // -------------------------------------------------------- records
      case 'record.checkin': {
        const r = addCheckin(ws(body), {
          eventId: (body.eventId as string) || undefined,
          personId: requireString(body.personId, 'personId'),
          date: requireString(body.date, 'date'),
          result: body.result as never,
          verification: body.verification as never,
          source: body.source as never,
        });
        return r.ok ? json(r) : json({ ok: false, errors: (r as { errors: string[] }).errors }, { status: 400 });
      }
      case 'record.daily': {
        const r = addDailyMetric(ws(body), {
          activityId: (body.activityId as string) || undefined,
          campaignId: requireString(body.campaignId, 'campaignId'),
          date: requireString(body.date, 'date'),
          impressions: body.impressions === undefined ? undefined : requireInt(body.impressions, 'impressions'),
          clicks: body.clicks === undefined ? undefined : requireInt(body.clicks, 'clicks'),
          reportedReach: body.reportedReach === undefined ? undefined : requireInt(body.reportedReach, 'reportedReach'),
          landingSessions: body.landingSessions === undefined ? undefined : requireInt(body.landingSessions, 'landingSessions'),
          registrationStarts: body.registrationStarts === undefined ? undefined : requireInt(body.registrationStarts, 'registrationStarts'),
          spendInr: body.spendInr === undefined ? undefined : requireInt(body.spendInr, 'spendInr'),
          platform: body.platform as string | undefined,
        });
        return r.ok ? json(r) : json({ ok: false, errors: (r as { errors: string[] }).errors }, { status: 400 });
      }
      case 'record.status': {
        const r = addRegistrationStatus(ws(body), {
          registrationId: requireString(body.registrationId, 'registrationId'),
          status: requireString(body.status, 'status') as never,
          effectiveDate: requireString(body.effectiveDate, 'effectiveDate'),
        });
        return r.ok ? json(r) : json({ ok: false, errors: (r as { errors: string[] }).errors }, { status: 400 });
      }
      case 'record.person': {
        const r = addPersonAndRegistration(ws(body), {
          personName: requireString(body.personName, 'personName'),
          personType: body.personType as never,
          campaignId: requireString(body.campaignId, 'campaignId'),
          firstSeenDate: requireString(body.firstSeenDate, 'firstSeenDate'),
          register: body.register !== false,
        });
        return r.ok ? json(r) : json({ ok: false, errors: (r as { errors: string[] }).errors }, { status: 400 });
      }

      // ---------------------------------------------------- experiments
      case 'experiment.decide': {
        const r = recordExperimentDecision(
          ws(body),
          requireString(body.experimentId, 'experimentId'),
          requireString(body.decision, 'decision') as never,
          requireString(body.rationale, 'rationale'),
        );
        return r.ok ? json({ ok: true }) : json({ ok: false, errors: r.errors }, { status: 400 });
      }

      // ---------------------------------------------------------- reset
      case 'sandbox.reset': {
        const r = resetSandbox();
        return json({ ok: r.ok, message: r.message, counts: r.counts }, { status: r.ok ? 200 : 400 });
      }

      default:
        throw new BadRequest(`Unknown action "${action}".`);
    }
  } catch (err) {
    return fail(err);
  }
}
