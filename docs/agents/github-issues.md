# GitHub Issues & Project Management

## General Rules

- GitHub Issues are the authoritative work items with shared metadata and native issue statuses; GitHub Projects hold the manual product roadmap, synchronized status options and the local Blocked status.
- The agent MUST inspect existing issues, dependencies, relevant documentation and repository conventions before creating or modifying an issue. Use the appropriate repository based on task ownership; never create duplicates.
- Each issue MUST represent one logically coherent, verifiable outcome. Decompose large tasks into independently reviewable sub-issues; investigate an uncertain problem before proposing a fix.
- Follow KISS, YAGNI and Minimum Sufficient Work. Do not invent requirements, dependencies, priorities, deadlines or technical facts.
- Issue creation, backlog review and audit-only authorization do not authorize implementation or operational changes.

## SMART and Definition of Ready

Every significant feature, bug fix, refactor, architecture, security or migration task MUST satisfy SMART:

- **Specific:** define the problem or need, intended outcome, scope and out-of-scope boundaries.
- **Measurable:** define observable acceptance criteria, each with an unambiguous PASS or FAIL condition.
- **Achievable:** identify prerequisites, dependencies, resources, risks and constraints.
- **Relevant:** explain the product, user, engineering or release need.
- **Time-bound:** specify a real approved deadline, milestone or release gate if one exists; otherwise use `Date not set`. Never invent dates.

Before significant implementation, the objective and scope MUST be clear, acceptance criteria MUST be measurable and approved by the owner, dependencies and risks MUST be identified, and blocking decisions MUST be resolved. Small obvious tasks may use a concise statement of the objective and verifiable criteria.

Distinguish confirmed facts from hypotheses and proposed solutions. For bugs include evidence, reproduction steps and expected behavior where known. For authentication, authorization, privacy, security and data-related changes include applicable negative scenarios and safety constraints. Never expose secrets, credentials or sensitive data.

## Issue Format and Language

Use the mixed-language format for new issues and for approved revisions of open issues.

| Element                 | Language  | Purpose                                                                        |
| ----------------------- | --------- | ------------------------------------------------------------------------------ |
| Title                   | Ukrainian | Concise, concrete outcome without a type prefix                                |
| Мета                    | Ukrainian | Why the task matters and the intended outcome                                  |
| Опис проблеми           | Ukrainian | Factual context, current and expected behavior, or the new need                |
| Критерії приймання      | Ukrainian | Markdown checklist of verifiable outcomes                                      |
| Technical Specification | English   | Relevant scope, constraints, dependencies, testing and out-of-scope boundaries |

Use the separate Title field; do not repeat it in the Body. Keep technical names, code, API identifiers and library names unchanged. Link relevant issues, PRs, ADRs, documentation, evidence and decisions in the appropriate section. Do not duplicate mutable metadata (Type, Labels, Status, Priority, Start date, Project or roadmap order) in the body.

Canonical body template:

```markdown
## Мета

...

## Опис проблеми

...

## Критерії приймання

- [ ] ...
- [ ] ...

## Technical Specification

### Scope

...

### Constraints / Out of Scope

...

### Testing and Validation

...

### Dependencies and References

...
```

Use only relevant technical subsections; for small tasks, short technical requirements or an explicit N/A are sufficient. Audit and research criteria describe evidence and conclusions, not a promise of implementation. Do not silently remove, weaken or change approved scope or acceptance criteria; obtain owner approval for changes.

## Issue Type and Thematic Labels

Native GitHub Issue Type is the single source of truth for the primary classification. Each issue has exactly one Type from the approved account-level catalog.

| Type     | Purpose                                                                   |
| -------- | ------------------------------------------------------------------------- |
| Feature  | New functionality or significant expansion                                |
| Bug      | Correct a defect                                                          |
| Task     | Concrete work not covered by another type                                 |
| Audit    | Read-only inspection, analysis and findings                               |
| Research | Explore alternatives, a proof of concept or feasibility                   |
| Refactor | Improve internals without changing approved behavior                      |
| Security | Work whose primary objective is security                                  |
| DevOps   | Infrastructure, deployment and operational processes                      |
| Docs     | Documentation                                                             |
| Epic     | A large initiative with native sub-issues and its own acceptance criteria |

Labels MUST be thematic or stack-related (for example, frontend, backend, database, infrastructure, testing, safety). Apply only relevant existing labels. Security or safety may be thematic labels when the primary Type is Bug or another type. Do not duplicate the primary Type with a title prefix or a type-only label, or duplicate Priority or Status through labels when their authoritative fields exist. Type does not determine Priority.

When migrating an existing open issue, first assign and verify its native Type; only then remove the obsolete type prefix and type-only label (including a legacy documentation label for Docs), preserving thematic labels. Do not remove classification if Type is unavailable or disputed. If the authorized tool cannot set or verify native Type, report the limitation and temporarily preserve classification using a title prefix. Do not invent new types or mass-rewrite completed historical issues.

## Global Issue Fields

Define reusable issue metadata once at the owning account or organization level. Prefer global GitHub Issue fields over duplicate project-local custom fields; expose the same global fields as columns in each relevant Project.

| Field      | Type          | Meaning                                       |
| ---------- | ------------- | --------------------------------------------- |
| Priority   | Single-select | Owner-approved importance and urgency (P0–P3) |
| Start date | Date          | Actual first start of authorized work         |

Start date records the calendar date on which authorized work actually first starts, not a planned start or the date the issue was created. Leave it unset before work begins. When first moving an issue to In Progress because work has actually started, set Start date if empty. Use the actual local calendar date of the first start; never invent or backdate a value without evidence. An automatic status transition alone is not evidence that work started.

Preserve the original Start date through Blocked, In Review, rework, Done, reopening and returns to Todo or Backlog. Correct an inaccurate value only with owner approval and evidence. System Created and Closed dates remain separate.

The agent MUST set and verify Start date when first starting authorized work if the existing field is empty and authorized metadata access permits. For manual status changes, the owner sets the date manually. If the agent cannot write the native field, report the limitation and the remaining manual step. Do not introduce a custom workflow or automation solely to populate this field.

Use native system fields and relationships for Type, Status, Created, Closed, Parent issue, Sub-issues progress, Linked pull requests and issue dependencies; do not create custom duplicates. Roadmap order remains manual.

If a Project already has a duplicate local field, inspect existing values and migrate them to the approved global field only with owner authorization. Verify the values and their visibility before removing or hiding the obsolete field. Never delete fields or discard metadata without explicit approval.

## Priority

Priority represents importance and urgency, not execution order.

| Priority      | Meaning                                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| P0 — Critical | Critical defect, safety/data-loss risk, serious production blocker or mandatory release-safety prerequisite; requires immediate attention |
| P1 — High     | High business or technical importance, significant blocker or near-term release                                                           |
| P2 — Medium   | Normal planned work without an urgent blocker                                                                                             |
| P3 — Low      | Optional improvement or deferred work                                                                                                     |

The owner approves priority; the agent MAY propose it with evidence and reasoning. Do not assume impact or urgency, overwrite an existing priority, or assign a priority solely from Type. P0 warrants prompt review, not uncontrolled production changes.

## Status

Use the following seven options in the built-in Project Status field, in this order. Do not create a second Status field.

| Status      | Color  | Meaning                                                                                                      |
| ----------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| Backlog     | Gray   | Idea or work not yet sufficiently prepared or approved                                                       |
| Todo        | Blue   | Approved, ready to start; default Project option                                                             |
| In Progress | Yellow | Authorized implementation, audit or research has actually started                                            |
| Blocked     | Red    | Work cannot proceed until an actual dependency or other impediment is resolved                               |
| In Review   | Purple | Work is ready for review, verification or owner acceptance                                                   |
| Done        | Green  | Required criteria and verification are satisfied, the result is accepted and integrated as required by scope |
| Not Planned | Gray   | Explicitly cancelled or not selected for implementation                                                      |

Do not add Ready (duplicates Todo), Draft (use Backlog for unprepared issues or a native draft PR), or Duplicate as Project status options. If an issue is genuinely a duplicate, preserve the native closure reason and reference the canonical issue; do not represent it as completed work.

Issue state and Project status MUST reflect actual progress. A commit, open PR or merge alone does not prove completion. Deployment is required only when in scope. On review failure, return to In Progress (or Todo if stopped and replanned). When blocked, record the actual impediment and prior lifecycle stage; after resolution, restore the appropriate stage based on actual progress.

### Native Issue Status synchronization

Enable Sync with issue status. Matching Project options synchronize with the native issue status in both directions; matching status changes may close or reopen an issue. The options remain configured per Project. Blocked is intentionally Project-local and does not change the native status; a subsequent native change or workflow may overwrite it. Verify the Project status after applicable events and reconcile genuine blockers without inventing progress. If the feature is unavailable, preserve the approved Project options and report the limitation rather than creating duplicate fields.

GitHub may advance open issues automatically (for example, to In Review on linking a review-ready PR). Such transitions are not proof of verification or owner acceptance. Before setting Done or Not Planned, obtain explicit closure authorization; changing a synchronized option can close the issue even with Auto-close issue disabled. Reopening also requires authorization. If a native closure reason has no matching Project option, inspect the state and do not claim Done solely because the issue is closed.

See [native issue statuses](https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issue-statuses) and [built-in automations](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-built-in-automations).

## Repository-level issue auto-closure

- During repository setup, disable **Settings → General → Issues → Auto-close issues with merged linked pull requests**. This is independent of the Project workflow named Auto-close issue. Verify the setting in each repository before linking implementation PRs; if administration access is unavailable, ask the owner to verify it. Preserve native issue/PR links only where closure behavior is understood and approved. See [repository auto-closing settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-auto-closing-issues).

## GitHub Projects and Roadmap

- Use one GitHub Project per product. Reuse the approved reference implementation's existing Project as the configuration template; do not create a redundant template or a global execution queue. For a personal account, use Make a copy with draft issues excluded; for organizations, use the approved copy/template mechanism. Copy configuration, not work items. Verify fields, options, views, sync and workflows, reconnect only the new product's repositories and configure repository-specific auto-add filters; copied settings do not continuously synchronize with the source Project.
- Use a primary view named Roadmap with Table layout, filter `is:issue`, manual sorting, no grouping and no slicing. Enable hierarchy and agent sessions where available. Add only Issues as work items; show PRs through Linked pull requests rather than separate rows.
- Recommended column order: Type, Title, Priority, Status, Labels, Linked pull requests, Sub-issues progress, Created, Start date, Closed. Parent issue may be shown when needed; hierarchy provides parent/sub-issue context. Created and Closed are system facts; Assignees and Repository may be shown when needed. Hide Milestone by default; use it only for approved release/control gates, never to duplicate Epic.
- Keep completed items in the same list with their Done/closed state; no automatic archiving or separate completed queue. Preserve cancelled and duplicate closure reasons rather than claiming completed implementation.
- Set roadmap order manually by drag and drop. Do not use a numeric Order field, automatic Priority or other sorting, or grouping that interferes with the manual queue. Preserve the owner's manual order and consider dependencies.
- Do not invent milestones, deadlines or duplicate work items in other planning tools. Do not create new metadata definitions or change Project configuration without owner approval.

### Built-in Workflows

| Workflow                       | State | Configuration or purpose                                                  |
| ------------------------------ | ----- | ------------------------------------------------------------------------- |
| Sync with issue status         | On    | Synchronize matching native options                                       |
| Auto-add sub-issues to project | On    | Include native child issues                                               |
| Auto-add to project            | On    | Approved product repository, filter `is:issue`                            |
| Auto-close issue               | Off   | No separate automatic closure rule                                        |
| Item added to project          | On    | Todo fallback                                                             |
| Item closed                    | On    | Done fallback for completed work; preserve native matching closure status |
| Item reopened                  | On    | Todo fallback; native matching status takes precedence                    |
| Pull request linked to issue   | Off   | Avoid duplicate status automation                                         |
| Pull request merged            | Off   | Merge alone does not establish completion                                 |
| Auto-archive items             | Off   | Keep historical items                                                     |
| Code changes requested         | Off   | Manage actual progress manually                                           |
| Code review approved           | Off   | Review approval alone does not establish acceptance                       |

Native issue status synchronization takes precedence over configured fallback values where a matching option exists. Inspect closed issues with unmatched native statuses (including Duplicate); verify the actual closure reason and do not mark them as successfully implemented. Turning off Auto-close issue or Pull request merged does not disable native status transitions or automatic closure from PR closing keywords. Never use such behavior to bypass owner approval.

## Issue Relationships and Epics

- Reference real related issues, pull requests, ADRs, dependencies, blockers and project documentation. Significant architectural changes require an approved ADR before implementation.
- Record actual blockers with native GitHub Issue Dependencies: `Blocked by` identifies prerequisites of the current issue; `Blocking` identifies issues that depend on it. Use the native relationship rather than a custom text/select field or a duplicate list in the body. Link only genuine dependencies; related work or manual roadmap order alone is not a blocker.
- Verify the correct direction and referenced issues when setting dependencies. Use the approved Project-local Blocked status only when work cannot proceed; preserve the previous lifecycle stage and native dependency links. Non-issue impediments may also block work; document the actual cause without inventing an issue dependency. Do not infer that a closed blocker means all requirements are satisfied. Where native dependency access is unavailable, report the limitation and preserve an explicit reference without claiming a native relationship.
- An Epic is a significant, coherent initiative with its own SMART scope, dependencies, constraints, overall acceptance criteria and Definition of Done. Decompose it into independently reviewable tasks.
- Link each sub-issue to its parent through the native GitHub Parent/Sub-issues relationship. Each has its own scope, measurable criteria and verification; identify dependencies and avoid duplicating the entire epic specification.
- Prefer native relationships/progress over duplicate manual checklists of sub-issues. If a tool cannot establish a native relationship, report the limitation; a Markdown link is only a reference, not a verified native relationship.
- Do not create unnecessary epics for small tasks or nested epics without demonstrated need and owner approval.
- Follow [Git Branching & Naming Convention](git-branching.md) for issue-linked branches and PR integration targets. Sub-issue completion does not imply epic completion; all required sub-issues, overall acceptance criteria, verification and integration must be complete before epic closure.

## Lifecycle and PR Traceability

1. Identify the need, inspect existing work and dependencies, and prepare the issue using the canonical format. Obtain the necessary scope and acceptance approval.
2. Set native Type, thematic labels, owner-approved global Priority and dependencies; add the issue to the product Project with Backlog if not yet ready or Todo if approved and ready, and the approved manual position, where authorized.
3. Set In Progress when authorized work actually starts; record Start date only if empty, following the first-start rule above. Use the approved dedicated issue branch for code or documentation changes. Audit-only work does not authorize edits.
4. Implement within scope, execute authorized checks, review the diff and follow the repository's independent review and PR workflow. Record actual evidence and any remaining manual verification.
5. Set In Review when work is ready for review or verification; inspect any native automatic transition and do not confuse it with acceptance. Reference the issue in the PR and record the PR link in the issue. Use the native Linked pull requests relationship when supported and authorized. A closing keyword or native relationship that would automatically close the issue on merge MUST be used only with explicit owner approval and only when the PR genuinely completes the issue. Otherwise use non-closing cross-references and report their nature accurately.
6. A PR is not authorization to merge or deploy. Obtain separate owner authorization and complete required quality gates, review and manual checks.
7. After Definition of Done and explicit owner approval, close the issue and verify the Project's Done status (automatic or manual). If criteria remain unresolved, keep the issue open in the appropriate status and document any actual blocker. Do not mark unverified checks as passed.

## Definition of Done and Verification

An issue is complete only when approved acceptance criteria are satisfied, required verification has been performed, security and architectural invariants are preserved, relevant implementation PRs are linked and integrated as required, and the result and quality gates have been accepted.

Record actual verification results using `PASS`, `FAIL`, `NOT RUN`, `N/A` or `BLOCKED` as applicable. An unexecuted check MUST NOT be reported as PASS. Closure, merge and production deploy require their own authorization; creation, implementation, review or PR approval alone does not grant it.

## Agent Rules and Source of Truth

- Act within the owner's explicit scope; read-only review must not change issues, projects, labels, code or resources.
- When creating an approved task, set Type, relevant thematic labels, Project, Status and Priority where access and owner decisions permit. Do not invent assignees, estimates, priorities, milestones or queue positions.
- Before updating an issue, inspect its current body, metadata, related PRs, completed work and accessible Project fields. Preserve approved criteria, owner priorities and manual order.
- Use the authorized GitHub connector or CLI. If native Types, Issue fields, Issue Dependencies, Sub-issues, Linked pull requests or Project fields cannot be read or changed, state exactly what is unavailable, preserve existing metadata and provide a precise remaining manual step. Never claim an unverified change.
- Do not silently expand scope, fabricate evidence or implementation status, or close/delete issues without explicit approval, including through automatic PR closure.
- The cross-project engineering canon defines the common practice; this versioned document provides the reusable agent rules. GitHub Issues own task requirements, Type, thematic labels, global Issue fields (Priority and actual first-work Start date), native issue status and relationships; GitHub Projects own manual roadmap order, the configured status options and Project-local Blocked status, synchronizing matching native statuses and displaying global Issue fields without duplicating them; Git and repository instructions own implementation and technical rules.
- Apply the standard to new work and progressively to existing open issues during authorized reviews. Do not mass-rewrite completed issues, impose project-specific details on other products, or create duplicate planning records.
