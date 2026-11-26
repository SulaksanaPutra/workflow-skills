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
  const out = { dryRun: false, skipProject: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--skip-project') out.skipProject = true;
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

function topoSortSpecs(specs) {
  const byKey = new Map();
  for (const s of specs) {
    if (!s.key || !s.title) throw new Error(`Each spec requires "key" and "title". Got: ${JSON.stringify(s)}`);
    if (byKey.has(s.key)) throw new Error(`Duplicate spec key: ${s.key}`);
    byKey.set(s.key, s);
  }
  const inDeg = new Map();
  const adj = new Map();
  for (const s of specs) {
    inDeg.set(s.key, 0);
    adj.set(s.key, []);
  }
  for (const s of specs) {
    for (const dep of s.blockedBySpecs || []) {
      if (String(dep).startsWith('#') || /^\d+$/.test(String(dep))) continue;
      if (!byKey.has(dep)) throw new Error(`Spec ${s.key} references unknown blockedBySpecs key "${dep}"`);
      adj.get(dep).push(s.key);
      inDeg.set(s.key, inDeg.get(s.key) + 1);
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
  if (ordered.length !== specs.length) {
    throw new Error('Cycle detected in spec blockedBySpecs graph.');
  }
  return ordered;
}

function validatePortableBody(label, body, knownKeys) {
  if (/file:\/\//i.test(body)) {
    throw new Error(`${label} contains a "file://" URI. Use repo-relative paths instead of local file:// links.`);
  }
  if (/(?:^|[\s(`"'])[a-zA-Z]:[\\/]/.test(body) || /(?:^|[\s(`"'])\/Users\//.test(body)) {
    throw new Error(`${label} contains an OS-specific absolute path. Use repo-relative paths only.`);
  }
  const tokens = body.match(/\{\{([^}]+)\}\}/g) || [];
  for (const raw of tokens) {
    const k = raw.slice(2, -2).trim();
    if (!knownKeys.has(k)) {
      throw new Error(`${label} contains unknown placeholder "${raw}" (known spec keys: ${[...knownKeys].join(', ')}).`);
    }
  }
}

function substituteKeys(body, keyMap) {
  let out = body;
  for (const [k, v] of keyMap.entries()) {
    const num = typeof v === 'object' ? v.number : v;
    out = out.replace(new RegExp(`\\{\\{\\s*${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`, 'g'), `#${num}`);
  }
  return out;
}

function slugify(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveSpecIssueType(enabledTypes, requestedName) {
  if (!enabledTypes || !enabledTypes.length) return null;
  const candidates = requestedName
    ? [requestedName, 'Spec', 'Epic', 'Feature', 'Task']
    : ['Spec', 'Epic', 'Feature', 'Task'];
  for (const c of candidates) {
    const found = enabledTypes.find((t) => t.name.toLowerCase() === String(c).toLowerCase());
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
    chosen = ownerProjects.find((p) => candidateNames.some((c) => p.title.toLowerCase() === c || p.title.toLowerCase().includes(repoMeta.name.toLowerCase())));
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

function ensureMilestone(repo, milestoneCfg) {
  if (!milestoneCfg) return null;
  const title = typeof milestoneCfg === 'string' ? milestoneCfg : milestoneCfg.title;
  const description = typeof milestoneCfg === 'object' ? milestoneCfg.description || '' : '';
  if (!title) return null;

  const list = JSON.parse(gh(['api', `/repos/${repo}/milestones?state=all&per_page=100`]).stdout || '[]');
  const existing = list.find((m) => m.title === title);
  if (existing) {
    if (existing.state === 'closed') {
      gh(['api', '--method', 'PATCH', `/repos/${repo}/milestones/${existing.number}`, '-f', 'state=open']);
    }
    return { number: existing.number, title: existing.title, url: existing.html_url };
  }
  const created = JSON.parse(
    gh([
      'api',
      '--method',
      'POST',
      `/repos/${repo}/milestones`,
      '-f',
      `title=${title}`,
      '-f',
      `description=${description}`,
    ]).stdout
  );
  return { number: created.number, title: created.title, url: created.html_url };
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.manifest) {
    console.error(
      'Usage: node publish-specs.mjs --manifest <path.json> [--repo owner/name] [--project N] [--project-title Title] [--skip-project] [--assign login] [--dry-run]'
    );
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8'));
  const specs = topoSortSpecs(manifest.specs || []);
  if (!specs.length) throw new Error('Manifest "specs" array must contain at least 1 spec.');

  const knownKeys = new Set(specs.map((s) => s.key));
  const featureLabels = new Set();
  for (const s of specs) {
    if (s.feature) featureLabels.add(`feature:${slugify(s.feature)}`);
    const rawBody = s.bodyFile ? fs.readFileSync(s.bodyFile, 'utf8') : s.body || '';
    if (!rawBody.trim()) throw new Error(`Spec ${s.key} has an empty body.`);
    validatePortableBody(`Spec ${s.key}`, rawBody, knownKeys);
    s._rawBody = rawBody;
  }

  if (args.dryRun) {
    const partialMap = new Map();
    const pass1Bodies = new Map();
    specs.forEach((s, idx) => {
      const simNum = `DRY_${idx + 1}`;
      pass1Bodies.set(s.key, substituteKeys(s._rawBody, partialMap));
      partialMap.set(s.key, simNum);
    });

    const reconciledForwardRefs = [];
    const preview = specs.map((s, idx) => {
      const finalBody = substituteKeys(s._rawBody, partialMap);
      if (finalBody !== pass1Bodies.get(s.key)) {
        reconciledForwardRefs.push(s.key);
      }
      if (/\{\{[^}]+\}\}/.test(finalBody)) {
        throw new Error(`Spec ${s.key} still has unresolved placeholders after reconciliation.`);
      }
      const hasBlockers = (s.blockedBySpecs || []).length > 0;
      const labels = [
        'ready-for-agent',
        `priority:${s.priority || 'p1'}`,
        ...(s.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(s.feature ? [`feature:${slugify(s.feature)}`] : []),
      ];
      return {
        key: s.key,
        simulatedNumber: idx + 1,
        title: s.title.startsWith('Spec:') ? s.title : `Spec: ${s.title}`,
        nativeIssueType: s.issueType || 'Spec|Epic|Feature',
        projectStatus: hasBlockers ? 'Backlog' : 'Ready',
        labels: [...new Set(labels)],
        blockedBySpecs: s.blockedBySpecs || [],
        finalBody,
      };
    });
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          milestone: manifest.milestone || null,
          projectPlan: args.skipProject
            ? 'skipped'
            : {
                targetProjectNumber: args.project || manifest.project || 'auto-discover-or-create',
                fallbackTitle:
                  args.projectTitle ||
                  manifest.projectTitle ||
                  (typeof manifest.milestone === 'object' ? manifest.milestone?.title : manifest.milestone) ||
                  '<repo> Roadmap',
                kanbanColumns: KANBAN_OPTIONS.map((o) => o.name),
              },
          labelsToEnsure: [...BASE_LABELS.map(([n]) => n), ...featureLabels],
          reconciledForwardRefs,
          specs: preview,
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

  const milestoneTitle = typeof manifest.milestone === 'string' ? manifest.milestone : manifest.milestone?.title || null;
  const projectBoard = args.skipProject
    ? null
    : ensureProjectBoard(repoMeta, {
        projectNumber: args.project || manifest.project || null,
        projectTitle: args.projectTitle || manifest.projectTitle || null,
        milestoneTitle,
      });

  for (const [name, color, desc] of BASE_LABELS) {
    gh(['label', 'create', name, '--repo', repoFullName, '--color', color, '--description', desc, '--force']);
  }
  for (const fl of featureLabels) {
    gh(['label', 'create', fl, '--repo', repoFullName, '--color', 'BFDADC', '--description', 'Feature capability group', '--force']);
  }

  const milestone = ensureMilestone(repoFullName, manifest.milestone);
  const createdByKey = new Map();
  const postedBodyByKey = new Map();
  const createdList = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-specs-'));

  try {
    for (const s of specs) {
      const initialBody = substituteKeys(s._rawBody, createdByKey);
      const blockers = [];
      for (const dep of s.blockedBySpecs || []) {
        if (createdByKey.has(dep)) {
          blockers.push(createdByKey.get(dep));
        } else {
          const num = Number(String(dep).replace(/^#/, ''));
          const info = JSON.parse(gh(['api', `/repos/${repoFullName}/issues/${num}`]).stdout);
          blockers.push({ number: info.number, id: info.id, title: info.title, url: info.html_url });
        }
      }

      const labels = [
        'ready-for-agent',
        `priority:${s.priority || 'p1'}`,
        ...(s.areas || []).map((a) => (a.startsWith('area:') ? a : `area:${a}`)),
        ...(s.feature ? [`feature:${slugify(s.feature)}`] : []),
      ];

      const bodyPath = path.join(tmpDir, `${s.key}.md`);
      fs.writeFileSync(bodyPath, initialBody, 'utf8');
      const title = s.title.startsWith('Spec:') ? s.title : `Spec: ${s.title}`;
      const createArgs = ['issue', 'create', '--repo', repoFullName, '--title', title, '--body-file', bodyPath];
      for (const l of new Set(labels)) createArgs.push('--label', l);
      if (milestone) createArgs.push('--milestone', milestone.title);
      if (args.assign || s.assign) createArgs.push('--assignee', args.assign || s.assign);

      const url = gh(createArgs).stdout.split(/\r?\n/).pop().trim();
      const numMatch = url.match(/\/issues\/(\d+)$/);
      if (!numMatch) throw new Error(`Could not parse issue number from gh output: ${url}`);
      const number = Number(numMatch[1]);
      const issueJson = JSON.parse(gh(['api', `/repos/${repoFullName}/issues/${number}`]).stdout);

      const resolvedType = resolveSpecIssueType(repoMeta.issueTypes, s.issueType);
      if (resolvedType) {
        setIssueType(issueJson.node_id, resolvedType.id);
      }

      for (const b of blockers) {
        gh(
          ['api', '--method', 'POST', `/repos/${repoFullName}/issues/${number}/dependencies/blocked_by`, '-F', `issue_id=${b.id}`],
          { allowFail: true }
        );
      }

      const targetColumn = blockers.length > 0 ? 'Backlog' : 'Ready';
      if (projectBoard) {
        addIssueToProject(projectBoard, issueJson.node_id, targetColumn);
      }

      const rec = {
        key: s.key,
        number,
        id: issueJson.id,
        nodeId: issueJson.node_id,
        issueType: resolvedType ? resolvedType.name : null,
        projectStatus: projectBoard ? targetColumn : null,
        title,
        url,
        blockedBy: blockers.map((b) => `#${b.number}`),
      };
      postedBodyByKey.set(s.key, initialBody);
      createdByKey.set(s.key, rec);
      createdList.push(rec);
    }

    for (const s of specs) {
      const finalBody = substituteKeys(s._rawBody, createdByKey);
      if (/\{\{[^}]+\}\}/.test(finalBody)) {
        throw new Error(`Spec ${s.key} (#${createdByKey.get(s.key).number}) still contains unresolved placeholders.`);
      }
      if (finalBody !== postedBodyByKey.get(s.key)) {
        const rec = createdByKey.get(s.key);
        const editPath = path.join(tmpDir, `${s.key}-reconciled.md`);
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
        milestone,
        project: projectBoard
          ? {
              number: projectBoard.number,
              title: projectBoard.title,
              url: projectBoard.url,
              createdNew: projectBoard.createdNew,
            }
          : null,
        specs: createdList,
      },
      null,
      2
    )
  );
}

main();
