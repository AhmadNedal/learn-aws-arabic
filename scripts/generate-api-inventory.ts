/**
 * Generates docs/cloud-intelligence/AWS_API_INVENTORY.md from worker/cloud/api-inventory.ts.
 * Usage: node --experimental-strip-types scripts/generate-api-inventory.ts
 * A test fails when the committed document differs from this output.
 */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { AWS_API_INVENTORY, DEFAULT_PROFILES, NON_COLLECTOR_PROFILE } from '../worker/cloud/api-inventory.ts'
import { COLLECTORS } from '../worker/cloud/collectors/registry.ts'
import { DATA_DENY_ACTIONS, SENSITIVE_METADATA_ACTIONS } from '../worker/cloud/permissions.ts'

export function renderInventory(): string {
  const rows = AWS_API_INVENTORY.map((e) => {
    const profile = COLLECTORS.find((c) => c.id === e.usedBy)?.profile ?? NON_COLLECTOR_PROFILE[e.usedBy] ?? null
    const byDefault = profile === null ? 'platform' : DEFAULT_PROFILES.includes(profile) ? 'yes' : 'no (opt-in)'
    const scrub = e.scrubbed?.length ? `yes; removes ${e.scrubbed.map((k) => `\`${k}\``).join(', ')}` : 'yes; nothing to remove'
    return `| ${e.client}:${e.command} | \`${e.action}\` | ${e.usedBy} | ${profile ?? '-'} | ${byDefault} | ${profile === 'workload' ? 'yes' : 'no'} | ${e.sensitivity} | ${scrub} | ${e.note ?? ''} |`
  })
  const count = (s: string) => AWS_API_INVENTORY.filter((e) => e.sensitivity === s).length
  return `# AWS API inventory

Generated from \`worker/cloud/api-inventory.ts\` by \`scripts/generate-api-inventory.ts\`. Do not edit by hand: \`test/cloud/permissions-audit.test.ts\`
fails when this file and the code disagree, when the code constructs an SDK command that is not listed, or when the generated IAM policy
grants an API to a profile that does not use it.

${AWS_API_INVENTORY.length} APIs: ${count('config')} configuration only, ${count('personal')} that can return personal data, ${count('secrets')} that can return
application secrets, ${count('financial')} billing, ${count('credentials')} credential (platform STS).

Columns:

- **Profile**: the permission profile whose collector calls the API. The template grants the action only when that profile is selected.
- **Default**: whether the profile is pre-selected in the connection wizard (${DEFAULT_PROFILES.join(', ')}).
- **Workload**: whether the API is only available with the opt-in \`workload\` profile. Without it the template explicitly denies
  ${SENSITIVE_METADATA_ACTIONS.map((a) => `\`${a}\``).join(', ')}.
- **Response may contain**: the most sensitive class of data the AWS response can carry (see the type \`Sensitivity\`).
- **Sanitized before processing**: every SDK client is built by \`makeClient\`, whose \`send()\` runs \`scrubResponse\` on the parsed
  response before any collector code receives it (collectors cannot construct clients themselves; tested). The column names the keys
  that are removed for that API. A persistence guard (\`stripForbiddenKeys\`) runs again on every normalized config before it is stored.

| API | IAM action | Used by | Profile | Default | Workload | Response may contain | Sanitized before processing | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}

## Explicit denies in every template

${DATA_DENY_ACTIONS.map((a) => `\`${a}\``).join(', ')}, and \`apigateway:GET\` on API keys, exports and domain names.

## Secret-bearing APIs that are enabled by default

${AWS_API_INVENTORY.filter((e) => e.sensitivity === 'secrets')
  .filter((e) => {
    const p = COLLECTORS.find((c) => c.id === e.usedBy)?.profile
    return p && DEFAULT_PROFILES.includes(p)
  })
  .map((e) => `- ${e.client}:${e.command} (\`${e.action}\`): ${e.note ?? ''}`)
  .join('\n')}

IAM cannot filter response fields, so for these APIs the values reach Worker memory and are removed on receipt. Moving them behind the
opt-in \`workload\` profile would remove that exposure at the cost of the related default inventory; that is an owner decision recorded
in PRODUCTION_READINESS_AUDIT.md.
`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('../docs/cloud-intelligence/AWS_API_INVENTORY.md', import.meta.url), renderInventory())
  process.stderr.write(`wrote ${AWS_API_INVENTORY.length} APIs\n`)
}
