# Spec doc templates

One section per doc kind. A Change writes the docs `spec_ready` lists as `doc:<kind>`. Fill only what this Change needs; drop a heading that has nothing to say.

## Acceptance criteria (`acceptance_criteria`)

```markdown
# <Change title> — acceptance criteria

Input: <need in one line, or incident + link>

- Given <state>, when <action>, then <observable result>.
- …

Out of scope: <what this Change does not do>
```

Each criterion is observable and testable. For an incident, the first criterion is that the reproducing check passes.

## Plan (`plan`)

```markdown
# <Change title> — plan

| Step | Repo | What it does | Test |
| --- | --- | --- | --- |
| 1 | <repo> | <one line> | <test that proves it> |

Risks: <what can break, and how it is detected>
Rollout: <deploy order, flags, data migration, rollback>
```

## Requirement (`requirement`)

```markdown
# <Change title> — requirement

Problem: <who is affected and how>
Goal: <the outcome, measurable when possible>
Users: <who uses the result>
Constraints: <compliance, deadlines, dependencies>
Out of scope: <…>
```

## ERD (`erd`)

```markdown
# <Change title> — ERD

Entities: <entity — fields — owner service>
Flows: <sequence of calls or events between services>
Decisions: <decision — reason — rejected option>
Open questions: <…>
```
