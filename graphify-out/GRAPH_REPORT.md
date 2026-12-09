# Graph Report - vammo-agent-plugins  (2026-12-09)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 265 nodes · 473 edges · 19 communities (12 shown, 7 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 6 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `ddfb1034`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 18

## God Nodes (most connected - your core abstractions)
1. `UnionPlans` - 20 edges
2. `git()` - 16 edges
3. `Hook` - 13 edges
4. `ExactForms` - 12 edges
5. `gate_checkout()` - 12 edges
6. `TempDirs` - 10 edges
7. `Status` - 10 edges
8. `Install` - 10 edges
9. `requireCondition()` - 9 edges
10. `secrets_gate()` - 9 edges

## Surprising Connections (you probably didn't know these)
- `ExactForms` --inherits--> `TempDirs`  [EXTRACTED]
  plugins/vammo-security/tests/test_vammo_security.py → plugins/vammo-security/tests/test_vammo_security.py  _Bridges community 0 → community 10_
- `SaveState` --inherits--> `TempDirs`  [EXTRACTED]
  plugins/vammo-security/tests/test_vammo_security.py → plugins/vammo-security/tests/test_vammo_security.py  _Bridges community 0 → community 4_
- `Status` --inherits--> `TempDirs`  [EXTRACTED]
  plugins/vammo-security/tests/test_vammo_security.py → plugins/vammo-security/tests/test_vammo_security.py  _Bridges community 0 → community 14_
- `load()` --calls--> `state_path()`  [EXTRACTED]
  plugins/vammo-security/scripts/vammo_security.py → plugins/vammo-security/scripts/vammo_security.py  _Bridges community 2 → community 7_
- `state_path()` --calls--> `git()`  [EXTRACTED]
  plugins/vammo-security/scripts/vammo_security.py → plugins/vammo-security/scripts/vammo_security.py  _Bridges community 2 → community 8_

## Import Cycles
- None detected.

## Communities (19 total, 7 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.10
Nodes (4): Hook, record(), TempDirs, UnionPlans

### Community 1 - "Community 1"
Cohesion: 0.15
Nodes (15): hook, checkedPath(), main(), mappings, names, readFile(), readManifest(), requireCondition() (+7 more)

### Community 2 - "Community 2"
Cohesion: 0.13
Nodes (9): data_dir(), download_trufflehog(), fetch(), note(), release_asset(), ScannerUnavailable, secret_hits(), state_path() (+1 more)

### Community 4 - "Community 4"
Cohesion: 0.14
Nodes (3): Install, SaveState, interleaved()

### Community 5 - "Community 5"
Cohesion: 0.25
Nodes (8): age_days(), classify(), classify_item(), main(), parse_ts(), pick_action(), pr_key(), to_markdown()

### Community 6 - "Community 6"
Cohesion: 0.12
Nodes (16): jobs, writing-package, name, on, pull_request, push, permissions, contents (+8 more)

### Community 7 - "Community 7"
Cohesion: 0.23
Nodes (12): applied_patches(), cmd_accept_secret(), cmd_base(), cmd_cover(), cmd_status(), cmd_summary(), gh_api(), load() (+4 more)

### Community 8 - "Community 8"
Cohesion: 0.20
Nodes (8): checkout_note(), claude_security_installed(), default_base(), gate_checkout(), git(), is_vammo_repo(), push_base(), pushed_repo()

### Community 9 - "Community 9"
Cohesion: 0.15
Nodes (7): exact_target(), gate_plan(), named_dirs(), named_paths(), named_repos(), plain_commands(), toplevel()

### Community 11 - "Community 11"
Cohesion: 0.20
Nodes (6): cmd_hook(), deny(), detect(), run_gates(), secret_reason(), secrets_gate()

### Community 12 - "Community 12"
Cohesion: 0.22
Nodes (8): author, name, dependencies, description, displayName, name, repository, version

### Community 13 - "Community 13"
Cohesion: 0.25
Nodes (7): detectors, entropy, keywords, name, regex, password, value

## Knowledge Gaps
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `UnionPlans` connect `Community 0` to `Community 3`?**
  _High betweenness centrality (0.089) - this node is a cross-community bridge._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._
- **Why does `Install` connect `Community 4` to `Community 3`?**
  _High betweenness centrality (0.067) - this node is a cross-community bridge._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.1341991341991342 - nodes in this community are weakly interconnected._
- **Why does `Hook` connect `Community 0` to `Community 3`?**
  _High betweenness centrality (0.058) - this node is a cross-community bridge._
- **Should `Community 3` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
- **Should `Community 4` be split into smaller, more focused modules?**
  _Cohesion score 0.1437908496732026 - nodes in this community are weakly interconnected._