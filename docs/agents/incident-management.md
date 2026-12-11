# Production Incident Management

## Applicability and triage

- Apply this process proportionately to incidents affecting availability, correctness, performance, data integrity, privacy or security in deployed products. Reuse the project's approved operational procedures; do not mandate a particular hosting platform, monitoring provider, organizational structure or incident-response tool.
- Identify the affected product, environment, service, observation time and time zone, symptoms, affected journeys and known or suspected impact. Determine the possible blast radius, including shared services and other products. Report urgent safety, security or data-integrity risks promptly; distinguish confirmed impact from uncertainty. Follow [GitHub Issue Management](github-issues.md) for issue ownership, priority and status.
- Identify the accountable operator and relevant service owners. Coordinate concurrent responders and deployments to avoid conflicting changes. Urgency is not authorization for production writes.

## Read-only investigation

- Start with authorized, minimally invasive read-only checks. Verify the actual host, environment, application and scope before accessing evidence or executing commands. Even diagnostic requests can consume resources or expose private data; bound their frequency, duration and output.
- Establish the actual running application release and source revision, selected artifact, installed/effective infrastructure revision or managed-provider deployment and configuration, and relevant dependency state. Distinguish Git source, delivered revision, active selection and effective runtime; identify drift and recent changes without silently correcting them. Record unknown identities explicitly. Follow [Build and Runtime](build.md) and the project's approved deployment and infrastructure procedures.
- Inspect relevant existing health signals, processes, resource metrics, logs, traces and client/network diagnostics as applicable. Correlate observations in the same time window across affected boundaries, using safe request identifiers where available; compare successful and failed cases. Preserve relevant evidence before disruptive actions when safe. Missing logs or sampled telemetry do not prove absence of a failure.
- Minimize and sanitize evidence at the source. Do not collect credentials, private payloads, raw sensitive HAR files or unrelated user records for convenience, or disclose them in issues, chat, logs or external tools. Follow [Application Security](security.md) and [Database Configuration and Operations](database.md); real database access and sensitive diagnostics require their applicable authorization. Use controlled synthetic reproduction outside production where feasible; do not conduct unapproved load or fault-injection tests on live systems.

## Diagnosis and containment

- Distinguish observations, hypotheses, evidence-supported causes and contributing conditions. State what a diagnostic can establish, compare plausible explanations and identify the failing boundary where possible. Temporal correlation alone is not causation; a prior similar incident does not establish the current cause.
- Do not blindly restart services, change protocols, increase timeouts or rate limits, disable protections or mask failures with retries. Propose the smallest justified containment or recovery, including a temporary halt to an affected unsafe operation when necessary. Urgent containment need not wait for a complete root-cause analysis.
- Before any state-changing production action, identify the exact target, proposed action or revision, expected impact, risks, prerequisites, stop/rollback criteria and verification. Obtain explicit authorization or follow an existing approved incident procedure whose authorization covers the exact action and target. Read-only access does not grant remediation authority. Coordinate shared infrastructure changes with its owner; protect unrelated services and preserve least privilege.
- Use existing validated deployment, configuration and database workflows. Check compatibility between the application, infrastructure, schema and data before rollback; meet applicable backup and restore gates. Do not automatically roll back data/schema with an application release, improvise deployment pointers, retry ambiguous writes or clear failed/pending states to hide errors. Stop and retain evidence if recovery is ambiguous or fails; escalate for an approved recovery decision.
- Record any separately authorized emergency change and reconcile it with reviewed source and revision procedures. Do not silently leave drift or treat a hotfix on a live server as the canonical configuration.

## Recovery verification

- Distinguish containment, restored service, permanent correction and verified resolution. Check actual running identity and effective configuration, applicable readiness/dependency health, representative affected journeys, completeness and integrity of required data, and preservation of relevant security boundaries. Verify neighboring/shared services when applicable.
- Compare against the expected baseline and observe recurrence over a bounded, representative interval agreed for the actual incident. Use applicable regression and negative tests under [Testing](testing.md). Live checks require appropriate scope and authorization; use isolated environments for disruptive experiments.
- HTTP success, a green process, a successful restart or rollback, a merged PR or a cleared alert alone does not establish resolution. Report actual evidence and remaining uncertainty. Escalate if affected behavior remains unsafe, recovery cannot be verified or symptoms recur; do not declare success merely because the immediate symptom disappeared.

## Incident record and prevention

- Keep a concise sanitized timeline, affected identities, actual commands/results, decisions, impact, unresolved questions and verification in the existing issue or a restricted evidence record with safe references. Keep project-specific commands in the applicable runbook; do not add event history to README or reusable agent rules.
- For significant incidents, produce a proportionate, blameless root-cause analysis (RCA) or postmortem: impact, timeline, detection, evidence-supported causes and contributing factors (explicitly mark undetermined causes), mitigation, verification, residual risks and actionable prevention with owners. Link follow-up work to existing issues; do not create duplicate tasks or a mandatory separate diary.
- Improve applicable prevention, monitoring, recovery procedures or regression coverage based on evidence and owner-approved scope. A recurrence-prevention change may be tracked separately from restoration. Do not claim a permanent fix from mitigation alone. Follow [GitHub Issue Management](github-issues.md) for acceptance and closure, and [Architecture and Module Boundaries](architecture.md) for significant architecture decisions.

## References

Use these sources as engineering guidance, not a mandatory organizational model or certification.

- [Google SRE — Managing Incidents](https://sre.google/sre-book/managing-incidents/)
- [Google SRE Workbook — Incident Response](https://sre.google/workbook/incident-response/)
- [Google SRE — Postmortem Culture](https://sre.google/sre-book/postmortem-culture/)
- [NIST SP 800-61 Rev. 3 — Cybersecurity incident response](https://csrc.nist.gov/pubs/sp/800/61/r3/final)
