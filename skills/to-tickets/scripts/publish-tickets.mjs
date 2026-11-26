#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Native GitHub Issue Types replace custom type:* labels, and Projects v2 Status replaces status:* labels.
const BASE_LABELS = [
  ['area:ui', '0E8A16', 'Frontend UI, components, and responsive layout'],
  ['area:api', '0052CC', 'Backend API routes, actions, and services'],
  ['area:db', 'FBCA04', 'Database schema, migrations, and queries'],
  ['area:infra', '586069', 'Build, CI, runtime, or test harness'],
  ['priority:p0', 'B60205', 'Critical blocker / foundation path'],
  ['priority:p1', 'D93F0B', 'Core capability path'],
  ['priority:p2', 'FBCA04', 'Secondary capability or polish'],
  ['size:S', 'C2E0C6', 'Small single-context slice'],
  ['size:M', 'FEF2C0', 'Medium single-context slice'],
  ['size:L', 'F9D0C4', 'Oversized slice — split recommended'],
  ['ready-for-agent', '0E8A16', 'Self-contained and ready for autonomous agent execution'],
  ['needs-human', 'D93F0B', 'Requires human input, credentials, or product decision'],
];

const KANBAN_OPTIONS = [
  { name: 'Backlog', color: 'GRAY', description: 'Blocked by upstream dependencies' },
  { name: 'Ready', color: 'GREEN', description: 'Unblocked frontier ready to start' },
  { name: 'In Progress', color: 'BLUE', description: 'Actively being implemented' },
  { name: 'In Review', color: 'PURPLE', description: 'Pull request or verification review' },
  { name: 'Done', color: 'GREEN', description: 'Completed and verified' },
];

function parseArgs(argv) {
  const out = { dryRun: false, allowLarge: false, skipProject: false, discoverSpecs: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--allow-large') out.allowLarge = true;
    else if (a === '--skip-project') out.skipProject = true;
    else if (a === '--discover-specs') out.discoverSpecs = true;
    else if (a === '--manifest') out.manifest = argv[++i];
    else if (a === '--repo') out.repo = argv[++i];
    else if (a === '--project') out.project = Number(argv[++i]);
    else if (a === '--project-title') out.projectTitle = argv[++i];
    else if (a === '--assign') out.assign = argv[++i];
  }
  return out;
}

function gh(args, { allowFail = false, input } = {}) {
  const res = spawnSync('gh', args, { encoding: 'utf8', input });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`gh ${args.join(' ')} failed (${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
  }
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function graphql(query, variables = {}, { allowFail = false } = {}) {
  const res = gh(['api', 'graphql', '--input', '-'], {
    allowFail: true,
    input: JSON.stringify({ query, variables }),
  });
  let parsed = null;
  try {
    parsed = res.stdout ? JSON.parse(res.stdout) : null;
  } catch {}
  if ((!res.ok || (parsed && parsed.errors && parsed.errors.length)) && !allowFail) {
    const msg = parsed && parsed.errors ? parsed.errors.map((e) => e.message).join('; ') : res.stderr || res.stdout;
    throw new Error(`GraphQL error: ${msg}`);
  }
  return {
    ok: res.ok && !(parsed && parsed.errors && parsed.errors.length),
    data: parsed ? parsed.data : null,
    errors: parsed ? parsed.errors || [] : [],
    stderr: res.stderr,
  };
}

function slugify(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isIssueRef(ref) {
  return /^#?\d+$/.test(String(ref).trim());
}

function normalizeTicketIssueTypeName(raw) {
  const v = String(raw || 'Task').trim().toLowerCase();
  if (v === 'bug' || v === 'defect') return 'Bug';
  if (v === 'feature' && raw === 'Feature') return 'Feature';
  // Vertical slices, chores, prefactors, and tasks map to GitHub's native "Task" IssueType under the parent Spec.
  return 'Task';
}

function resolveTicketIssueType(enabledTypes, raw) {
  if (!enabledTypes || !enabledTypes.length) return null;
  const preferred = normalizeTicketIssueTypeName(raw);
  const candidates = [preferred, 'Task', 'Feature', 'Bug'];
  for (const c of candidates) {
    const found = enabledTypes.find((t) => t.name.toLowerCase() === c.toLowerCase());
    if (found) return found;
  }
  return enabledTypes[0];
}

function setIssueType(issueNodeId, issueTypeId) {
  if (!issueNodeId || !issueTypeId) return;
  graphql(
    `mutation($issueId: ID!, $issueTypeId: ID!) {
      updateIssueIssueType(input: { issueId: $issueId, issueTypeId: $issueTypeId }) {
        issue { id }
      }
    }`,
    { issueId: issueNodeId, issueTypeId }
  );
}

function discoverOpenSpecs(owner, name) {
  const res = graphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        issues(states: OPEN, first: 100, orderBy: { field: CREATED_AT, direction: ASC }) {
          nodes {
            number
            title
            body
            url
            issueType { name }
            milestone { number title }
            parent { number }
            subIssues { totalCount }
          }
        }
      }
    }`,
    { owner, name }
  );
  const all = res.data?.repository?.issues?.nodes || [];
  const undecomposedSpecs = all.filter((iss) => {
    if (!iss || iss.parent) return false;
    if ((iss.subIssues?.totalCount || 0) > 0) return false;
    const tName = iss.issueType?.name?.toLowerCase() || '';
    return ['spec', 'epic', 'feature'].includes(tName) || /^spec:/i.test(iss.title);
  });
  return undecomposedSpecs;
}

function fetchRepoMetadata(owner, name) {
  const res = graphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        id
        name
        hasIssuesEnabled
        owner { id login __typename }
        issueTypes(first: 25) { nodes { id name isEnabled } }
      }
    }`,
    { owner, name }
  );
  const repo = res.data.repository;
  if (!repo.hasIssuesEnabled) throw new Error(`GitHub Issues are disabled on ${owner}/${name}.`);
  return {
    id: repo.id,
    name: repo.name,
    owner: repo.owner,
    issueTypes: (repo.issueTypes?.nodes || []).filter((t) => t && t.isEnabled !== false),
  };
}

function fetchProjectStatusField(projectId) {
  const res = graphql(
    `query($projectId: ID!) {
      node(id: $projectId) {
        ... on ProjectV2 {
          id
          number
          title
          url
          field(name: "Status") {
            ... on ProjectV2SingleSelectField {
              id
              name
              options { id name }
            }
          }
        }
      }
    }`,
    { projectId }
  );
  return res.data.node;
}

function ensureProjectBoard(repoMeta, { projectNumber, projectTitle, milestoneTitle }) {
  const ownerLogin = repoMeta.owner.login;
  const isOrg = repoMeta.owner.__typename === 'Organization';
  const ownerField = isOrg ? 'organization' : 'user';

  const listRes = graphql(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        projectsV2(first: 20) { nodes { id number title closed url } }
      }
      ${ownerField}(login: $owner) {
        projectsV2(first: 50) { nodes { id number title closed url } }
      }
    }`,
    { owner: ownerLogin, name: repoMeta.name },
    { allowFail: true }
  );

  if (!listRes.ok) {
    const scopeErr = listRes.errors.some((e) => e.type === 'INSUFFICIENT_SCOPES' || /read:project|project/i.test(e.message));
    if (scopeErr) {
      throw new Error(
        "GitHub CLI token is missing 'project' scope required to inspect/create GitHub Projects v2 boards. Run: gh auth refresh -h github.com -s project"
      );
    }
    throw new Error(`Failed querying ProjectsV2: ${listRes.errors.map((e) => e.message).join('; ') || listRes.stderr}`);
  }

  const repoProjects = (listRes.data.repository?.projectsV2?.nodes || []).filter((p) => p && !p.closed);
  const ownerProjects = (listRes.data[ownerField]?.projectsV2?.nodes || []).filter((p) => p && !p.closed);

  let chosen = null;
  let createdNew = false;

  if (projectNumber) {
    chosen = repoProjects.find((p) => p.number === projectNumber) || ownerProjects.find((p) => p.number === projectNumber);
    if (!chosen) throw new Error(`GitHub Project #${projectNumber} not found under ${ownerLogin}.`);
  } else if (projectTitle) {
    chosen =
      repoProjects.find((p) => p.title.toLowerCase() === projectTitle.toLowerCase()) ||
      ownerProjects.find((p) => p.title.toLowerCase() === projectTitle.toLowerCase());
  } else if (repoProjects.length > 0) {
    chosen = repoProjects[0];
  } else {
    const candidateNames = [repoMeta.name, milestoneTitle].filter(Boolean).map((s) => s.toLowerCase());
    chosen = ownerProjects.find((p) =>
      candidateNames.some((c) => p.title.toLowerCase() === c || p.title.toLowerCase().includes(repoMeta.name.toLowerCase()))
    );
  }

  if (chosen) {
    const isLinked = repoProjects.some((p) => p.id === chosen.id);
    if (!isLinked) {
      graphql(
        `mutation($projectId: ID!, $repositoryId: ID!) {
          linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repositoryId }) {
            projectV2 { id }
          }
        }`,
        { projectId: chosen.id, repositoryId: repoMeta.id },
        { allowFail: true }
      );
    }
  } else {
    const newTitle = projectTitle || milestoneTitle || `${repoMeta.name} Roadmap`;
    const created = graphql(
      `mutation($ownerId: ID!, $repositoryId: ID!, $title: String!) {
        createProjectV2(input: { ownerId: $ownerId, repositoryId: $repositoryId, title: $title }) {
          projectV2 { id number title url }
        }
      }`,
      { ownerId: repoMeta.owner.id, repositoryId: repoMeta.id, title: newTitle }
    );
    chosen = created.data.createProjectV2.projectV2;
    createdNew = true;
  }

  let board = fetchProjectStatusField(chosen.id);
  if (createdNew && board?.field?.id) {
    graphql(
      `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
        updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) {
          projectV2Field { ... on ProjectV2SingleSelectField { id } }
        }
      }`,
      { fieldId: board.field.id, options: KANBAN_OPTIONS },
      { allowFail: true }
    );
    board = fetchProjectStatusField(chosen.id);
  }

  return {
    id: board.id,
    number: board.number,
    title: board.title,
    url: board.url,
    createdNew,
    statusField: board.field || null,
  };
}

function addIssueToProject(board, issueNodeId, targetColumn) {
  if (!board || !issueNodeId) return;
  const added = graphql(
    `mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
        item { id }
      }
    }`,
    { projectId: board.id, contentId: issueNodeId }
  );
  const itemId = added.data?.addProjectV2ItemById?.item?.id;
  if (itemId && board.statusField?.id && Array.isArray(board.statusField.options)) {
    const prefs =
      targetColumn === 'Ready'
        ? ['Ready', 'Todo', 'To Do', 'Backlog']
        : ['Backlog', 'Icebox', 'Blocked', 'Todo', 'To Do'];
    const opt =
      prefs.map((n) => board.statusField.options.find((o) => o.name.toLowerCase() === n.toLowerCase())).find(Boolean) ||
      board.statusField.options[0];
    if (opt) {
      graphql(
        `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
          updateProjectV2ItemFieldValue(
            input: {
              projectId: $projectId
              itemId: $itemId
              fieldId: $fieldId
              value: { singleSelectOptionId: $optionId }
            }
          ) {
            projectV2Item { id }
          }
        }`,
        { projectId: board.id, itemId, fieldId: board.statusField.id, optionId: opt.id },
        { allowFail: true }
      );
    }
  }
}

function substituteKeys(text, keyMap) {
  let out = text;
  for (const [k, v] of keyMap.entries()) {
    const num = typeof v === 'object' ? v.number : v;
    out = out.replace(new RegExp(`\\{\\{\\s*${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`, 'g'), `#${num}`);
  }
  return out;
}

function validatePortableText(label, text, knownKeys) {
  if (/file:\/\//i.test(text)) {
    throw new Error(`${label} contains a "file://" URI. Use repo-relative paths instead of local file:// links.`);
  }
  if (/(?:^|[\s(`"'])[a-zA-Z]:[\\/]/.test(text) || /(?:^|[\s(`"'])\/Users\//.test(text)) {
    throw new Error(`${label} contains an OS-specific absolute path. Use repo-relative paths only.`);
  }
  const tokens = text.match(/\{\{([^}]+)\}\}/g) || [];
  for (const raw of tokens) {
    const k = raw.slice(2, -2).trim();
    if (!knownKeys.has(k)) {
      throw new Error(`${label} contains unknown placeholder "${raw}" (known ticket keys: ${[...knownKeys].join(', ')}).`);
    }
  }
}

function validateAndTopoSort(tickets, { allowLarge }) {
  if (!Array.isArray(tickets) || !tickets.length) {
    throw new Error('Manifest "tickets" must be a non-empty array.');
  }
  const byKey = new Map();
  for (const t of tickets) {
    if (!t.key || !t.title || !t.parentIssue) {
      throw new Error(`Each ticket requires "key", "title", and "parentIssue". Invalid ticket: ${JSON.stringify(t)}`);
    }
    if (byKey.has(t.key)) throw new Error(`Duplicate ticket key: "${t.key}"`);
    const sz = String(t.size || 'M').toUpperCase();
    if (!['S', 'M', 'L'].includes(sz)) throw new Error(`Ticket ${t.key} has invalid size "${t.size}" (expected S, M, or L).`);
    if (sz === 'L' && !allowLarge) {
      throw new Error(
        `Ticket ${t.key} ("${t.title}") is marked size:L. Split oversized slices into S/M vertical slices or pass --allow-large if explicitly approved.`
      );
    }
    t._size = sz;
    if (!t.body && !t.bodyFile) {
      if (!t.whatToBuild || !Array.isArray(t.acceptanceCriteria) || !t.acceptanceCriteria.length) {
        throw new Error(`Ticket ${t.key} requires "whatToBuild" and non-empty "acceptanceCriteria" (or explicit "body").`);
      }
      if (!Array.isArray(t.references) || !t.references.length) {
        throw new Error(`Ticket ${t.key} requires non-empty "references" anchoring to governing spec/docs/prototypes.`);
      }
    }
    byKey.set(t.key, t);
  }

  const knownKeys = new Set(byKey.keys());
  for (const t of tickets) {
    const sample = t.bodyFile
      ? fs.readFileSync(t.bodyFile, 'utf8')
      : t.body || [t.whatToBuild, ...(t.acceptanceCriteria || []), ...(t.references || []), ...(t.definitionOfDone || [])].join('\n');
    validatePortableText(`Ticket ${t.key}`, sample, knownKeys);
  }

  const inDeg = new Map();
  const adj = new Map();
  for (const t of tickets) {
    inDeg.set(t.key, 0);
    adj.set(t.key, []);
  }
  for (const t of tickets) {
    for (const rawDep of t.blockedBy || []) {
      const dep = String(rawDep).trim();
      if (isIssueRef(dep)) continue;
      if (!byKey.has(dep)) {
        throw new Error(`Ticket ${t.key} references unknown blockedBy key "${dep}" (not in manifest and not a #number).`);
      }
      if (dep === t.key) throw new Error(`Ticket ${t.key} cannot block itself.`);
      adj.get(dep).push(t.key);
      inDeg.set(t.key, inDeg.get(t.key) + 1);
    }
  }

  const queue = [...inDeg.entries()].filter(([, d]) => d === 0).map(([k]) => k);
  const ordered = [];
  while (queue.length) {
    const k = queue.shift();
    ordered.push(byKey.get(k));
    for (const next of adj.get(k)) {
      inDeg.set(next, inDeg.get(next) - 1);
      if (inDeg.get(next) === 0) queue.push(next);
    }
  }
  if (ordered.length !== tickets.length) {
    const stuck = [...inDeg.entries()].filter(([, d]) => d > 0).map(([k]) => k);
    throw new Error(`Dependency cycle detected among tickets: ${stuck.join(', ')}`);
  }
  return ordered;
}

function renderTicketBody(ticket, parentNum, resolvedBlockers, keyMap) {
  if (ticket.bodyFile || ticket.body) {
    const raw = ticket.bodyFile ? fs.readFileSync(ticket.bodyFile, 'utf8') : ticket.body;
    return substituteKeys(raw, keyMap);
  }

  const ac = ticket.acceptanceCriteria.map((c) => `- [ ] ${String(c).replace(/^- \[[ x]\]\s*/i, '')}`).join('\n');
  const refs = ticket.references.map((r) => `- ${String(r).replace(/^-\s*/, '')}`).join('\n');
  const blockedSection =
    resolvedBlockers.length === 0
      ? 'None (can start immediately)'
      : resolvedBlockers.map((b) => `- #${b.number}${b.title ? ` — ${b.title}` : ''}`).join('\n');
  const dodList =
    Array.isArray(ticket.definitionOfDone) && ticket.definitionOfDone.length
      ? ticket.definitionOfDone
      : [
          'Automated behavioral tests cover acceptance criteria at the agreed testing seam',
          'Typecheck, lint, and build pass with zero regressions',
        ];
  const dod = dodList.map((d) => `- [ ] ${String(d).replace(/^- \[[ x]\]\s*/i, '')}`).join('\n');

  const text = [
    '## Parent',
    `#${parentNum}`,
    '',
    '## What to build',
    ticket.whatToBuild.trim(),
    '',
    '## Acceptance criteria',
    ac,
    '',
    '## References',
    refs,
    '',
    '## Blocked by',
    blockedSection,
    '',
    '## Definition of done',
    dod,
    '',
  ].join('\n');

  return substituteKeys(text, keyMap);
}

function main() {
  const args = parseArgs(process.argv);

  if (args.discoverSpecs) {
    const repoFullName = args.repo || JSON.parse(gh(['repo', 'view', '--json', 'nameWithOwner']).stdout).nameWithOwner;
    const [owner, repoName] = repoFullName.split('/');
    const specs = discoverOpenSpecs(owner, repoName);
    console.log(JSON.stringify({ repo: repoFullName, openUndecomposedSpecs: specs }, null, 2));
    return;
  }

  if (!args.manifest) {
    console.error(
      'Usage: node publish-tickets.mjs (--manifest <path.json> | --discover-specs) [--repo owner/name] [--project N] [--project-title Title] [--skip-project] [--assign login] [--allow-large] [--dry-run]'
    );
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  const ordered = validateAndTopoSort(manifest.tickets || [], { allowLarge: args.allowLarge });

  const featureLabels = new Set();
  for (const t of ordered) {
    if (t.feature) featureLabels.add(`feature:${slugify(t.feature)}`);
  }

  if (args.dryRun) {
    const simMap = new Map();
    ordered.forEach((t, idx) => {
      simMap.set(t.key, { number: 100 + idx + 1, title: t.title });
    });
    const rendered = ordered.map((t, idx) => {
      const simNum = 100 + idx + 1;
      const parentNum = Number(String(t.parentIssue).replace(/^#/, ''));
      const blockers = (t.blockedBy || []).map((dep) => {
        const d = String(dep).trim();
        if (simMap.has(d)) return simMap.get(d);
        return { number: Number(d.replace(/^#/, '')), title: 'External blocker' };
      });
      const body = renderTicketBody(t, parentNum, blockers, simMap);
      const labels = [
        `priority:${t.priority || 'p1'}`,
        `size:${t._size}`,
        'ready-for-agent',
        ...(t.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(t.feature ? [`feature:${slugify(t.feature)}`] : []),
      ];
      return {
        key: t.key,
        simulatedNumber: simNum,
        parentIssue: `#${parentNum}`,
        title: t.title,
        nativeIssueType: normalizeTicketIssueTypeName(t.issueType || t.type),
        projectStatus: blockers.length === 0 ? 'Ready' : 'Backlog',
        labels: [...new Set(labels)],
        blockedBy: blockers.map((b) => `#${b.number}`),
        isImmediateFrontier: blockers.length === 0,
        body,
      };
    });
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          projectPlan: args.skipProject
            ? 'skipped'
            : {
                targetProjectNumber: args.project || manifest.project || 'auto-discover-or-create',
                fallbackTitle: args.projectTitle || manifest.projectTitle || manifest.milestone || '<repo> Roadmap',
                kanbanColumns: KANBAN_OPTIONS.map((o) => o.name),
              },
          labelsToEnsure: [...BASE_LABELS.map(([n]) => n), ...featureLabels],
          topologicalOrder: rendered.map((r) => r.key),
          frontier: rendered.filter((r) => r.isImmediateFrontier).map((r) => ({ key: r.key, title: r.title })),
          tickets: rendered,
        },
        null,
        2
      )
    );
    return;
  }

  const repoFullName = args.repo || JSON.parse(gh(['repo', 'view', '--json', 'nameWithOwner']).stdout).nameWithOwner;
  const [owner, repoName] = repoFullName.split('/');
  const repoMeta = fetchRepoMetadata(owner, repoName);

  const parentCache = new Map();
  const uniqueParents = [...new Set(ordered.map((t) => Number(String(t.parentIssue).replace(/^#/, ''))))];
  for (const pNum of uniqueParents) {
    const pJson = JSON.parse(gh(['api', `/repos/${repoFullName}/issues/${pNum}`]).stdout);
    parentCache.set(pNum, {
      number: pJson.number,
      id: pJson.id,
      nodeId: pJson.node_id,
      title: pJson.title,
      milestoneTitle: pJson.milestone ? pJson.milestone.title : null,
    });
  }

  const inferredMilestone = manifest.milestone || [...parentCache.values()].map((p) => p.milestoneTitle).find(Boolean) || null;
  const projectBoard = args.skipProject
    ? null
    : ensureProjectBoard(repoMeta, {
        projectNumber: args.project || manifest.project || null,
        projectTitle: args.projectTitle || manifest.projectTitle || null,
        milestoneTitle: inferredMilestone,
      });

  // Ensure Parent Specs are also present on the Project board
  if (projectBoard) {
    for (const p of parentCache.values()) {
      addIssueToProject(projectBoard, p.nodeId, 'Ready');
    }
  }

  for (const [name, color, desc] of BASE_LABELS) {
    gh(['label', 'create', name, '--repo', repoFullName, '--color', color, '--description', desc, '--force']);
  }
  for (const fl of featureLabels) {
    gh(['label', 'create', fl, '--repo', repoFullName, '--color', 'BFDADC', '--description', 'Feature capability group', '--force']);
  }

  const externalCache = new Map();
  const createdByKey = new Map();
  const postedBodyByKey = new Map();
  const resolvedBlockersByKey = new Map();
  const createdList = [];
  const subIssueWarnings = [];
  const dependencyWarnings = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-tickets-'));

  try {
    for (const t of ordered) {
      const parentNum = Number(String(t.parentIssue).replace(/^#/, ''));
      const parentInfo = parentCache.get(parentNum);

      const blockers = [];
      for (const rawDep of t.blockedBy || []) {
        const dep = String(rawDep).trim();
        if (createdByKey.has(dep)) {
          blockers.push(createdByKey.get(dep));
        } else {
          const extNum = Number(dep.replace(/^#/, ''));
          if (!externalCache.has(extNum)) {
            const eJson = JSON.parse(gh(['api', `/repos/${repoFullName}/issues/${extNum}`]).stdout);
            externalCache.set(extNum, {
              number: eJson.number,
              id: eJson.id,
              title: eJson.title,
              state: eJson.state,
            });
          }
          blockers.push(externalCache.get(extNum));
        }
      }

      const openBlockers = blockers.filter((b) => b.state !== 'closed');
      const body = renderTicketBody(t, parentNum, blockers, createdByKey);
      const bodyPath = path.join(tmpDir, `${t.key}.md`);
      fs.writeFileSync(bodyPath, body, 'utf8');

      const labels = [
        `priority:${t.priority || 'p1'}`,
        `size:${t._size}`,
        'ready-for-agent',
        ...(t.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(t.feature ? [`feature:${slugify(t.feature)}`] : []),
      ];

      const milestoneTitle = t.milestone || manifest.milestone || parentInfo.milestoneTitle;
      const createArgs = ['issue', 'create', '--repo', repoFullName, '--title', t.title, '--body-file', bodyPath];
      for (const l of new Set(labels)) createArgs.push('--label', l);
      if (milestoneTitle) createArgs.push('--milestone', milestoneTitle);
      if (args.assign || t.assign) createArgs.push('--assignee', args.assign || t.assign);

      const url = gh(createArgs).stdout.split(/\r?\n/).pop().trim();
      const numMatch = url.match(/\/issues\/(\d+)$/);
      if (!numMatch) throw new Error(`Could not parse issue number from gh output: ${url}`);
      const number = Number(numMatch[1]);
      const issueJson = JSON.parse(gh(['api', `/repos/${repoFullName}/issues/${number}`]).stdout);

      const resolvedType = resolveTicketIssueType(repoMeta.issueTypes, t.issueType || t.type);
      if (resolvedType) {
        setIssueType(issueJson.node_id, resolvedType.id);
      }

      const subRes = gh(
        ['api', '--method', 'POST', `/repos/${repoFullName}/issues/${parentNum}/sub_issues`, '-F', `sub_issue_id=${issueJson.id}`],
        { allowFail: true }
      );
      if (!subRes.ok) {
        subIssueWarnings.push(`#${number} -> parent #${parentNum}: ${subRes.stderr}`);
      }

      for (const b of blockers) {
        const depRes = gh(
          ['api', '--method', 'POST', `/repos/${repoFullName}/issues/${number}/dependencies/blocked_by`, '-F', `issue_id=${b.id}`],
          { allowFail: true }
        );
        if (!depRes.ok) {
          dependencyWarnings.push(`#${number} blocked_by #${b.number}: ${depRes.stderr}`);
        }
      }

      const targetColumn = openBlockers.length === 0 ? 'Ready' : 'Backlog';
      if (projectBoard) {
        addIssueToProject(projectBoard, issueJson.node_id, targetColumn);
      }

      const rec = {
        key: t.key,
        number,
        id: issueJson.id,
        nodeId: issueJson.node_id,
        issueType: resolvedType ? resolvedType.name : null,
        projectStatus: projectBoard ? targetColumn : null,
        parentIssue: `#${parentNum}`,
        title: t.title,
        url,
        size: t._size,
        blockedBy: blockers.map((b) => `#${b.number}`),
        isImmediateFrontier: openBlockers.length === 0,
        state: 'open',
      };
      postedBodyByKey.set(t.key, body);
      resolvedBlockersByKey.set(t.key, blockers);
      createdByKey.set(t.key, rec);
      createdList.push(rec);
    }

    for (const t of ordered) {
      const parentNum = Number(String(t.parentIssue).replace(/^#/, ''));
      const finalBody = renderTicketBody(t, parentNum, resolvedBlockersByKey.get(t.key), createdByKey);
      if (/\{\{[^}]+\}\}/.test(finalBody)) {
        throw new Error(`Ticket ${t.key} (#${createdByKey.get(t.key).number}) still contains unresolved placeholders.`);
      }
      if (finalBody !== postedBodyByKey.get(t.key)) {
        const rec = createdByKey.get(t.key);
        const editPath = path.join(tmpDir, `${t.key}-reconciled.md`);
        fs.writeFileSync(editPath, finalBody, 'utf8');
        gh(['issue', 'edit', String(rec.number), '--repo', repoFullName, '--body-file', editPath]);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(
    JSON.stringify(
      {
        repo: repoFullName,
        project: projectBoard
          ? {
              number: projectBoard.number,
              title: projectBoard.title,
              url: projectBoard.url,
              createdNew: projectBoard.createdNew,
            }
          : null,
        createdCount: createdList.length,
        frontier: createdList.filter((c) => c.isImmediateFrontier),
        blocked: createdList.filter((c) => !c.isImmediateFrontier),
        subIssueWarnings,
        dependencyWarnings,
      },
      null,
      2
    )
  );
}

main();
