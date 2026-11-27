import { loadEnv } from '../src/lib/env.js';
loadEnv();
import { runCopilot } from '../src/lib/ai/copilot.js';
import { providerStatus } from '../src/lib/ai/providers.js';

async function main() {
  const q = process.argv[2] ?? 'How many unique verified external visitors did we have by the end of 12 April 2025?';
  const ws = process.argv[3] ?? 'baseline_2025';
  const asOf = process.argv[4] ?? '2025-04-20';
  console.log('provider:', JSON.stringify(providerStatus()));
  const r = await runCopilot({ ws, asOf, message: q });
  console.log('--- ok:', r.ok, r.error ?? '', 'calls:', r.toolCallCount);
  console.log('--- tools:', r.evidence.map((e) => `${e.tool}${e.ok ? '' : '(FAIL:' + e.error + ')'}`).join(', '));
  console.log('--- answer ---');
  console.log(r.text);
  if (r.approvals.length) console.log('--- approvals:', JSON.stringify(r.approvals.map((a) => a.summary)));
  if (r.injectionFlags) console.log('--- flags:', r.injectionFlags);
}
main().catch((e) => { console.error('FAILED', e); process.exit(1); });
